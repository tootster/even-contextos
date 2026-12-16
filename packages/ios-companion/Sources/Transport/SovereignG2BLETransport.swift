import CoreBluetooth
import Foundation

// MARK: - Verified Even Realities G2 & R1 BLE GATT Constants

public enum G2BLEConstants {
    public static let restoreIdentifier = "com.contextos.sovereign.g2.central"

    // Even Realities G2 Main Service & Characteristics (00002760-08C2-11E1-9073-0E8AC72E____)
    public static let mainServiceUUIDString = "00002760-08C2-11E1-9073-0E8AC72E0000"
    public static let txWriteUUIDString = "00002760-08C2-11E1-9073-0E8AC72E5401"
    public static let rxNotifyUUIDString = "00002760-08C2-11E1-9073-0E8AC72E5402"
    public static let audioNotifyUUIDString = "00002760-08C2-11E1-9073-0E8AC72E6402"
    public static let fileWriteUUIDString = "00002760-08C2-11E1-9073-0E8AC72E7401"
    public static let fileNotifyUUIDString = "00002760-08C2-11E1-9073-0E8AC72E7402"

    // Even R1 Smart Ring Control Service
    public static let r1ServiceUUIDString = "BAE80001-4F05-4503-8E65-3AF1F7329D1F"
    public static let r1NotifyUUIDString = "BAE80011-4F05-4503-8E65-3AF1F7329D1F"

    public static var mainServiceUUID: CBUUID { CBUUID(string: mainServiceUUIDString) }
    public static var txWriteUUID: CBUUID { CBUUID(string: txWriteUUIDString) }
    public static var rxNotifyUUID: CBUUID { CBUUID(string: rxNotifyUUIDString) }
    public static var audioNotifyUUID: CBUUID { CBUUID(string: audioNotifyUUIDString) }
    public static var fileWriteUUID: CBUUID { CBUUID(string: fileWriteUUIDString) }
    public static var fileNotifyUUID: CBUUID { CBUUID(string: fileNotifyUUIDString) }
    public static var r1ServiceUUID: CBUUID { CBUUID(string: r1ServiceUUIDString) }
    public static var r1NotifyUUID: CBUUID { CBUUID(string: r1NotifyUUIDString) }

    // Verified Service IDs (SID)
    public static let sidDashboard: UInt8 = 0x01
    public static let sidNotification: UInt8 = 0x04
    public static let sidGestureCtrl: UInt8 = 0x0D
    public static let sidOnboarding: UInt8 = 0x10
    public static let sidDeviceConfig: UInt8 = 0x80
    public static let sidEvenHubUI: UInt8 = 0xE0

    public static let directionPhoneToG2: UInt8 = 0x21
    public static let directionG2ToPhone: UInt8 = 0x12
    public static let maxChunkPayloadBytes = 232

    public static let sovereignCoexistenceWarning = """
    Sovereign Direct BLE Mode connects directly to your Even G2 Left/Right arms via CoreBluetooth. \
    Because G2 BLE connections are strictly exclusive, you MUST disconnect/force-quit the official Even Realities App first. \
    While in Sovereign Mode, native Even features (Conversate, Translate, Even AI, OTA, and R1 → Apple Health sync) are unavailable.
    """
}

// MARK: - Pure CRC-16/CCITT-FALSE & G2 Wire Framing (Testable Without Hardware)

public struct G2ParsedFrame: Sendable, Equatable {
    public let direction: UInt8
    public let sequence: UInt8
    public let totalPackets: UInt8
    public let packetIndex: UInt8
    public let serviceId: UInt8
    public let flag: UInt8
    public let payload: Data
    public let crcValid: Bool
}

public enum G2WireFramer {
    /// Exact CRC-16/CCITT-FALSE: poly = 0x1021, init = 0xFFFF, no reflection, no final XOR.
    /// Computed strictly over the protobuf payload (skipping the 8-byte G2 frame header).
    public static func crc16CCITTFALSE(_ data: Data) -> UInt16 {
        var crc: UInt16 = 0xFFFF
        for byte in data {
            crc ^= UInt16(byte) << 8
            for _ in 0..<8 {
                if (crc & 0x8000) != 0 {
                    crc = (crc << 1) ^ 0x1021
                } else {
                    crc <<= 1
                }
            }
        }
        return crc
    }

