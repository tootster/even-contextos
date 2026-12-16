import Foundation

// MARK: - Generic JSON Value (Sendable & Codable)

public enum AnyCodableValue: Codable, Sendable, Equatable, Hashable {
    case null
    case bool(Bool)
    case int(Int)
    case double(Double)
    case string(String)
    case array([AnyCodableValue])
    case object([String: AnyCodableValue])

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let boolValue = try? container.decode(Bool.self) {
            self = .bool(boolValue)
        } else if let intValue = try? container.decode(Int.self) {
            self = .int(intValue)
        } else if let doubleValue = try? container.decode(Double.self) {
            self = .double(doubleValue)
        } else if let stringValue = try? container.decode(String.self) {
            self = .string(stringValue)
        } else if let arrayValue = try? container.decode([AnyCodableValue].self) {
            self = .array(arrayValue)
        } else if let objectValue = try? container.decode([String: AnyCodableValue].self) {
            self = .object(objectValue)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case .bool(let v):
            try container.encode(v)
        case .int(let v):
            try container.encode(v)
        case .double(let v):
            try container.encode(v)
        case .string(let v):
            try container.encode(v)
        case .array(let v):
            try container.encode(v)
        case .object(let v):
            try container.encode(v)
        }
    }

    public static func fromEncodable<T: Encodable>(_ value: T) throws -> AnyCodableValue {
        let data = try JSONEncoder().encode(value)
        return try JSONDecoder().decode(AnyCodableValue.self, from: data)
    }

    public var objectValue: [String: AnyCodableValue]? {
        if case .object(let dict) = self { return dict }
        return nil
    }

    public var stringValue: String? {
        if case .string(let v) = self { return v }
        return nil
    }

    public var doubleValue: Double? {
        switch self {
        case .double(let d): return d
        case .int(let i): return Double(i)
        default: return nil
        }
    }

    public var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }
}

// MARK: - Signals & Envelopes (Mirroring packages/core/src/types.ts)

public enum SignalSource: String, Codable, Sendable, CaseIterable, Hashable {
    case glassesStatus = "glasses.status"
    case glassesForeground = "glasses.foreground"
    case glassesImu = "glasses.imu"
    case glassesAudioRole = "glasses.audio_role"
    case ringInput = "ring.input"
    case ringBiometrics = "ring.biometrics"
    case locGps = "loc.gps"
    case locVisit = "loc.visit"
    case locHeading = "loc.heading"
    case motionActivity = "motion.activity"
    case motionPedometer = "motion.pedometer"
    case motionAltimeter = "motion.altimeter"
    case audioRoute = "audio.route"
    case mediaNowPlaying = "media.now_playing"
    case calendarEvents = "calendar.events"
    case osFocus = "os.focus"
    case osPhoneScreen = "os.phone_screen"
    case netAmbientSig = "net.ambient_sig"
    case envWeather = "env.weather"
    case hostPresence = "host.presence"
    case hostMedia = "host.media"

    public var spec: SignalSpec {
        switch self {
        case .glassesStatus: return SignalSpec(baseReliability: 0.98, decayTauMs: 600_000, ttlMs: 3_600_000)
        case .glassesForeground: return SignalSpec(baseReliability: 0.99, decayTauMs: 3_600_000, ttlMs: 86_400_000)
        case .glassesImu: return SignalSpec(baseReliability: 0.95, decayTauMs: 1_500, ttlMs: 4_000)
        case .glassesAudioRole: return SignalSpec(baseReliability: 0.88, decayTauMs: 4_000, ttlMs: 15_000)
        case .ringInput: return SignalSpec(baseReliability: 0.99, decayTauMs: 2_000, ttlMs: 5_000)
        case .ringBiometrics: return SignalSpec(baseReliability: 0.90, decayTauMs: 300_000, ttlMs: 900_000)
        case .locGps: return SignalSpec(baseReliability: 0.92, decayTauMs: 15_000, ttlMs: 45_000)
        case .locVisit: return SignalSpec(baseReliability: 0.95, decayTauMs: 1_800_000, ttlMs: 21_600_000)
        case .locHeading: return SignalSpec(baseReliability: 0.85, decayTauMs: 10_000, ttlMs: 25_000)
        case .motionActivity: return SignalSpec(baseReliability: 0.90, decayTauMs: 12_000, ttlMs: 40_000)
        case .motionPedometer: return SignalSpec(baseReliability: 0.96, decayTauMs: 8_000, ttlMs: 20_000)
        case .motionAltimeter: return SignalSpec(baseReliability: 0.94, decayTauMs: 6_000, ttlMs: 15_000)
        case .audioRoute: return SignalSpec(baseReliability: 0.97, decayTauMs: 1_800_000, ttlMs: 86_400_000)
        case .mediaNowPlaying: return SignalSpec(baseReliability: 0.95, decayTauMs: 10_000, ttlMs: 30_000)
        case .calendarEvents: return SignalSpec(baseReliability: 0.96, decayTauMs: 300_000, ttlMs: 900_000)
        case .osFocus: return SignalSpec(baseReliability: 0.98, decayTauMs: 1_800_000, ttlMs: 86_400_000)
        case .osPhoneScreen: return SignalSpec(baseReliability: 0.98, decayTauMs: 600_000, ttlMs: 86_400_000)
        case .netAmbientSig: return SignalSpec(baseReliability: 0.93, decayTauMs: 60_000, ttlMs: 180_000)
        case .envWeather: return SignalSpec(baseReliability: 0.92, decayTauMs: 900_000, ttlMs: 2_400_000)
        case .hostPresence: return SignalSpec(baseReliability: 0.96, decayTauMs: 20_000, ttlMs: 60_000)
        case .hostMedia: return SignalSpec(baseReliability: 0.95, decayTauMs: 15_000, ttlMs: 45_000)
        }
    }
}

public struct SignalSpec: Codable, Sendable, Equatable {
    public let baseReliability: Double
    public let decayTauMs: Double
    public let ttlMs: Double

    public init(baseReliability: Double, decayTauMs: Double, ttlMs: Double) {
        self.baseReliability = baseReliability
        self.decayTauMs = decayTauMs
        self.ttlMs = ttlMs
    }
}

public struct SignalEnvelope<Payload: Codable & Sendable>: Codable, Sendable {
    public let id: String
    public let source: SignalSource
    public let observedAtMs: Int64
    public let receivedAtMs: Int64
    public let rawConfidence: Double
    public let deviceId: String?
    public let payload: Payload

    public init(
        id: String = UUID().uuidString,
        source: SignalSource,
        observedAtMs: Int64 = ContextClock.nowMs(),
        receivedAtMs: Int64? = nil,
        rawConfidence: Double = 0.95,
        deviceId: String? = nil,
        payload: Payload
    ) {
        self.id = id
        self.source = source
        self.observedAtMs = observedAtMs
        self.receivedAtMs = receivedAtMs ?? observedAtMs
        self.rawConfidence = rawConfidence
        self.deviceId = deviceId
        self.payload = payload
    }

    public func erased() -> AnySignalEnvelope {
        let encoded = (try? AnyCodableValue.fromEncodable(payload))?.objectValue ?? [:]
        return AnySignalEnvelope(
            id: id,
            source: source,
            observedAtMs: observedAtMs,
            receivedAtMs: receivedAtMs,
            rawConfidence: rawConfidence,
            deviceId: deviceId,
            payload: encoded
        )
    }
}

public typealias AnySignalEnvelope = SignalEnvelope<[String: AnyCodableValue]>

// MARK: - Typed Signal Payloads

public struct GlassesStatusPayload: Codable, Sendable, Equatable {
    public enum ConnectType: String, Codable, Sendable {
        case none, connecting, connected, disconnected, connectionFailed
    }

