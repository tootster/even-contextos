import AppIntents
import Foundation

// MARK: - Shared Headless Bridge for iOS Shortcuts Personal Automations

public actor ContextIntentBridge {
    public static let shared = ContextIntentBridge()

    private var engine: Tier0BehaviorEngine?
    private var relayForwarder: (@Sendable (AnySignalEnvelope) async -> Void)?
    private var dictationTrigger: (@Sendable (String?) async -> String)?

    public func bind(
        engine: Tier0BehaviorEngine,
        relayForwarder: @escaping @Sendable (AnySignalEnvelope) async -> Void,
        dictationTrigger: @escaping @Sendable (String?) async -> String
    ) {
        self.engine = engine
        self.relayForwarder = relayForwarder
        self.dictationTrigger = dictationTrigger
    }

    public func ingestAndForward(_ env: AnySignalEnvelope) async {
        let targetEngine = engine ?? Tier0BehaviorEngine()
        _ = await targetEngine.ingestErasedSignal(env)
        await relayForwarder?(env)
    }

    public func rateLastCard(isHelpful: Bool) async -> String {
        let targetEngine = engine ?? Tier0BehaviorEngine()
        let snap = await targetEngine.snapshot()
        guard let last = snap.decisions.first else {
            return "No recent ContextOS card found to rate."
        }
        let outcome: FeedbackOutcome = isHelpful ? .explicitThumbsUp : .explicitThumbsDown
        _ = await targetEngine.recordFeedback(
            FeedbackEvent(
                decisionId: last.decisionId,
                family: last.family,
                outcome: outcome,
                source: .iosTimeline
            )
        )
        return isHelpful
            ? "Marked '\(last.headline)' helpful (👍)."
            : "Marked '\(last.headline)' less useful (👎)."
    }

    public func triggerDictation(targetHostName: String?) async -> String {
        if let dictationTrigger {
            return await dictationTrigger(targetHostName)
        }
        return "G2 Dictation handoff queued."
    }
}

// MARK: - AppEnum Definitions

public enum WifiTransitionKind: String, AppEnum {
    case joined
    case left

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Wi-Fi Transition")
    public static let caseDisplayRepresentations: [WifiTransitionKind: DisplayRepresentation] = [
        .joined: "Joined",
        .left: "Left"
    ]
}

public enum CardRatingChoice: String, AppEnum {
    case thumbsUp
    case thumbsDown

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Card Rating")
    public static let caseDisplayRepresentations: [CardRatingChoice: DisplayRepresentation] = [
        .thumbsUp: "Helpful (👍)",
        .thumbsDown: "Less like this (👎)"
    ]
}

// MARK: - 1. ReportAppContextIntent (Spotify / YouTube / Maps Opened Headlessly)

public struct ReportAppContextIntent: AppIntent {
    public static let title: LocalizedStringResource = "Report App Context to ContextOS"
    public static let description = IntentDescription("Silently notifies Even ContextOS when Spotify, YouTube, or another app opens or closes.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "App Name")
    public var appName: String

    @Parameter(title: "Is Foreground Active", default: true)
    public var isForeground: Bool

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let env = SignalEnvelope(
            source: .osPhoneScreen,
            rawConfidence: 0.98,
            payload: PhoneScreenPayload(isScreenActive: isForeground, foregroundApp: appName)
        ).erased()
        await ContextIntentBridge.shared.ingestAndForward(env)
        return .result(dialog: "Reported \(appName) (\(isForeground ? "open" : "closed")).")
    }
}

// MARK: - 2. ReportWifiPlaceIntent (Zero-Entitlement Wi-Fi Place Trigger Bypass!)

public struct ReportWifiPlaceIntent: AppIntent {
    public static let title: LocalizedStringResource = "Report Wi-Fi Place to ContextOS"
    public static let description = IntentDescription("Triggers instant doorway arrivals/departures from Shortcuts Wi-Fi automations without paid Wi-Fi entitlements.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Wi-Fi Network Name")
    public var networkName: String