    /// Encodes a protobuf payload into 1..N wire frames:
    /// [0xAA][dir: 0x21][seq][len][total][num][SID][flag: 0x20][payload...][crc_lo][crc_hi]
    public static func buildFrames(
        serviceId: UInt8,
        payload: Data,
        sequence: UInt8,
        flag: UInt8 = 0x20,
        maxChunkBytes: Int = G2BLEConstants.maxChunkPayloadBytes
    ) -> [Data] {
        let effectiveMax = max(16, min(236, maxChunkBytes))
        let total = max(1, Int(ceil(Double(payload.count) / Double(effectiveMax))))
        var frames: [Data] = []
        frames.reserveCapacity(total)

        for idx in 0..<total {
            let start = idx * effectiveMax
            let end = min(payload.count, start + effectiveMax)
            let chunk = start < end ? payload.subdata(in: start..<end) : Data()
            let crc = crc16CCITTFALSE(chunk)

            var frame = Data(capacity: 8 + chunk.count + 2)
            frame.append(0xAA)
            frame.append(G2BLEConstants.directionPhoneToG2)
            frame.append(sequence)
            frame.append(UInt8(clamping: chunk.count + 2)) // payload + 2B CRC
            frame.append(UInt8(clamping: total))
            frame.append(UInt8(clamping: idx + 1))         // 1-based packet index
            frame.append(serviceId)
            frame.append(flag)
            frame.append(chunk)
            frame.append(UInt8(crc & 0xFF))                // crc_lo (little-endian)
            frame.append(UInt8((crc >> 8) & 0xFF))         // crc_hi
            frames.append(frame)
        }
        return frames
    }

    public static func parseFrame(_ data: Data) -> G2ParsedFrame? {
        guard data.count >= 10, data[0] == 0xAA else { return nil }
        let payloadEnd = data.count - 2
        let payload = data.subdata(in: 8..<payloadEnd)
        let wireCrc = UInt16(data[payloadEnd]) | (UInt16(data[payloadEnd + 1]) << 8)
        let computed = crc16CCITTFALSE(payload)
        return G2ParsedFrame(
            direction: data[1],
            sequence: data[2],
            totalPackets: data[4],
            packetIndex: data[5],
            serviceId: data[6],
            flag: data[7],
            payload: payload,
            crcValid: wireCrc == computed
        )
    }

    /// Minimal protobuf payload for SID 0xE0 cmd 12 EvenHub Heartbeat (sent every 4.5s to Right arm).
    public static func buildEvenHubHeartbeatPayload(seq: UInt8) -> Data {
        // Protobuf field 1 (cmd=12 -> 0x08 0x0C), field 2 (seq -> 0x10 <seq>)
        Data([0x08, 0x0C, 0x10, seq & 0x7F])
    }

    /// Minimal protobuf payload for g2ImuKeepalive (ImuReportPace = 1000) to prevent iOS BLE background dormancy.
    public static func buildImuKeepalivePayload(paceMs: Int = 1000) -> Data {
        // Protobuf field 1 (cmd=14 IMU config), field 2 (enable=1), field 3 (pace varint)
        var bytes: [UInt8] = [0x08, 0x0E, 0x10, 0x01, 0x18]
        var v = UInt64(max(100, paceMs))
        while v >= 0x80 {
            bytes.append(UInt8((v & 0x7F) | 0x80))
            v >>= 7
        }
        bytes.append(UInt8(v))
        return Data(bytes)
    }