    public let connectType: ConnectType
    public let isWearing: Bool
    public let isInCase: Bool
    public let isCharging: Bool
    public let batteryLevel: Int
    public let ringConnected: Bool?
    public let ringBatteryLevel: Int?

    public init(
        connectType: ConnectType,
        isWearing: Bool,
        isInCase: Bool,
        isCharging: Bool,
        batteryLevel: Int,
        ringConnected: Bool? = nil,
        ringBatteryLevel: Int? = nil
    ) {
        self.connectType = connectType
        self.isWearing = isWearing
        self.isInCase = isInCase
        self.isCharging = isCharging
        self.batteryLevel = batteryLevel
        self.ringConnected = ringConnected
        self.ringBatteryLevel = ringBatteryLevel
    }
}

public struct GlassesForegroundPayload: Codable, Sendable, Equatable {
    public enum Reason: String, Codable, Sendable {
        case foregroundEnter = "foreground_enter"
        case foregroundExit = "foreground_exit"
        case systemExit = "system_exit"
        case abnormalExit = "abnormal_exit"
    }

    public let nativeG2AppActive: Bool
    public let reason: Reason?

    public init(nativeG2AppActive: Bool, reason: Reason? = nil) {
        self.nativeG2AppActive = nativeG2AppActive
        self.reason = reason
    }
}

public struct GlassesImuPayload: Codable, Sendable, Equatable {
    public let x: Double
    public let y: Double
    public let z: Double
    public let yawReversals3s: Int?
    public let angularVelocityDegPerSec: Double?
    public let pitchVarianceDeg: Double?

    public init(
        x: Double,
        y: Double,
        z: Double,
        yawReversals3s: Int? = nil,
        angularVelocityDegPerSec: Double? = nil,
        pitchVarianceDeg: Double? = nil
    ) {
        self.x = x
        self.y = y
        self.z = z
        self.yawReversals3s = yawReversals3s
        self.angularVelocityDegPerSec = angularVelocityDegPerSec
        self.pitchVarianceDeg = pitchVarianceDeg
    }
}

public struct GlassesAudioRolePayload: Codable, Sendable, Equatable {
    public enum SpeakerRole: String, Codable, Sendable {
        case `self`, other, unknown
    }

    public let speakerRole: SpeakerRole
    public let direction: Double?
    public let energyRms: Double?

    public init(speakerRole: SpeakerRole, direction: Double? = nil, energyRms: Double? = nil) {
        self.speakerRole = speakerRole
        self.direction = direction
        self.energyRms = energyRms
    }
}

public struct RingBiometricsPayload: Codable, Sendable, Equatable {
    public enum SleepStage: String, Codable, Sendable {
        case awake, rem, core, deep, unknown
    }

    public let heartRateBpm: Double?
    public let hrMaxBpm: Double?
    public let hrvMs: Double?
    public let spo2Pct: Double?
    public let sleepStage: SleepStage?
    public let stepsToday: Int?
    public let readinessScore: Double?

    public init(
        heartRateBpm: Double? = nil,
        hrMaxBpm: Double? = nil,
        hrvMs: Double? = nil,
        spo2Pct: Double? = nil,
        sleepStage: SleepStage? = nil,
        stepsToday: Int? = nil,
        readinessScore: Double? = nil
    ) {
        self.heartRateBpm = heartRateBpm
        self.hrMaxBpm = hrMaxBpm
        self.hrvMs = hrvMs
        self.spo2Pct = spo2Pct
        self.sleepStage = sleepStage
        self.stepsToday = stepsToday
        self.readinessScore = readinessScore
    }
}

public struct GpsPayload: Codable, Sendable, Equatable {
    public let lat: Double
    public let lon: Double
    public let horizontalAccuracyM: Double
    public let speedMps: Double?
    public let courseDeg: Double?
    public let nearIntersectionM: Double?
    public let isCinemaPoi: Bool?
    public let isSocialVenuePoi: Bool?
    public let isTransitCorridor: Bool?

    public init(
        lat: Double,
        lon: Double,
        horizontalAccuracyM: Double,
        speedMps: Double? = nil,
        courseDeg: Double? = nil,
        nearIntersectionM: Double? = nil,
        isCinemaPoi: Bool? = nil,
        isSocialVenuePoi: Bool? = nil,
        isTransitCorridor: Bool? = nil
    ) {
        self.lat = lat
        self.lon = lon
        self.horizontalAccuracyM = horizontalAccuracyM
        self.speedMps = speedMps
        self.courseDeg = courseDeg
        self.nearIntersectionM = nearIntersectionM
        self.isCinemaPoi = isCinemaPoi
        self.isSocialVenuePoi = isSocialVenuePoi
        self.isTransitCorridor = isTransitCorridor
    }
}

public struct VisitPayload: Codable, Sendable, Equatable {
    public let lat: Double
    public let lon: Double
    public let horizontalAccuracyM: Double
    public let arrivalMs: Int64
    public let departureMs: Int64?
    public let radioHashes: [String]?
    public let hadWorkout: Bool?
    public let exitedToTransit: Bool?

    public init(
        lat: Double,
        lon: Double,
        horizontalAccuracyM: Double,
        arrivalMs: Int64,
        departureMs: Int64? = nil,
        radioHashes: [String]? = nil,
        hadWorkout: Bool? = nil,
        exitedToTransit: Bool? = nil
    ) {
        self.lat = lat
        self.lon = lon
        self.horizontalAccuracyM = horizontalAccuracyM
        self.arrivalMs = arrivalMs
        self.departureMs = departureMs
        self.radioHashes = radioHashes
        self.hadWorkout = hadWorkout
        self.exitedToTransit = exitedToTransit
    }
}

public struct HeadingPayload: Codable, Sendable, Equatable {
    public let headingDeg: Double
    public let displacementM: Double

    public init(headingDeg: Double, displacementM: Double) {
        self.headingDeg = headingDeg
        self.displacementM = displacementM
    }
}

public struct MotionActivityPayload: Codable, Sendable, Equatable {
    public let stationary: Bool
    public let walking: Bool
    public let running: Bool
    public let cycling: Bool
    public let automotive: Bool
    public let unknown: Bool?

    public init(
        stationary: Bool,
        walking: Bool,
        running: Bool,
        cycling: Bool,
        automotive: Bool,
        unknown: Bool? = nil
    ) {
        self.stationary = stationary
        self.walking = walking
        self.running = running
        self.cycling = cycling
        self.automotive = automotive
        self.unknown = unknown
    }
}

public struct PedometerPayload: Codable, Sendable, Equatable {
    public let cadenceStepsPerSec: Double
    public let stepsDelta: Int?
    public let distanceM: Double?
    public let floorsAscended: Int?
    public let floorsDescended: Int?

    public init(
        cadenceStepsPerSec: Double,
        stepsDelta: Int? = nil,
        distanceM: Double? = nil,
        floorsAscended: Int? = nil,
        floorsDescended: Int? = nil
    ) {
        self.cadenceStepsPerSec = cadenceStepsPerSec
        self.stepsDelta = stepsDelta
        self.distanceM = distanceM
        self.floorsAscended = floorsAscended
        self.floorsDescended = floorsDescended
    }
}

public struct AltimeterPayload: Codable, Sendable, Equatable {
    public let relativeAltitudeM: Double
    public let deltaMeters8s: Double

    public init(relativeAltitudeM: Double, deltaMeters8s: Double) {
        self.relativeAltitudeM = relativeAltitudeM
        self.deltaMeters8s = deltaMeters8s
    }
}

public struct AudioRoutePayload: Codable, Sendable, Equatable {
    public enum OutputPort: String, Codable, Sendable {
        case earbuds, car, speaker, airplay, remote
    }

    public let outputPort: OutputPort
    public let portName: String?
    public let isOtherAudioPlaying: Bool?

    public init(outputPort: OutputPort, portName: String? = nil, isOtherAudioPlaying: Bool? = nil) {
        self.outputPort = outputPort
        self.portName = portName
        self.isOtherAudioPlaying = isOtherAudioPlaying
    }
}