    @Parameter(title: "Transition", default: .joined)
    public var transition: WifiTransitionKind

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let hash = RadioFingerprintHasher.saltedHash(ssidOrName: networkName)
        let joined = transition == .joined
        let env = SignalEnvelope(
            source: .netAmbientSig,
            rawConfidence: 0.96,
            payload: AmbientSigPayload(wifiConnected: joined, radioHashes: joined ? [hash] : [])
        ).erased()
        await ContextIntentBridge.shared.ingestAndForward(env)
        return .result(dialog: "ContextOS recorded \(transition.rawValue) \(networkName).")
    }
}

// MARK: - 3. ReportFocusModeIntent (Work / Driving / Sleep / Fitness)

public struct ReportFocusModeIntent: AppIntent {
    public static let title: LocalizedStringResource = "Report Focus Mode to ContextOS"
    public static let description = IntentDescription("Syncs iOS Focus Mode changes silently while iPhone stays locked.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Focus Name")
    public var focusName: String

    @Parameter(title: "Enabled", default: true)
    public var enabled: Bool

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let env = SignalEnvelope(
            source: .osFocus,
            rawConfidence: 0.99,
            payload: FocusPayload(isFocused: enabled, focusName: enabled ? focusName : nil)
        ).erased()
        await ContextIntentBridge.shared.ingestAndForward(env)
        return .result(dialog: "Focus '\(focusName)' \(enabled ? "enabled" : "cleared").")
    }
}

// MARK: - 4. ReportWorkoutIntent (Beats HealthKit Locked-Screen Read Block!)

public struct ReportWorkoutIntent: AppIntent {
    public static let title: LocalizedStringResource = "Report Workout State to ContextOS"
    public static let description = IntentDescription("Silently informs Even ContextOS when an Apple Watch workout starts or ends while locked.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Workout Active", default: true)
    public var isActive: Bool

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let payload = MotionActivityPayload(
            stationary: !isActive,
            walking: false,
            running: isActive,
            cycling: false,
            automotive: false
        )
        let env = SignalEnvelope(source: .motionActivity, rawConfidence: 0.97, payload: payload).erased()
        await ContextIntentBridge.shared.ingestAndForward(env)
        return .result(dialog: "Workout state set to \(isActive ? "active" : "ended").")
    }
}

// MARK: - 5. TriggerG2DictationIntent

public struct TriggerG2DictationIntent: AppIntent {
    public static let title: LocalizedStringResource = "Dictate via Even G2 Mic"
    public static let description = IntentDescription("Starts an Even G2 microphone dictation handoff session to your paired Mac or PC.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Target Host Name")
    public var targetHostName: String?

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let msg = await ContextIntentBridge.shared.triggerDictation(targetHostName: targetHostName)
        return .result(dialog: "\(msg)")
    }
}

// MARK: - 6. RateLastCardIntent (👍 / 👎)

public struct RateLastCardIntent: AppIntent {
    public static let title: LocalizedStringResource = "Rate Last Even ContextOS Card"
    public static let description = IntentDescription("Applies explicit thumbs-up or thumbs-down bandit feedback to the most recent ContextOS card.")
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Rating", default: .thumbsUp)
    public var rating: CardRatingChoice

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let msg = await ContextIntentBridge.shared.rateLastCard(isHelpful: rating == .thumbsUp)
        return .result(dialog: "\(msg)")
    }
}

// MARK: - AppShortcutsProvider

public struct ContextOSShortcutsProvider: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: TriggerG2DictationIntent(),
            phrases: ["Dictate with \(.applicationName)", "Start G2 mic in \(.applicationName)"],
            shortTitle: "Dictate via G2 Mic",
            systemImageName: "waveform.circle.fill"
        )
        AppShortcut(
            intent: RateLastCardIntent(),
            phrases: ["Rate last card in \(.applicationName)"],
            shortTitle: "Rate Last Card",
            systemImageName: "hand.thumbsup.fill"
        )
    }
}