    /// Encodes a flicker-free full-canvas EvenHub textContainerUpgrade (SID 0xE0).
    /// Note: Blanking uses single space " " (NEVER "\n"!) to avoid firmware overflow scrollbar artifacts.
    public static func buildTextUpgradePayload(containerId: UInt8 = 1, text: String, textColor: UInt8 = 4) -> Data {
        let safeText = text.isEmpty ? " " : String(text.prefix(900))
        let utf8 = Array(safeText.utf8)
        var out: [UInt8] = [
            0x08, 0x02,                  // cmd = textContainerUpgrade
            0x10, containerId & 0x7F,    // containerID
            0x18, min(4, textColor)      // textColor (0..4)
        ]
        out.append(0x22)                 // field 4: content string (length-delimited)
        var len = UInt64(utf8.count)
        while len >= 0x80 {
            out.append(UInt8((len & 0x7F) | 0x80))
            len >>= 7
        }
        out.append(UInt8(len))
        out.append(contentsOf: utf8)
        return Data(out)
    }
}

// MARK: - Dual-Arm Sovereign G2 CoreBluetooth Transport

public struct SovereignBLEStatus: Sendable, Equatable {
    public var bluetoothState: String = "Idle"
    public var leftArmConnected: Bool = false
    public var rightArmConnected: Bool = false
    public var ringConnected: Bool = false
    public var heartbeatCount: Int = 0
    public var imuKeepaliveActive: Bool = false
    public var lastEventNote: String = "Sovereign BLE Disabled (Coexistence recommended)"
}

public final class SovereignG2BLETransport: NSObject, GlassesTransport, @unchecked Sendable {
    public let mode: TransportMode = .sovereignDirectBLE

    private let bleQueue = DispatchQueue(label: "com.contextos.sovereign.g2.ble")
    private var central: CBCentralManager?

    private var leftPeripheral: CBPeripheral?
    private var rightPeripheral: CBPeripheral?
    private var ringPeripheral: CBPeripheral?

    private var leftTxChar: CBCharacteristic?
    private var rightTxChar: CBCharacteristic?
    private var sequence: UInt8 = 0
    private var heartbeatTimer: DispatchSourceTimer?

    private var status = SovereignBLEStatus()
    private var onStatusChange: (@Sendable (SovereignBLEStatus) -> Void)?
    private var onAudioLC3Packet: (@Sendable (Data) -> Void)?
    private var onGestureSignal: (@Sendable (AnySignalEnvelope) async -> Void)?

    public override init() {
        super.init()
    }

    public func setHandlers(
        onStatusChange: @escaping @Sendable (SovereignBLEStatus) -> Void,
        onAudioLC3Packet: (@Sendable (Data) -> Void)? = nil,
        onGestureSignal: (@Sendable (AnySignalEnvelope) async -> Void)? = nil
    ) {
        bleQueue.async {
            self.onStatusChange = onStatusChange
            self.onAudioLC3Packet = onAudioLC3Packet
            self.onGestureSignal = onGestureSignal
            onStatusChange(self.status)
        }
    }

    public func currentStatus() -> SovereignBLEStatus {
        bleQueue.sync { status }
    }

    public func connect() async {
        bleQueue.async { [weak self] in
            guard let self else { return }
            if self.central == nil {
                // Mandatory State Preservation & Restoration key for background bluetooth-central wakeups
                self.central = CBCentralManager(
                    delegate: self,
                    queue: self.bleQueue,
                    options: [
                        CBCentralManagerOptionRestoreIdentifierKey: G2BLEConstants.restoreIdentifier,
                        CBCentralManagerOptionShowPowerAlertKey: true
                    ]
                )
            }
            self.status.lastEventNote = "Initializing Sovereign CoreBluetooth Dual-Arm Manager..."
            self.emitStatus()
            if let c = self.central, c.state == .poweredOn {
                self.startScanningLocked(central: c)
            }
        }
    }