public enum MediaSourceKind: String, Codable, Sendable {
    case iphone, mac, pc
    case externalSpeaker = "external_speaker"
    case none
}

public enum MediaContentType: String, Codable, Sendable {
    case music, podcast, video, unknown
}

public struct MediaNowPlayingPayload: Codable, Sendable, Equatable {
    public enum Provider: String, Codable, Sendable {
        case appleMusic = "apple_music"
        case spotify
        case macUniversal = "mac_universal"
        case shazam
        case other
    }

    public let sourceDeviceId: String
    public let sourceKind: MediaSourceKind
    public let isPlaying: Bool
    public let playbackRate: Double
    public let mediaType: MediaContentType
    public let trackId: String?
    public let albumId: String?
    public let title: String?
    public let artist: String?
    public let durationSec: Double
    public let elapsedSec: Double
    public let provider: Provider?
    public let isUnattendedRemoteSpeaker: Bool?
    public let earbudsConnectedHere: Bool?
    public let lastUserControlAtMs: Int64?
    public let shazamScore: Double?
    public let shazamSustainedSec: Double?

    public init(
        sourceDeviceId: String,
        sourceKind: MediaSourceKind,
        isPlaying: Bool,
        playbackRate: Double = 1.0,
        mediaType: MediaContentType = .music,
        trackId: String?,
        albumId: String? = nil,
        title: String?,
        artist: String?,
        durationSec: Double = 0,
        elapsedSec: Double = 0,
        provider: Provider? = nil,
        isUnattendedRemoteSpeaker: Bool? = nil,
        earbudsConnectedHere: Bool? = nil,
        lastUserControlAtMs: Int64? = nil,
        shazamScore: Double? = nil,
        shazamSustainedSec: Double? = nil
    ) {
        self.sourceDeviceId = sourceDeviceId
        self.sourceKind = sourceKind
        self.isPlaying = isPlaying
        self.playbackRate = playbackRate
        self.mediaType = mediaType
        self.trackId = trackId
        self.albumId = albumId
        self.title = title
        self.artist = artist
        self.durationSec = durationSec
        self.elapsedSec = elapsedSec
        self.provider = provider
        self.isUnattendedRemoteSpeaker = isUnattendedRemoteSpeaker
        self.earbudsConnectedHere = earbudsConnectedHere
        self.lastUserControlAtMs = lastUserControlAtMs
        self.shazamScore = shazamScore
        self.shazamSustainedSec = shazamSustainedSec
    }
}

public struct CalendarEventItem: Codable, Sendable, Equatable, Identifiable {
    public enum EventStatus: String, Codable, Sendable {
        case confirmed, tentative, canceled
    }
    public enum SelfResponse: String, Codable, Sendable {
        case accepted, declined, tentative, pending
    }
    public enum Availability: String, Codable, Sendable {
        case busy, free, tentative
    }

    public let id: String
    public let title: String
    public let startMs: Int64
    public let endMs: Int64
    public let isAllDay: Bool
    public let status: EventStatus
    public let selfResponse: SelfResponse
    public let availability: Availability
    public let attendees: [String]
    public let isExternal: Bool
    public let isOrganizedByUser: Bool?
    public let isRecurring: Bool?
    public let locationText: String?
    public let lat: Double?
    public let lon: Double?
    public let conferenceUrl: String?
    public var aiBrief: String?

    public init(
        id: String,
        title: String,
        startMs: Int64,
        endMs: Int64,
        isAllDay: Bool,
        status: EventStatus,
        selfResponse: SelfResponse,
        availability: Availability,
        attendees: [String],
        isExternal: Bool,
        isOrganizedByUser: Bool? = nil,
        isRecurring: Bool? = nil,
        locationText: String? = nil,
        lat: Double? = nil,
        lon: Double? = nil,
        conferenceUrl: String? = nil,
        aiBrief: String? = nil
    ) {
        self.id = id
        self.title = title
        self.startMs = startMs
        self.endMs = endMs
        self.isAllDay = isAllDay
        self.status = status
        self.selfResponse = selfResponse
        self.availability = availability
        self.attendees = attendees
        self.isExternal = isExternal
        self.isOrganizedByUser = isOrganizedByUser
        self.isRecurring = isRecurring
        self.locationText = locationText
        self.lat = lat
        self.lon = lon
        self.conferenceUrl = conferenceUrl
        self.aiBrief = aiBrief
    }
}

public struct CalendarEventsPayload: Codable, Sendable, Equatable {
    public let events: [CalendarEventItem]
    public let isHoliday: Bool?

    public init(events: [CalendarEventItem], isHoliday: Bool? = nil) {
        self.events = events
        self.isHoliday = isHoliday
    }
}

public struct FocusPayload: Codable, Sendable, Equatable {
    public let isFocused: Bool
    public let focusName: String?
    public let isOnPhoneCall: Bool
    public let passengerOverrideUntilMs: Int64?

    public init(
        isFocused: Bool,
        focusName: String?,
        isOnPhoneCall: Bool = false,
        passengerOverrideUntilMs: Int64? = nil
    ) {
        self.isFocused = isFocused
        self.focusName = focusName
        self.isOnPhoneCall = isOnPhoneCall
        self.passengerOverrideUntilMs = passengerOverrideUntilMs
    }
}

public struct PhoneScreenPayload: Codable, Sendable, Equatable {
    public let isScreenActive: Bool
    public let foregroundApp: String?

    public init(isScreenActive: Bool, foregroundApp: String? = nil) {
        self.isScreenActive = isScreenActive
        self.foregroundApp = foregroundApp
    }
}

public struct AmbientSigPayload: Codable, Sendable, Equatable {
    public let wifiConnected: Bool
    public let radioHashes: [String]
    public let carPlayConnected: Bool?

    public init(wifiConnected: Bool, radioHashes: [String], carPlayConnected: Bool? = nil) {
        self.wifiConnected = wifiConnected
        self.radioHashes = radioHashes
        self.carPlayConnected = carPlayConnected
    }
}

public struct WeatherPayload: Codable, Sendable, Equatable {
    public let tempC: Double
    public let condition: String
    public let precipMmPerHr: Double
    public let precipNext15mMmPerHr: Double
    public let precipDeltaMmPerHr: Double
    public let rainStartsInMin: Int?

    public init(
        tempC: Double,
        condition: String,
        precipMmPerHr: Double,
        precipNext15mMmPerHr: Double,
        precipDeltaMmPerHr: Double,
        rainStartsInMin: Int? = nil
    ) {
        self.tempC = tempC
        self.condition = condition
        self.precipMmPerHr = precipMmPerHr
        self.precipNext15mMmPerHr = precipNext15mMmPerHr
        self.precipDeltaMmPerHr = precipDeltaMmPerHr
        self.rainStartsInMin = rainStartsInMin
    }
}

public enum DesktopAppCategory: String, Codable, Sendable {
    case ide, terminal, browser
    case commsCall = "comms_call"
    case media, other
}

public enum HostOS: String, Codable, Sendable {
    case macos, windows, linux
}

public struct HostPresencePayload: Codable, Sendable, Equatable {
    public let hostId: String
    public let hostName: String
    public let os: HostOS
    public let screenLocked: Bool
    public let hidIdleSec: Double
    public let appCategory: DesktopAppCategory
    public let frontmostApp: String?
    public let micInUse: Bool
    public let camInUse: Bool
    public let fullScreenMedia: Bool
    public let proximityOk: Bool
    public let bleRssi: Int?

