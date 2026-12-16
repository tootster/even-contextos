import Foundation
import UserNotifications

// MARK: - Transport Abstraction

public enum TransportMode: String, Codable, Sendable, CaseIterable, Identifiable {
    case coexistenceRelayANCS = "coexistence_relay_ancs"
    case sovereignDirectBLE = "sovereign_direct_ble"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .coexistenceRelayANCS: return "Coexistence (Relay + ANCS)"
        case .sovereignDirectBLE: return "Sovereign Direct BLE"
        }
    }
}

public protocol GlassesTransport: Sendable {
    var mode: TransportMode { get }
    func connect() async
    func disconnect() async
    func deliverCard(_ card: ContextCard, worldState: WorldState) async
    func clearHUD() async
    func sendSignal(_ envelope: AnySignalEnvelope) async
    func sendContinuity(_ message: ContinuityMessage) async
    func sendFeedback(_ event: FeedbackEvent) async
}

// MARK: - Coexistence Transport: Outbound HTTPS/WSS Relay + Instant <1s iOS BLE ANCS Local Notifications

public actor RelayAndANCSTransport: GlassesTransport {
    public let mode: TransportMode = .coexistenceRelayANCS

    public private(set) var relayBaseURL: URL
    public private(set) var authToken: String?
    public private(set) var isWebSocketConnected: Bool = false
    public private(set) var ancsEnabled: Bool = true
    public private(set) var lastDeliveryStatus: String = "Ready (Coexistence Mode)"
    public private(set) var outboundPostCount: Int = 0

    private let urlSession: URLSession
    private var webSocketTask: URLSessionWebSocketTask?
    private var receiveLoopTask: Task<Void, Never>?
    private var onContinuityMessage: (@Sendable (ContinuityMessage) async -> Void)?
    private var onConnectionChange: (@Sendable (Bool, String) async -> Void)?

    public static let ancsCategoryIdentifier = "CONTEXTOS_GLASSES_CARD"
    public static let actionThumbsUpId = "CONTEXTOS_ACTION_UP"
    public static let actionThumbsDownId = "CONTEXTOS_ACTION_DOWN"

    public init(
        relayBaseURL: URL = URL(string: "https://relay.contextos.local")!,
        authToken: String? = nil
    ) {
        self.relayBaseURL = relayBaseURL
        self.authToken = authToken
        let config = URLSessionConfiguration.default
        config.waitsForConnectivity = true
        config.timeoutIntervalForRequest = 12
        self.urlSession = URLSession(configuration: config)
    }

    public func configure(
        relayBaseURL: URL,
        authToken: String?,
        ancsEnabled: Bool,
        onContinuityMessage: (@Sendable (ContinuityMessage) async -> Void)? = nil,
        onConnectionChange: (@Sendable (Bool, String) async -> Void)? = nil
    ) {
        self.relayBaseURL = relayBaseURL
        self.authToken = authToken
        self.ancsEnabled = ancsEnabled
        if let onContinuityMessage { self.onContinuityMessage = onContinuityMessage }
        if let onConnectionChange { self.onConnectionChange = onConnectionChange }
    }

    public func requestANCSNotificationPermission() async -> Bool {
        let center = UNUserNotificationCenter.current()
        let up = UNNotificationAction(identifier: Self.actionThumbsUpId, title: "👍 Helpful", options: [])
        let down = UNNotificationAction(identifier: Self.actionThumbsDownId, title: "👎 Less like this", options: [])
        let category = UNNotificationCategory(
            identifier: Self.ancsCategoryIdentifier,
            actions: [up, down],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
        do {
            return try await center.requestAuthorization(options: [.alert, .sound, .badge])
        } catch {
            return false
        }
    }

    public func connect() async {
        await disconnect()
        guard var comps = URLComponents(url: relayBaseURL, resolvingAgainstBaseURL: false) else { return }
        comps.scheme = (comps.scheme == "http") ? "ws" : "wss"
        comps.path = comps.path.hasSuffix("/") ? comps.path + "ws" : comps.path + "/ws"
        guard let wsURL = comps.url else { return }

        var request = URLRequest(url: wsURL)
        if let token = authToken, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        request.setValue("ios-companion", forHTTPHeaderField: "X-ContextOS-Client")

        let task = urlSession.webSocketTask(with: request)
        self.webSocketTask = task
        task.resume()
        isWebSocketConnected = true
        lastDeliveryStatus = "WebSocket connecting to \(wsURL.host ?? "relay")"
        await onConnectionChange?(true, lastDeliveryStatus)

        receiveLoopTask = Task { [weak self] in
            await self?.runReceiveLoop(task: task)
        }
    }

    public func disconnect() async {
        receiveLoopTask?.cancel()
        receiveLoopTask = nil
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        isWebSocketConnected = false
        lastDeliveryStatus = "Disconnected (ANCS local fallback still active)"
        await onConnectionChange?(false, lastDeliveryStatus)
    }

    /// Delivers a card via BOTH outbound Relay HTTPS push (for Even Hub WebView / Widgets)
    /// AND instant <1s local UNUserNotificationCenter notification (for iOS BLE ANCS on G2 Dashboard!).
    public func deliverCard(_ card: ContextCard, worldState: WorldState) async {
        // 1. Instant <1s offline BLE ANCS popup on G2 glasses (works while iPhone is locked & on native Dashboard!)
        if ancsEnabled {
            await postANCSLocalNotification(card: card)
        }

        // 2. Outbound HTTPS POST /api/ingest (no localhost listener, 100% immune to iOS background suspension)
        struct CardIngestBody: Encodable {
            let kind: String
            let card: ContextCard
            let situation: SituationState
            let interruptibilityScore: Double
        }
        let body = CardIngestBody(
            kind: "card_presented",
            card: card,
            situation: worldState.dominantSituation,
            interruptibilityScore: worldState.interruptibilityScore
        )
        await postToRelay(path: "/api/ingest", payload: body)
        lastDeliveryStatus = "Delivered '\(card.headline)' via \(ancsEnabled ? "ANCS (<1s) + Relay" : "Relay")"
    }

    public func clearHUD() async {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        struct ClearBody: Encodable { let kind: String }
        await postToRelay(path: "/api/ingest", payload: ClearBody(kind: "clear_hud"))
    }

    public func sendSignal(_ envelope: AnySignalEnvelope) async {
        struct SignalIngestBody: Encodable {
            let kind: String
            let signal: AnySignalEnvelope
        }
        await postToRelay(path: "/api/ingest", payload: SignalIngestBody(kind: "signal", signal: envelope))
    }

    public func sendFeedback(_ event: FeedbackEvent) async {
        struct FeedbackIngestBody: Encodable {
            let kind: String
            let feedback: FeedbackEvent
        }
        await postToRelay(path: "/api/ingest", payload: FeedbackIngestBody(kind: "feedback", feedback: event))
    }

    public func sendContinuity(_ message: ContinuityMessage) async {
        guard let data = try? JSONEncoder().encode(message),
              let text = String(data: data, encoding: .utf8) else {
            return
        }
        if let ws = webSocketTask, isWebSocketConnected {
            do {
                try await ws.send(.string(text))
                return
            } catch {
                isWebSocketConnected = false
                await onConnectionChange?(false, "WebSocket send failed; falling back to HTTPS")
            }
        }
        await postToRelay(path: "/api/ingest", payload: message)
    }

    // MARK: - Instant <1s BLE ANCS Local Notification Path

    private func postANCSLocalNotification(card: ContextCard) async {
        let content = UNMutableNotificationContent()
        content.title = card.headline
        content.subtitle = card.eyebrow
        content.body = card.detail
        content.categoryIdentifier = Self.ancsCategoryIdentifier
        content.threadIdentifier = "contextos.\(card.family.rawValue)"
        content.interruptionLevel = card.tier == .p0SafetyUrgent ? .timeSensitive : .active
        content.userInfo = [
            "cardId": card.id,
            "family": card.family.rawValue
        ]

        // Immediate trigger (nil) delivers to G2 via iOS BLE ANCS in <1 second!
        let request = UNNotificationRequest(
            identifier: "contextos.card.\(card.id)",
            content: content,
            trigger: nil
        )
        try? await UNUserNotificationCenter.current().add(request)
    }

    // MARK: - Outbound HTTPS POST /api/ingest

    private func postToRelay<T: Encodable>(path: String, payload: T) async {
        guard let url = URL(string: path, relativeTo: relayBaseURL) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        if let token = authToken, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        guard let body = try? JSONEncoder().encode(payload) else { return }
        req.httpBody = body

        do {
            let (_, response) = try await urlSession.data(for: req)
            if let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                outboundPostCount += 1
            }
        } catch {
            // Relay may be unreachable offline; local Tier-0 & ANCS remain 100% functional
        }
    }

    private func runReceiveLoop(task: URLSessionWebSocketTask) async {
        while !Task.isCancelled {
            do {
                let message = try await task.receive()
                let data: Data?
                switch message {
                case .string(let s): data = Data(s.utf8)
                case .data(let d): data = d
                @unknown default: data = nil
                }
                if let data, let decoded = try? JSONDecoder().decode(ContinuityMessage.self, from: data) {
                    await onContinuityMessage?(decoded)
                }
            } catch {
                isWebSocketConnected = false
                lastDeliveryStatus = "Relay WS idle/disconnected (HTTPS + ANCS active)"
                await onConnectionChange?(false, lastDeliveryStatus)
                return
            }
        }
    }
}