    public func disconnect() async {
        bleQueue.async { [weak self] in
            guard let self else { return }
            self.stopHeartbeatLocked()
            self.central?.stopScan()
            if let l = self.leftPeripheral { self.central?.cancelPeripheralConnection(l) }
            if let r = self.rightPeripheral { self.central?.cancelPeripheralConnection(r) }
            if let ring = self.ringPeripheral { self.central?.cancelPeripheralConnection(ring) }
            self.leftPeripheral = nil
            self.rightPeripheral = nil
            self.ringPeripheral = nil
            self.leftTxChar = nil
            self.rightTxChar = nil
            self.status.leftArmConnected = false
            self.status.rightArmConnected = false
            self.status.ringConnected = false
            self.status.imuKeepaliveActive = false
            self.status.lastEventNote = "Sovereign BLE Disconnected"
            self.emitStatus()
        }
    }

    public func deliverCard(_ card: ContextCard, worldState: WorldState) async {
        let boxText = Self.formatCardForG2Waveguide(card)
        bleQueue.async { [weak self] in
            guard let self else { return }
            let payload = G2WireFramer.buildTextUpgradePayload(containerId: 1, text: boxText, textColor: 4)
            self.sendToRightArmLocked(serviceId: G2BLEConstants.sidEvenHubUI, payload: payload)
            self.status.lastEventNote = "Pushed 0xE0 card: \(card.headline)"
            self.emitStatus()
        }
    }

    public func clearHUD() async {
        bleQueue.async { [weak self] in
            guard let self else { return }
            // Single space " " keeps full-canvas transparent with zero overflow scrollbar
            let payload = G2WireFramer.buildTextUpgradePayload(containerId: 1, text: " ", textColor: 0)
            self.sendToRightArmLocked(serviceId: G2BLEConstants.sidEvenHubUI, payload: payload)
        }
    }

    public func sendSignal(_ envelope: AnySignalEnvelope) async {
        // Sovereign BLE operates locally on device; signals already live in Tier-0 engine
    }

    public func sendContinuity(_ message: ContinuityMessage) async {
        // Handled by Continuity / Relay channel
    }

    public func sendFeedback(_ event: FeedbackEvent) async {
        // Stored locally in Tier-0 bandit
    }

    // MARK: - Internal BLE State Machine (runs strictly on bleQueue)

    private func startScanningLocked(central: CBCentralManager) {
        // Forensic rule: scanForPeripherals(withServices: nil) is IGNORED in background! Always specify explicit UUIDs.
        let connected = central.retrieveConnectedPeripherals(withServices: [G2BLEConstants.mainServiceUUID])
        for p in connected {
            classifyAndConnectLocked(peripheral: p, central: central)
        }
        central.scanForPeripherals(
            withServices: [G2BLEConstants.mainServiceUUID, G2BLEConstants.r1ServiceUUID],
            options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
        )
        status.lastEventNote = "Scanning for Even G2 (00002760-...) & R1 (BAE80001-...)"
        emitStatus()
    }

    private func classifyAndConnectLocked(peripheral: CBPeripheral, central: CBCentralManager) {
        let name = peripheral.name ?? ""
        let connectOpts: [String: Any] = [CBConnectPeripheralOptionRequiresANCS: true]

        if name.contains("_L_") || (leftPeripheral == nil && !name.contains("_R_") && !name.hasPrefix("EVEN R1") && !name.hasPrefix("BCL60")) {
            leftPeripheral = peripheral
            peripheral.delegate = self
            central.connect(peripheral, options: connectOpts)
        } else if name.contains("_R_") || (rightPeripheral == nil && !name.hasPrefix("EVEN R1") && !name.hasPrefix("BCL60")) {
            rightPeripheral = peripheral
            peripheral.delegate = self
            central.connect(peripheral, options: connectOpts)
        } else if name.hasPrefix("EVEN R1") || name.hasPrefix("BCL60") {
            ringPeripheral = peripheral
            peripheral.delegate = self
            central.connect(peripheral, options: nil)
        }
    }