    public init(
        hostId: String,
        hostName: String,
        os: HostOS,
        screenLocked: Bool,
        hidIdleSec: Double,
        appCategory: DesktopAppCategory,
        frontmostApp: String? = nil,
        micInUse: Bool,
        camInUse: Bool,
        fullScreenMedia: Bool,
        proximityOk: Bool,
        bleRssi: Int? = nil
    ) {
        self.hostId = hostId
        self.hostName = hostName
        self.os = os
        self.screenLocked = screenLocked
        self.hidIdleSec = hidIdleSec
        self.appCategory = appCategory
        self.frontmostApp = frontmostApp
        self.micInUse = micInUse
        self.camInUse = camInUse
        self.fullScreenMedia = fullScreenMedia
        self.proximityOk = proximityOk
        self.bleRssi = bleRssi
    }
}

// MARK: - 14 Situation States, Places, and WorldState

public enum SituationState: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case sleeping = "SLEEPING"
    case morningRoutine = "MORNING_ROUTINE"
    case commutingWalk = "COMMUTING_WALK"
    case commutingTransit = "COMMUTING_TRANSIT"
    case driving = "DRIVING"
    case deepWork = "DEEP_WORK"
    case inMeeting = "IN_MEETING"
    case inConversation = "IN_CONVERSATION"
    case errandWalk = "ERRAND_WALK"
    case workout = "WORKOUT"
    case relaxingHome = "RELAXING_HOME"
    case socialOuting = "SOCIAL_OUTING"
    case travelingNewCity = "TRAVELING_NEW_CITY"
    case transitioning = "TRANSITIONING"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .sleeping: return "Sleeping"
        case .morningRoutine: return "Morning Routine"
        case .commutingWalk: return "Commuting Walk"
        case .commutingTransit: return "Transit Commute"
        case .driving: return "Driving"
        case .deepWork: return "Deep Work"
        case .inMeeting: return "In Meeting"
        case .inConversation: return "In Conversation"
        case .errandWalk: return "Errand Walk"
        case .workout: return "Workout"
        case .relaxingHome: return "Relaxing Home"
        case .socialOuting: return "Social Outing"
        case .travelingNewCity: return "Traveling"
        case .transitioning: return "Transitioning"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .sleeping: return "moon.zzz.fill"
        case .morningRoutine: return "sunrise.fill"
        case .commutingWalk: return "figure.walk"
        case .commutingTransit: return "tram.fill"
        case .driving: return "car.fill"
        case .deepWork: return "laptopcomputer"
        case .inMeeting: return "person.2.wave.2.fill"
        case .inConversation: return "bubble.left.and.bubble.right.fill"
        case .errandWalk: return "bag.fill"
        case .workout: return "figure.run"
        case .relaxingHome: return "house.fill"
        case .socialOuting: return "sparkles"
        case .travelingNewCity: return "airplane"
        case .transitioning: return "arrow.left.arrow.right"
        }
    }
}

public enum PlaceCategory: String, Codable, Sendable, CaseIterable, Hashable {
    case home = "HOME"
    case work = "WORK"
    case gym = "GYM"
    case cafe = "CAFE"
    case transitHub = "TRANSIT_HUB"
    case frequentSpot = "FREQUENT_SPOT"
    case custom = "CUSTOM"

    public var displayName: String {
        switch self {
        case .home: return "Home"
        case .work: return "Work"
        case .gym: return "Gym"
        case .cafe: return "Cafe"
        case .transitHub: return "Transit Hub"
        case .frequentSpot: return "Frequent Spot"
        case .custom: return "Custom"
        }
    }
}

public enum DayType: String, Codable, Sendable, Hashable {
    case weekday = "WEEKDAY"
    case weekend = "WEEKEND"
}

public struct ExitBearingStats: Codable, Sendable, Equatable {
    public var sinSum: Double
    public var cosSum: Double
    public var weight: Double

    public init(sinSum: Double = 0, cosSum: Double = 0, weight: Double = 0) {
        self.sinSum = sinSum
        self.cosSum = cosSum
        self.weight = weight
    }
}

public struct PlaceCluster: Codable, Sendable, Equatable, Identifiable {
    public enum ClusterStatus: String, Codable, Sendable {
        case candidate = "CANDIDATE"
        case confirmed = "CONFIRMED"
        case archived = "ARCHIVED"
    }

    public let id: String
    public var label: String
    public var category: PlaceCategory
    public var userPinned: Bool
    public var status: ClusterStatus
    public var lat: Double
    public var lon: Double
    public var precisionWeightSum: Double
    public var radiusM: Double
    public var radioSignatures: [String: Double]
    public var visitCount: Int
    public var decayedVisitWeight: Double
    public var totalDwellSec: Double
    public var overnightDwellSec: Double
    public var workdayDwellSec: Double
    public var workoutVisits: Int
    public var postTransitExits: Int
    public var lastVisitedMs: Int64
    public var exitBearings: [String: ExitBearingStats]

    public init(
        id: String,
        label: String,
        category: PlaceCategory,
        userPinned: Bool,
        status: ClusterStatus,
        lat: Double,
        lon: Double,
        precisionWeightSum: Double,
        radiusM: Double,
        radioSignatures: [String: Double],
        visitCount: Int,
        decayedVisitWeight: Double,
        totalDwellSec: Double,
        overnightDwellSec: Double,
        workdayDwellSec: Double,
        workoutVisits: Int,
        postTransitExits: Int,
        lastVisitedMs: Int64,
        exitBearings: [String: ExitBearingStats] = [:]
    ) {
        self.id = id
        self.label = label
        self.category = category
        self.userPinned = userPinned
        self.status = status
        self.lat = lat
        self.lon = lon
        self.precisionWeightSum = precisionWeightSum
        self.radiusM = radiusM
        self.radioSignatures = radioSignatures
        self.visitCount = visitCount
        self.decayedVisitWeight = decayedVisitWeight
        self.totalDwellSec = totalDwellSec
        self.overnightDwellSec = overnightDwellSec
        self.workdayDwellSec = workdayDwellSec
        self.workoutVisits = workoutVisits
        self.postTransitExits = postTransitExits
        self.lastVisitedMs = lastVisitedMs
        self.exitBearings = exitBearings
    }
}

public struct PredictedNextPlace: Codable, Sendable, Equatable, Identifiable {
    public var id: String { placeId }
    public let placeId: String
    public let label: String
    public let category: PlaceCategory
    public let probability: Double
    public let etaSeconds: Int?
    public let distanceM: Int
    public let bearingAlignment: Double

    public init(
        placeId: String,
        label: String,
        category: PlaceCategory,
        probability: Double,
        etaSeconds: Int?,
        distanceM: Int,
        bearingAlignment: Double
    ) {
        self.placeId = placeId
        self.label = label
        self.category = category
        self.probability = probability
        self.etaSeconds = etaSeconds
        self.distanceM = distanceM
        self.bearingAlignment = bearingAlignment
    }
}

public enum PrimaryAttentionSurface: String, Codable, Sendable {
    case desktopHost = "DESKTOP_HOST"
    case iphone = "IPHONE"
    case glassesMobile = "GLASSES_MOBILE"
    case transitioningHandoff = "TRANSITIONING_HANDOFF"

    public var displayName: String {
        switch self {
        case .desktopHost: return "Desktop Host"
        case .iphone: return "iPhone"
        case .glassesMobile: return "G2 Mobile"
        case .transitioningHandoff: return "Handoff"
        }
    }
}

public enum MicHandoffState: String, Codable, Sendable {
    case idle = "IDLE"
    case requested = "REQUESTED"
    case armingBleMic = "ARMING_BLE_MIC"
    case streamingTranscription = "STREAMING_TRANSCRIPTION"
    case finalizing = "FINALIZING"
    case committed = "COMMITTED"
    case aborted = "ABORTED"
}

public struct ActiveMediaOwner: Codable, Sendable, Equatable {
    public let deviceId: String?
    public let kind: MediaSourceKind
    public let confidence: Double
    public let controlEndpoint: String?

    public init(
        deviceId: String? = nil,
        kind: MediaSourceKind = .none,
        confidence: Double = 0,
        controlEndpoint: String? = nil
    ) {
        self.deviceId = deviceId
        self.kind = kind
        self.confidence = confidence
        self.controlEndpoint = controlEndpoint
    }
}

public struct WorldState: Codable, Sendable, Equatable {
    public struct PlaceState: Codable, Sendable, Equatable {
        public var currentPlaceId: String?
        public var currentPlaceCategory: String // PlaceCategory rawValue or "UNKNOWN"
        public var currentPlaceLabel: String?
        public var placeDwellMs: Int64
        public var visitCount: Int
        public var walkedDistanceFromAnchorM: Double
        public var predictedNextPlaces: [PredictedNextPlace]
    }

    public struct HardwareState: Codable, Sendable, Equatable {
        public enum HeadState: String, Codable, Sendable {
            case still = "STILL"
            case glanceUp = "GLANCE_UP"
            case walkingGait = "WALKING_GAIT"
            case rapidTurn = "RAPID_TURN"
        }

        public var glassesConnected: Bool
        public var ringConnected: Bool
        public var isWearingGlasses: Bool
        public var isInCase: Bool
        public var glassesBatteryPct: Int
        public var ringBatteryPct: Int?
        public var nativeG2AppActive: Bool
        public var headState: HeadState
    }

    public struct EtiquetteAndSafetyState: Codable, Sendable, Equatable {
        public var isSpeakingOrInConversation: Bool
        public var isOnPhoneCall: Bool
        public var isCrossingStreet: Bool
        public var isDrivingSafetyLock: Bool
        public var isPhoneScreenActive: Bool
        public var isFocusModeActive: Bool
        public var focusModeName: String?
        public var isCinemaMode: Bool
    }

    public struct MediaState: Codable, Sendable, Equatable {
        public enum Route: String, Codable, Sendable {
            case earbuds, car, speaker
            case externalAirplayOrRemote = "external_airplay_or_remote"
        }

        public var isPlaying: Bool
        public var mediaType: MediaContentType
        public var outputRoute: Route
        public var earbudsWorn: Bool
        public var trackId: String?
        public var title: String?
        public var artist: String?
        public var albumId: String?
        public var durationSec: Double
        public var elapsedSec: Double
        public var recentSkipCount60s: Int
    }

    public struct CalendarState: Codable, Sendable, Equatable {
        public var inActiveMeeting: Bool
        public var activeMeetingTitle: String?
        public var activeMeetingIsExternal: Bool
        public var nextMeetingId: String?
        public var nextMeetingTitle: String?
        public var nextMeetingStartsInSec: Int?
        public var nextMeetingIsInPerson: Bool
        public var nextMeetingEtaDeltaSec: Int?
        public var nextMeetingBrief: String?
    }

    public struct ContinuityState: Codable, Sendable, Equatable {
        public var primarySurface: PrimaryAttentionSurface
        public var activeHostId: String?
        public var activeHostName: String?
        public var atDeskActive: Bool
        public var desktopCallActive: Bool
        public var desktopAppCategory: DesktopAppCategory?
        public var activeMediaOwner: ActiveMediaOwner
        public var micHandoffState: MicHandoffState
        public var micHandoffSessionId: String?
        public var micHandoffTargetHostId: String?
    }

    public struct WeatherState: Codable, Sendable, Equatable {
        public var tempC: Double?
        public var condition: String?
        public var precipNext15mMmPerHr: Double
        public var precipDeltaMmPerHr: Double
        public var rainStartsInMin: Int?
    }

    public struct MotionState: Codable, Sendable, Equatable {
        public var cadenceStepsPerSec: Double
        public var outdoorWalkActive: Bool
        public var speedMps: Double
    }

    public var timestampMs: Int64
    public var dominantSituation: SituationState
    public var situationBelief: [String: Double]
    public var situationConfidence: Double
    public var situationDwellMs: Int64
    public var isTravelMode: Bool
    public var place: PlaceState
    public var hardware: HardwareState
    public var etiquetteAndSafety: EtiquetteAndSafetyState
    public var media: MediaState
    public var calendar: CalendarState
    public var continuity: ContinuityState
    public var weather: WeatherState
    public var motion: MotionState
    public var routineAnomalyScore: Double
    public var breakpointScore: Double
    public var interruptibilityScore: Double
    public var hardVetoReason: String?

    public static func initial(nowMs: Int64 = ContextClock.nowMs()) -> WorldState {
        var belief: [String: Double] = [:]
        for s in SituationState.allCases {
            belief[s.rawValue] = s == .transitioning ? 0.45 : (0.55 / Double(SituationState.allCases.count - 1))
        }
        return WorldState(
            timestampMs: nowMs,
            dominantSituation: .transitioning,
            situationBelief: belief,
            situationConfidence: 0.45,
            situationDwellMs: 0,
            isTravelMode: false,
            place: PlaceState(
                currentPlaceId: nil,
                currentPlaceCategory: "UNKNOWN",
                currentPlaceLabel: nil,
                placeDwellMs: 0,
                visitCount: 0,
                walkedDistanceFromAnchorM: 0,
                predictedNextPlaces: []
            ),
            hardware: HardwareState(
                glassesConnected: true,
                ringConnected: true,
                isWearingGlasses: true,
                isInCase: false,
                glassesBatteryPct: 86,
                ringBatteryPct: 91,
                nativeG2AppActive: false,
                headState: .still
            ),
            etiquetteAndSafety: EtiquetteAndSafetyState(
                isSpeakingOrInConversation: false,
                isOnPhoneCall: false,
                isCrossingStreet: false,
                isDrivingSafetyLock: false,
                isPhoneScreenActive: false,
                isFocusModeActive: false,
                focusModeName: nil,
                isCinemaMode: false
            ),
            media: MediaState(
                isPlaying: false,
                mediaType: .unknown,
                outputRoute: .speaker,
                earbudsWorn: false,
                trackId: nil,
                title: nil,
                artist: nil,
                albumId: nil,
                durationSec: 0,
                elapsedSec: 0,
                recentSkipCount60s: 0
            ),
            calendar: CalendarState(
                inActiveMeeting: false,
                activeMeetingTitle: nil,
                activeMeetingIsExternal: false,
                nextMeetingId: nil,
                nextMeetingTitle: nil,
                nextMeetingStartsInSec: nil,
                nextMeetingIsInPerson: false,
                nextMeetingEtaDeltaSec: nil,
                nextMeetingBrief: nil
            ),
            continuity: ContinuityState(
                primarySurface: .glassesMobile,
                activeHostId: nil,
                activeHostName: nil,
                atDeskActive: false,
                desktopCallActive: false,
                desktopAppCategory: nil,
                activeMediaOwner: ActiveMediaOwner(),
                micHandoffState: .idle,
                micHandoffSessionId: nil,
                micHandoffTargetHostId: nil
            ),
            weather: WeatherState(
                tempC: nil,
                condition: nil,
                precipNext15mMmPerHr: 0,
                precipDeltaMmPerHr: 0,
                rainStartsInMin: nil
            ),
            motion: MotionState(
                cadenceStepsPerSec: 0,
                outdoorWalkActive: false,
                speedMps: 0
            ),
            routineAnomalyScore: 0.1,
            breakpointScore: 0.0,
            interruptibilityScore: 0.72,
            hardVetoReason: nil
        )
    }
}

// MARK: - Cards, Actions, Feedback, Policy Rules & Traces

public enum PriorityTier: String, Codable, Sendable, Comparable {
    case p0SafetyUrgent = "P0_SAFETY_URGENT"
    case p1TimelyAction = "P1_TIMELY_ACTION"
    case p2AmbientGlance = "P2_AMBIENT_GLANCE"
    case p3PassiveDashboard = "P3_PASSIVE_DASHBOARD"