    private func startDualArmSessionLocked() {
        // Send SID 0x80 init + pipeRoleChange (Right arm master) + ImuReportPace=1000 background keepalive
        let pipeRoleMaster = Data([0x08, 0x05, 0x10, 0x01])
        sendToRightArmLocked(serviceId: G2BLEConstants.sidDeviceConfig, payload: pipeRoleMaster)

        let imuKeepalive = G2WireFramer.buildImuKeepalivePayload(paceMs: 1000)
        sendToRightArmLocked(serviceId: G2BLEConstants.sidEvenHubUI, payload: imuKeepalive)
        status.imuKeepaliveActive = true

        // Mandatory 4.5s SID 0xE0 cmd 12 heartbeat timer (prevents G2 from exiting EvenHub canvas after ~5s)
        stopHeartbeatLocked()
        let timer = DispatchSource.makeTimerSource(queue: bleQueue)
        timer.schedule(deadline: .now() + 4.5, repeating: 4.5)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let hb = G2WireFramer.buildEvenHubHeartbeatPayload(seq: self.nextSeqLocked())
            self.sendToRightArmLocked(serviceId: G2BLEConstants.sidEvenHubUI, payload: hb)
            self.status.heartbeatCount += 1
            self.emitStatus()
        }
        heartbeatTimer = timer
        timer.resume()
        emitStatus()
    }

    private func stopHeartbeatLocked() {
        heartbeatTimer?.cancel()
        heartbeatTimer = nil
    }

    private func nextSeqLocked() -> UInt8 {
        sequence &+= 1
        return sequence
    }

    private func sendToRightArmLocked(serviceId: UInt8, payload: Data) {
        guard let peripheral = rightPeripheral ?? leftPeripheral,
              let tx = rightTxChar ?? leftTxChar else { return }
        let frames = G2WireFramer.buildFrames(serviceId: serviceId, payload: payload, sequence: nextSeqLocked())
        for frame in frames {
            peripheral.writeValue(frame, for: tx, type: .withoutResponse)
        }
    }

    private func emitStatus() {
        let snapshot = status
        onStatusChange?(snapshot)
    }

    public static func formatCardForG2Waveguide(_ card: ContextCard) -> String {
        let primary = card.actions.first?.label ?? "Dismiss"
        let header = String(card.eyebrow.prefix(34))
        let title = String(card.headline.prefix(34))
        let detail = String(card.detail.prefix(38))
        return """
        ╭────────────────────────────────────╮
        │ \(header)
        │ \(title)
        │ \(detail)
        │ • Tap: \(primary)
        ╰────────────────────────────────────╯
        """
    }
}

// MARK: - CBCentralManagerDelegate & CBPeripheralDelegate