    private var rank: Int {
        switch self {
        case .p0SafetyUrgent: return 0
        case .p1TimelyAction: return 1
        case .p2AmbientGlance: return 2
        case .p3PassiveDashboard: return 3
        }
    }

    public static func < (lhs: PriorityTier, rhs: PriorityTier) -> Bool {
        lhs.rank < rhs.rank
    }
}

public enum CardFamily: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case music
    case walkNav = "walk_nav"
    case meetingPrep = "meeting_prep"
    case weatherShift = "weather_shift"
    case placeArrival = "place_arrival"
    case commuteEta = "commute_eta"
    case focusNudge = "focus_nudge"
    case voiceAmbient = "voice_ambient"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .music: return "Music"
        case .walkNav: return "Walk Nav"
        case .meetingPrep: return "Meeting Prep"
        case .weatherShift: return "Weather Shift"
        case .placeArrival: return "Place Arrival"
        case .commuteEta: return "Commute ETA"
        case .focusNudge: return "Focus Nudge"
        case .voiceAmbient: return "Voice / Ambient"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .music: return "music.note"
        case .walkNav: return "figure.walk.motion"
        case .meetingPrep: return "calendar.badge.clock"
        case .weatherShift: return "cloud.rain.fill"
        case .placeArrival: return "mappin.and.ellipse"
        case .commuteEta: return "tram.fill"
        case .focusNudge: return "sparkles.rectangle.stack"
        case .voiceAmbient: return "waveform.circle.fill"
        }
    }
}

public struct CardAction: Codable, Sendable, Equatable, Identifiable {
    public enum Command: String, Codable, Sendable {
        case mediaNext = "media_next"
        case mediaPrev = "media_prev"
        case mediaPlayPause = "media_play_pause"
        case startWalkNav = "start_walk_nav"
        case openMeetingBrief = "open_meeting_brief"
        case startMicHandoff = "start_mic_handoff"
        case stopMicHandoff = "stop_mic_handoff"
        case snoozeFamily = "snooze_family"
        case thumbsUp = "thumbs_up"
        case thumbsDown = "thumbs_down"
        case muteContext = "mute_context"
        case dismiss
    }

    public let id: String
    public let label: String
    public let command: Command
    public let targetHostId: String?
    public let meta: [String: AnyCodableValue]?

    public init(
        id: String = UUID().uuidString,
        label: String,
        command: Command,
        targetHostId: String? = nil,
        meta: [String: AnyCodableValue]? = nil
    ) {
        self.id = id
        self.label = label
        self.command = command
        self.targetHostId = targetHostId
        self.meta = meta
    }
}

public struct ContextCard: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let dedupeKey: String
    public let family: CardFamily
    public let tier: PriorityTier
    public let createdAtMs: Int64
    public let expiresAtMs: Int64
    public let eyebrow: String
    public let headline: String
    public let detail: String
    public let actions: [CardAction]
    public let triggerConfidence: Double
    public let domainSignal: Double
    public let inPlaceUpdate: Bool?
    public let meta: [String: AnyCodableValue]?

    public init(
        id: String = UUID().uuidString,
        dedupeKey: String,
        family: CardFamily,
        tier: PriorityTier,
        createdAtMs: Int64 = ContextClock.nowMs(),
        expiresAtMs: Int64? = nil,
        eyebrow: String,
        headline: String,
        detail: String,
        actions: [CardAction],
        triggerConfidence: Double,
        domainSignal: Double,
        inPlaceUpdate: Bool? = nil,
        meta: [String: AnyCodableValue]? = nil
    ) {
        self.id = id
        self.dedupeKey = dedupeKey
        self.family = family
        self.tier = tier
        self.createdAtMs = createdAtMs
        self.expiresAtMs = expiresAtMs ?? (createdAtMs + 60_000)
        self.eyebrow = eyebrow
        self.headline = headline
        self.detail = detail
        self.actions = actions
        self.triggerConfidence = triggerConfidence
        self.domainSignal = domainSignal
        self.inPlaceUpdate = inPlaceUpdate
        self.meta = meta
    }
}

public typealias CardCandidate = ContextCard

public enum CardPresentationState: String, Codable, Sendable {
    case silent = "SILENT"
    case presented = "PRESENTED"
    case extended = "EXTENDED"
    case acted = "ACTED"
    case feedbackGiven = "FEEDBACK_GIVEN"
    case fading = "FADING"
}

public struct ActiveCardView: Codable, Sendable, Equatable {
    public let decisionId: String
    public let card: ContextCard
    public var state: CardPresentationState
    public let presentedAtMs: Int64
    public var dwellDurationMs: Int64
    public var expiresAtMs: Int64
    public var textColor: Int
    public let inputHint: String
    public var showInlineRating: Bool
    public var selectedActionIndex: Int
    public var ackMessage: String?
    public var headExaminedMs: Int64
    public let featureVector: [Double]
}

public enum FeedbackOutcome: String, Codable, Sendable {
    case actionTaken = "ACTION_TAKEN"
    case explicitThumbsUp = "EXPLICIT_THUMBS_UP"
    case explicitThumbsDown = "EXPLICIT_THUMBS_DOWN"
    case actionAndThumbsUp = "ACTION_AND_THUMBS_UP"
    case passiveExamined = "PASSIVE_EXAMINED"
    case passiveUnexamined = "PASSIVE_UNEXAMINED"
    case lateClear = "LATE_CLEAR"
    case instantDismiss = "INSTANT_DISMISS"
    case preempted = "PREEMPTED"
}

public enum FeedbackSource: String, Codable, Sendable {
    case glassesRing = "glasses_ring"
    case glassesTemple = "glasses_temple"
    case iosTimeline = "ios_timeline"
    case studioUi = "studio_ui"
    case systemTimer = "system_timer"
}

public struct FeedbackEvent: Codable, Sendable, Equatable {
    public let decisionId: String
    public let family: CardFamily
    public let outcome: FeedbackOutcome
    public let timestampMs: Int64
    public let source: FeedbackSource
    public let reactionTimeMs: Int64?
    public let isUndo: Bool?

    public init(
        decisionId: String,
        family: CardFamily,
        outcome: FeedbackOutcome,
        timestampMs: Int64 = ContextClock.nowMs(),
        source: FeedbackSource,
        reactionTimeMs: Int64? = nil,
        isUndo: Bool? = nil
    ) {
        self.decisionId = decisionId
        self.family = family
        self.outcome = outcome
        self.timestampMs = timestampMs
        self.source = source
        self.reactionTimeMs = reactionTimeMs
        self.isUndo = isUndo
    }
}

public struct PolicyRule: Codable, Sendable, Equatable, Identifiable {
    public enum Effect: String, Codable, Sendable {
        case never = "NEVER"
        case always = "ALWAYS"
    }

    public let id: String
    public let createdAtMs: Int64
    public var effect: Effect
    /// CardFamily.rawValue or "ALL"
    public var family: String
    /// SituationState.rawValue or "ANY"
    public var situation: String?
    /// PlaceCategory.rawValue or "ANY"
    public var placeCategory: String?
    /// DayType.rawValue or "ANY"
    public var dayType: String?
    public var focusModeName: String?
    public var label: String
    public var enabled: Bool

    public init(
        id: String = UUID().uuidString,
        createdAtMs: Int64 = ContextClock.nowMs(),
        effect: Effect,
        family: String,
        situation: String? = "ANY",
        placeCategory: String? = "ANY",
        dayType: String? = "ANY",
        focusModeName: String? = nil,
        label: String,
        enabled: Bool = true
    ) {
        self.id = id
        self.createdAtMs = createdAtMs
        self.effect = effect
        self.family = family
        self.situation = situation
        self.placeCategory = placeCategory
        self.dayType = dayType
        self.focusModeName = focusModeName
        self.label = label
        self.enabled = enabled
    }
}

public struct DecisionTrace: Codable, Sendable, Equatable, Identifiable {
    public enum Decision: String, Codable, Sendable {
        case presented = "PRESENTED"
        case queued = "QUEUED"
        case suppressed = "SUPPRESSED"
        case dropped = "DROPPED"
    }

    public enum ExplicitRating: String, Codable, Sendable {
        case up, down
    }

    public var id: String { decisionId }
    public let decisionId: String
    public let timestampMs: Int64
    public let family: CardFamily
    public let tier: PriorityTier
    public let eyebrow: String
    public let headline: String
    public let detail: String
    public let situation: SituationState
    public let placeLabel: String?
    public let interruptibilityScore: Double
    public let banditScore: Double
    public let ucbMean: Double
    public let ucbBonus: Double
    public let tsProb: Double
    public let threshold: Double
    public let decision: Decision
    public let reasonCode: String
    public var outcome: FeedbackOutcome?
    public var explicitRating: ExplicitRating?
    public let featureVector: [Double]
}

public struct DayEpisode: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public var situation: SituationState
    public var placeId: String?
    public var placeLabel: String?
    public let startMs: Int64
    public var endMs: Int64
    public var confidence: Double
    public var userCorrected: Bool?

    public init(
        id: String = UUID().uuidString,
        situation: SituationState,
        placeId: String? = nil,
        placeLabel: String? = nil,
        startMs: Int64,
        endMs: Int64,
        confidence: Double,
        userCorrected: Bool? = nil
    ) {
        self.id = id
        self.situation = situation
        self.placeId = placeId
        self.placeLabel = placeLabel
        self.startMs = startMs
        self.endMs = endMs
        self.confidence = confidence
        self.userCorrected = userCorrected
    }
}

public struct AttentionBudgetSnapshot: Codable, Sendable, Equatable {
    public let shortTokens: Double
    public let shortCap: Double
    public let longTokens: Double
    public let longCap: Double
    public let cardsPresentedLastHour: Int
}

public struct BanditWeightItem: Codable, Sendable, Equatable, Identifiable {
    public var id: String { feature }
    public let feature: String
    public let weight: Double
}

public struct BanditFamilySummary: Codable, Sendable, Equatable {
    public let threshold: Double
    public let dwellOffsetSec: Double
    public let interactions: Int
    public let dismissRateEma: Double
    public let topPositiveWeights: [BanditWeightItem]
    public let topNegativeWeights: [BanditWeightItem]
}

public struct DayMapSnapshot: Codable, Sendable, Equatable {
    public let generatedAtMs: Int64
    public let worldState: WorldState
    public let activeCard: ActiveCardView?
    public let episodes: [DayEpisode]
    public let decisions: [DecisionTrace]
    public let places: [PlaceCluster]
    public let rules: [PolicyRule]
    public let attentionBudget: AttentionBudgetSnapshot
    public let banditSummaries: [String: BanditFamilySummary]
}

// MARK: - Continuity Wire Messages (Exact Discriminated Union from types.ts)

public enum ContinuityMessage: Codable, Sendable, Equatable {
    public enum MediaAction: String, Codable, Sendable {
        case playPause = "play_pause"
        case next
        case previous
    }

    public enum MicInitiator: String, Codable, Sendable {
        case desktopButton = "desktop_button"
        case desktopHotkey = "desktop_hotkey"
        case ringGesture = "ring_gesture"
        case studio
    }

    public enum MicTargetSink: String, Codable, Sendable {
        case focusedCursor = "focused_cursor"
        case clipboard
        case aiInput = "ai_input"
    }

    public enum MicAckMode: String, Codable, Sendable {
        case lanPcmStream = "lan_pcm_stream"
        case phoneAsrDeltas = "phone_asr_deltas"
    }

    public enum MicNackReason: String, Codable, Sendable {
        case glassesNotWorn = "GLASSES_NOT_WORN"
        case glassesInCase = "GLASSES_IN_CASE"
        case nativeG2AppBusy = "NATIVE_G2_APP_BUSY"
        case lowBattery = "LOW_BATTERY"
        case callActive = "CALL_ACTIVE"
        case hostOffline = "HOST_OFFLINE"
        case alreadyActive = "ALREADY_ACTIVE"
    }

    case presenceHeartbeat(
        hostId: String,
        hostName: String,
        os: HostOS,
        observedAtMs: Int64,
        screenLocked: Bool,
        hidIdleSec: Double,
        appCategory: DesktopAppCategory,
        frontmostApp: String?,
        micInUse: Bool,
        camInUse: Bool,
        fullScreenMedia: Bool,
        proximityOk: Bool?,
        bleRssi: Int?
    )
    case mediaState(
        hostId: String,
        observedAtMs: Int64,
        isPlaying: Bool,
        mediaType: MediaContentType,
        trackId: String?,
        albumId: String?,
        title: String?,
        artist: String?,
        durationSec: Double?,
        elapsedSec: Double?,
        earbudsConnectedHere: Bool,
        lastUserControlAtMs: Int64
    )
    case mediaControlCmd(
        targetHostId: String,
        action: MediaAction,
        requestId: String
    )
    case micHandoffReq(
        sessionId: String,
        targetHostId: String,
        initiator: MicInitiator,
        targetSink: MicTargetSink,
        autoEndpointSilenceMs: Int
    )
    case micHandoffAck(
        sessionId: String,
        mode: MicAckMode,
        sampleRateHz: Int
    )
    case micHandoffNack(
        sessionId: String,
        reason: MicNackReason
    )
    case micPcmChunk(
        sessionId: String,
        seq: Int,
        speakerRole: GlassesAudioRolePayload.SpeakerRole,
        direction: Double?,
        pcmBase64: String
    )
    case micTranscriptDelta(
        sessionId: String,
        partialText: String,
        isFinal: Bool
    )
    case micHandoffCommit(
        sessionId: String,
        finalText: String?,
        reason: String?
    )
    case micHandoffCancel(
        sessionId: String,
        finalText: String?,
        reason: String?
    )