extension SovereignG2BLETransport: CBCentralManagerDelegate, CBPeripheralDelegate {
    public func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        if let peripherals = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] {
            for p in peripherals {
                p.delegate = self
                let name = p.name ?? ""
                if name.contains("_L_") { leftPeripheral = p; status.leftArmConnected = p.state == .connected }
                else if name.contains("_R_") { rightPeripheral = p; status.rightArmConnected = p.state == .connected }
                else if name.hasPrefix("EVEN R1") || name.hasPrefix("BCL60") { ringPeripheral = p; status.ringConnected = p.state == .connected }
            }
            status.lastEventNote = "Restored \(peripherals.count) Sovereign BLE peripheral(s) from iOS background"
            emitStatus()
        }
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            status.bluetoothState = "Powered On"
            startScanningLocked(central: central)
        case .poweredOff:
            status.bluetoothState = "Powered Off"
        case .unauthorized:
            status.bluetoothState = "Unauthorized"
        case .unsupported:
            status.bluetoothState = "Unsupported (Simulator)"
        default:
            status.bluetoothState = "Resetting"
        }
        emitStatus()
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        classifyAndConnectLocked(peripheral: peripheral, central: central)
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        if peripheral.identifier == leftPeripheral?.identifier {
            status.leftArmConnected = true
            peripheral.discoverServices([G2BLEConstants.mainServiceUUID])
        } else if peripheral.identifier == rightPeripheral?.identifier {
            status.rightArmConnected = true
            peripheral.discoverServices([G2BLEConstants.mainServiceUUID])
        } else if peripheral.identifier == ringPeripheral?.identifier {
            status.ringConnected = true
            peripheral.discoverServices([G2BLEConstants.r1ServiceUUID])
        }
        status.lastEventNote = "Connected \(peripheral.name ?? "Even Device")"
        emitStatus()
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: (any Error)?) {
        if peripheral.identifier == leftPeripheral?.identifier { status.leftArmConnected = false; leftTxChar = nil }
        if peripheral.identifier == rightPeripheral?.identifier { status.rightArmConnected = false; rightTxChar = nil }
        if peripheral.identifier == ringPeripheral?.identifier { status.ringConnected = false }
        if !status.leftArmConnected && !status.rightArmConnected {
            stopHeartbeatLocked()
            status.imuKeepaliveActive = false
        }
        emitStatus()
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: (any Error)?) {
        guard let services = peripheral.services else { return }
        for service in services {
            if service.uuid == G2BLEConstants.mainServiceUUID {
                peripheral.discoverCharacteristics(
                    [G2BLEConstants.txWriteUUID, G2BLEConstants.rxNotifyUUID, G2BLEConstants.audioNotifyUUID],
                    for: service
                )
            } else if service.uuid == G2BLEConstants.r1ServiceUUID {
                peripheral.discoverCharacteristics([G2BLEConstants.r1NotifyUUID], for: service)
            }
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: (any Error)?) {
        guard let chars = service.characteristics else { return }
        for ch in chars {
            if ch.uuid == G2BLEConstants.txWriteUUID {
                if peripheral.identifier == leftPeripheral?.identifier { leftTxChar = ch }
                if peripheral.identifier == rightPeripheral?.identifier { rightTxChar = ch }
            } else if ch.uuid == G2BLEConstants.rxNotifyUUID {
                peripheral.setNotifyValue(true, for: ch)
            } else if ch.uuid == G2BLEConstants.audioNotifyUUID && peripheral.identifier == leftPeripheral?.identifier {
                // Left arm streams 200B LC3 + 5B trailer on 6402
                peripheral.setNotifyValue(true, for: ch)
            } else if ch.uuid == G2BLEConstants.r1NotifyUUID {
                peripheral.setNotifyValue(true, for: ch)
            }
        }
        if rightTxChar != nil || leftTxChar != nil {
            startDualArmSessionLocked()
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: (any Error)?) {
        guard let data = characteristic.value, !data.isEmpty else { return }
        if characteristic.uuid == G2BLEConstants.audioNotifyUUID {
            // Raw LC3 16kHz audio packet from Left arm (200B LC3 + 5B trailer)
            let lc3Body = data.count > 5 ? data.prefix(data.count - 5) : data
            onAudioLC3Packet?(Data(lc3Body))
            return
        }
        if characteristic.uuid == G2BLEConstants.r1NotifyUUID {
            // Verified R1 gesture packets: [0xFF, 0x03]=hold, [0xFF, 0x04, 0x01/0x02]=tap/double, [0xFF, 0x05, dir]=swipe
            if data.count >= 2 && data[0] == 0xFF {
                let gesture: String
                switch data[1] {
                case 0x03: gesture = "long_press"
                case 0x04: gesture = (data.count >= 3 && data[2] == 0x02) ? "double_tap" : "click"
                case 0x05: gesture = (data.count >= 3 && data[2] >= 0x80) ? "scroll_down" : "scroll_up"
                default: gesture = "unknown"
                }
                let env = AnySignalEnvelope(
                    source: .ringInput,
                    rawConfidence: 0.99,
                    payload: ["gesture": .string(gesture), "source": .string("ring_ble")]
                )
                let handler = onGestureSignal
                Task { await handler?(env) }
            }
            return
        }
        if characteristic.uuid == G2BLEConstants.rxNotifyUUID, let parsed = G2WireFramer.parseFrame(data), parsed.crcValid {
            if parsed.serviceId == G2BLEConstants.sidEvenHubUI {
                status.lastEventNote = "RX 0xE0 frame (seq \(parsed.sequence), \(parsed.payload.count)B)"
                emitStatus()
            }
        }
    }
}