    private enum CodingKeys: String, CodingKey {
        case type
        case hostId, hostName, os, observedAtMs, screenLocked, hidIdleSec
        case appCategory, frontmostApp, micInUse, camInUse, fullScreenMedia, proximityOk, bleRssi
        case isPlaying, mediaType, trackId, albumId, title, artist, durationSec, elapsedSec
        case earbudsConnectedHere, lastUserControlAtMs
        case targetHostId, action, requestId
        case sessionId, initiator, targetSink, autoEndpointSilenceMs
        case mode, sampleRateHz, reason
        case seq, speakerRole, direction, pcmBase64
        case partialText, isFinal, finalText
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "PRESENCE_HEARTBEAT":
            self = .presenceHeartbeat(
                hostId: try c.decode(String.self, forKey: .hostId),
                hostName: try c.decode(String.self, forKey: .hostName),
                os: try c.decode(HostOS.self, forKey: .os),
                observedAtMs: try c.decode(Int64.self, forKey: .observedAtMs),
                screenLocked: try c.decode(Bool.self, forKey: .screenLocked),
                hidIdleSec: try c.decode(Double.self, forKey: .hidIdleSec),
                appCategory: try c.decode(DesktopAppCategory.self, forKey: .appCategory),
                frontmostApp: try c.decodeIfPresent(String.self, forKey: .frontmostApp),
                micInUse: try c.decode(Bool.self, forKey: .micInUse),
                camInUse: try c.decode(Bool.self, forKey: .camInUse),
                fullScreenMedia: try c.decode(Bool.self, forKey: .fullScreenMedia),
                proximityOk: try c.decodeIfPresent(Bool.self, forKey: .proximityOk),
                bleRssi: try c.decodeIfPresent(Int.self, forKey: .bleRssi)
            )
        case "MEDIA_STATE":
            self = .mediaState(
                hostId: try c.decode(String.self, forKey: .hostId),
                observedAtMs: try c.decode(Int64.self, forKey: .observedAtMs),
                isPlaying: try c.decode(Bool.self, forKey: .isPlaying),
                mediaType: try c.decode(MediaContentType.self, forKey: .mediaType),
                trackId: try c.decodeIfPresent(String.self, forKey: .trackId),
                albumId: try c.decodeIfPresent(String.self, forKey: .albumId),
                title: try c.decodeIfPresent(String.self, forKey: .title),
                artist: try c.decodeIfPresent(String.self, forKey: .artist),
                durationSec: try c.decodeIfPresent(Double.self, forKey: .durationSec),
                elapsedSec: try c.decodeIfPresent(Double.self, forKey: .elapsedSec),
                earbudsConnectedHere: try c.decode(Bool.self, forKey: .earbudsConnectedHere),
                lastUserControlAtMs: try c.decode(Int64.self, forKey: .lastUserControlAtMs)
            )
        case "MEDIA_CONTROL_CMD":
            self = .mediaControlCmd(
                targetHostId: try c.decode(String.self, forKey: .targetHostId),
                action: try c.decode(MediaAction.self, forKey: .action),
                requestId: try c.decode(String.self, forKey: .requestId)
            )
        case "MIC_HANDOFF_REQ":
            self = .micHandoffReq(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                targetHostId: try c.decode(String.self, forKey: .targetHostId),
                initiator: try c.decode(MicInitiator.self, forKey: .initiator),
                targetSink: try c.decode(MicTargetSink.self, forKey: .targetSink),
                autoEndpointSilenceMs: try c.decode(Int.self, forKey: .autoEndpointSilenceMs)
            )
        case "MIC_HANDOFF_ACK":
            self = .micHandoffAck(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                mode: try c.decode(MicAckMode.self, forKey: .mode),
                sampleRateHz: try c.decode(Int.self, forKey: .sampleRateHz)
            )
        case "MIC_HANDOFF_NACK":
            self = .micHandoffNack(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                reason: try c.decode(MicNackReason.self, forKey: .reason)
            )
        case "MIC_PCM_CHUNK":
            self = .micPcmChunk(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                seq: try c.decode(Int.self, forKey: .seq),
                speakerRole: try c.decode(GlassesAudioRolePayload.SpeakerRole.self, forKey: .speakerRole),
                direction: try c.decodeIfPresent(Double.self, forKey: .direction),
                pcmBase64: try c.decode(String.self, forKey: .pcmBase64)
            )
        case "MIC_TRANSCRIPT_DELTA":
            self = .micTranscriptDelta(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                partialText: try c.decode(String.self, forKey: .partialText),
                isFinal: try c.decode(Bool.self, forKey: .isFinal)
            )
        case "MIC_HANDOFF_COMMIT":
            self = .micHandoffCommit(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                finalText: try c.decodeIfPresent(String.self, forKey: .finalText),
                reason: try c.decodeIfPresent(String.self, forKey: .reason)
            )
        case "MIC_HANDOFF_CANCEL":
            self = .micHandoffCancel(
                sessionId: try c.decode(String.self, forKey: .sessionId),
                finalText: try c.decodeIfPresent(String.self, forKey: .finalText),
                reason: try c.decodeIfPresent(String.self, forKey: .reason)
            )
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: c,
                debugDescription: "Unknown ContinuityMessage type: \(type)"
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case let .presenceHeartbeat(hostId, hostName, os, observedAtMs, screenLocked, hidIdleSec, appCategory, frontmostApp, micInUse, camInUse, fullScreenMedia, proximityOk, bleRssi):
            try c.encode("PRESENCE_HEARTBEAT", forKey: .type)
            try c.encode(hostId, forKey: .hostId)
            try c.encode(hostName, forKey: .hostName)
            try c.encode(os, forKey: .os)
            try c.encode(observedAtMs, forKey: .observedAtMs)
            try c.encode(screenLocked, forKey: .screenLocked)
            try c.encode(hidIdleSec, forKey: .hidIdleSec)
            try c.encode(appCategory, forKey: .appCategory)
            try c.encodeIfPresent(frontmostApp, forKey: .frontmostApp)
            try c.encode(micInUse, forKey: .micInUse)
            try c.encode(camInUse, forKey: .camInUse)
            try c.encode(fullScreenMedia, forKey: .fullScreenMedia)
            try c.encodeIfPresent(proximityOk, forKey: .proximityOk)
            try c.encodeIfPresent(bleRssi, forKey: .bleRssi)
        case let .mediaState(hostId, observedAtMs, isPlaying, mediaType, trackId, albumId, title, artist, durationSec, elapsedSec, earbudsConnectedHere, lastUserControlAtMs):
            try c.encode("MEDIA_STATE", forKey: .type)
            try c.encode(hostId, forKey: .hostId)
            try c.encode(observedAtMs, forKey: .observedAtMs)
            try c.encode(isPlaying, forKey: .isPlaying)
            try c.encode(mediaType, forKey: .mediaType)
            try c.encodeIfPresent(trackId, forKey: .trackId)
            try c.encodeIfPresent(albumId, forKey: .albumId)
            try c.encodeIfPresent(title, forKey: .title)
            try c.encodeIfPresent(artist, forKey: .artist)
            try c.encodeIfPresent(durationSec, forKey: .durationSec)
            try c.encodeIfPresent(elapsedSec, forKey: .elapsedSec)
            try c.encode(earbudsConnectedHere, forKey: .earbudsConnectedHere)
            try c.encode(lastUserControlAtMs, forKey: .lastUserControlAtMs)
        case let .mediaControlCmd(targetHostId, action, requestId):
            try c.encode("MEDIA_CONTROL_CMD", forKey: .type)
            try c.encode(targetHostId, forKey: .targetHostId)
            try c.encode(action, forKey: .action)
            try c.encode(requestId, forKey: .requestId)
        case let .micHandoffReq(sessionId, targetHostId, initiator, targetSink, autoEndpointSilenceMs):
            try c.encode("MIC_HANDOFF_REQ", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(targetHostId, forKey: .targetHostId)
            try c.encode(initiator, forKey: .initiator)
            try c.encode(targetSink, forKey: .targetSink)
            try c.encode(autoEndpointSilenceMs, forKey: .autoEndpointSilenceMs)
        case let .micHandoffAck(sessionId, mode, sampleRateHz):
            try c.encode("MIC_HANDOFF_ACK", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(mode, forKey: .mode)
            try c.encode(sampleRateHz, forKey: .sampleRateHz)
        case let .micHandoffNack(sessionId, reason):
            try c.encode("MIC_HANDOFF_NACK", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(reason, forKey: .reason)
        case let .micPcmChunk(sessionId, seq, speakerRole, direction, pcmBase64):
            try c.encode("MIC_PCM_CHUNK", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(seq, forKey: .seq)
            try c.encode(speakerRole, forKey: .speakerRole)
            try c.encodeIfPresent(direction, forKey: .direction)
            try c.encode(pcmBase64, forKey: .pcmBase64)
        case let .micTranscriptDelta(sessionId, partialText, isFinal):
            try c.encode("MIC_TRANSCRIPT_DELTA", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(partialText, forKey: .partialText)
            try c.encode(isFinal, forKey: .isFinal)
        case let .micHandoffCommit(sessionId, finalText, reason):
            try c.encode("MIC_HANDOFF_COMMIT", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encodeIfPresent(finalText, forKey: .finalText)
            try c.encodeIfPresent(reason, forKey: .reason)
        case let .micHandoffCancel(sessionId, finalText, reason):
            try c.encode("MIC_HANDOFF_CANCEL", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encodeIfPresent(finalText, forKey: .finalText)
            try c.encodeIfPresent(reason, forKey: .reason)
        }
    }
}

// MARK: - Clock Utility

public enum ContextClock {
    public static func nowMs() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000.0)
    }
}
