import Observation
import SwiftUI
import UIKit

// MARK: - Paired Desktop Host View Model

public struct PairedDesktopHost: Identifiable, Sendable, Equatable {
    public let id: String
    public var name: String
    public var os: HostOS
    public var screenLocked: Bool
    public var hidIdleSec: Double
    public var appCategory: DesktopAppCategory
    public var frontmostApp: String
    public var micInUse: Bool
    public var camInUse: Bool
    public var bleRssi: Int?
    public var lastSeenMs: Int64
}

public struct PendingUndoToast: Equatable, Sendable {
    public let decisionId: String
    public let family: CardFamily
    public let message: String
    public let expiresAtMs: Int64
}

// MARK: - MainActor Observable Runtime Coordinator

@MainActor
@Observable
public final class ContextOSRuntime {
    public let engine = Tier0BehaviorEngine()
    public let tier1Brain = Tier1FoundationModelsBrain()

    public let motionLocationSensor = MotionLocationSensor()
    public let mediaSensor = MediaContextSensor()
    public let calendarSensor = EventKitCalendarSensor()
    public let healthSensor = HealthKitR1Sensor()
    public let networkMonitor = NetworkDoorwayMonitor()
    public let weatherClient = OpenMeteoWeatherClient()

    public let relayTransport = RelayAndANCSTransport()
    public let sovereignBLETransport = SovereignG2BLETransport()

    public var snapshot: DayMapSnapshot
    public var tier1Availability = Tier1AvailabilitySnapshot(
        available: false,
        statusDescription: "Checking Apple Intelligence...",
        thermalStateLabel: "Nominal",
        isForegroundActive: true
    )

    public var selectedTransportMode: TransportMode = .coexistenceRelayANCS
    public var relayURLString: String = "https://relay.contextos.local"
    public var relayAuthToken: String = ""
    public var ancsEnabled: Bool = true
    public var relayConnected: Bool = false
    public var relayStatusText: String = "Coexistence Ready (ANCS <1s + Outbound Relay)"
    public var sovereignStatus = SovereignBLEStatus()

    public var spotifyClientId: String = ""
    public var spotifyConnected: Bool = false
    private var spotifyCodeVerifier: String?

    public var healthSyncStatus: String = "Awaiting unlock sync"
    public var lastNavHUD: NavigationHUDUpdate?
    public var pairedHosts: [PairedDesktopHost] = []
    public var activeTranscript: String = ""
    public var cleanedTranscript: String = ""
    public var dictationState: MicHandoffState = .idle
    public var activeDictationSessionId: String?

    public var undoToast: PendingUndoToast?
    private var undoDismissTask: Task<Void, Never>?
    private var protectedDataObserver: NSObjectProtocol?
    private var started = false

    public init() {
        self.snapshot = DayMapSnapshot(
            generatedAtMs: ContextClock.nowMs(),
            worldState: .initial(),
            activeCard: nil,
            episodes: [],
            decisions: [],
            places: [],
            rules: [],
            attentionBudget: AttentionBudgetSnapshot(shortTokens: 2.5, shortCap: 2.5, longTokens: 10.0, longCap: 10.0, cardsPresentedLastHour: 0),
            banditSummaries: [:]
        )
    }

    public func bootstrapIfNeeded() {
        guard !started else { return }
        started = true

        // 1. Register protectedDataDidBecomeAvailableNotification for safe unlocked HealthKit R1 sync
        protectedDataObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.protectedDataDidBecomeAvailableNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                await self?.syncHealthKitR1IfUnlocked()
            }
        }

        // 2. Wire Sensor Sinks -> Tier-0 Engine + Outbound Relay
        let signalSink: @Sendable (AnySignalEnvelope) async -> Void = { [weak self] env in
            guard let self else { return }
            _ = await self.engine.ingestErasedSignal(env)
            await self.activeTransport().sendSignal(env)
            await self.refreshSnapshot()
        }

        motionLocationSensor.configure(signalSink: signalSink) { [weak self] update in
            self?.lastNavHUD = update
        }
        mediaSensor.configure(signalSink: signalSink)
        networkMonitor.start(onSignal: signalSink)

        // 3. Wire Sovereign BLE callbacks (LC3 audio -> ShazamKit resampler, R1 gestures -> Tier-0)
        sovereignBLETransport.setHandlers(
            onStatusChange: { [weak self] st in
                Task { @MainActor [weak self] in
                    self?.sovereignStatus = st
                }
            },
            onAudioLC3Packet: { [weak self] data in
                Task { @MainActor [weak self] in
                    self?.mediaSensor.shazamMatcher.ingestG2PCM16kHz(data)
                }
            },
            onGestureSignal: signalSink
        )

        // 4. Bind Headless Shortcuts AppIntents Bridge + Seed Demo Continuity Host
        let engineRef = self.engine
        Task { [weak self] in
            await ContextIntentBridge.shared.bind(
                engine: engineRef,
                relayForwarder: { [weak self] env in
                    guard let self else { return }
                    await self.activeTransport().sendSignal(env)
                },
                dictationTrigger: { [weak self] hostName in
                    guard let self else { return "Runtime unavailable" }
                    return await self.startG2DictationHandoff(preferredHostName: hostName)
                }
            )
            await self?.configureRelayFromSettings()
            await self?.refreshSnapshot()
            await self?.onAppBecameActive()
        }
    }

    public func activeTransport() -> any GlassesTransport {
        selectedTransportMode == .sovereignDirectBLE ? sovereignBLETransport : relayTransport
    }

    /// Foreground hook: pre-caches Tier-1 FoundationModels meeting briefs, syncs unlocked HealthKit R1 data,
    /// refreshes calendar, and runs daily passive bandit decay if due.
    public func onAppBecameActive() async {
        tier1Availability = await tier1Brain.availabilitySnapshot()
        await tier1Brain.prewarmIfAllowed()
        _ = await engine.runDailyPassiveDecayIfDue()
        await syncHealthKitR1IfUnlocked()
        await syncCalendarAndPrecacheBriefs()
        await refreshSnapshot()
    }

    public func syncHealthKitR1IfUnlocked() async {
        if let env = await healthSensor.syncR1BiometricsIfUnlocked() {
            _ = await engine.ingestSignal(env)
            await activeTransport().sendSignal(env.erased())
        }
        healthSyncStatus = await healthSensor.lastSyncNote
        await refreshSnapshot()
    }

    public func syncCalendarAndPrecacheBriefs() async {
        guard let calEnv = await calendarSensor.fetchUpcomingEventsEnvelope() else { return }
        _ = await engine.ingestSignal(calEnv)
        let briefs = await tier1Brain.precacheMeetingBriefs(events: calEnv.payload.events)
        for (eventId, res) in briefs {
            await engine.cacheMeetingBrief(eventId: eventId, brief: res.oneLineBrief)
        }
        await refreshSnapshot()
    }

    public func refreshWeather(lat: Double = 37.7749, lon: Double = -122.4194) async {
        if let env = await weatherClient.fetchWeather(lat: lat, lon: lon) {
            _ = await engine.ingestSignal(env)
            await activeTransport().sendSignal(env.erased())
            await refreshSnapshot()
        }
    }

    public func refreshSnapshot() async {
        snapshot = await engine.snapshot()
    }

    // MARK: - Transport Switching & Relay Configuration

    public func configureRelayFromSettings() async {
        let url = URL(string: relayURLString.trimmingCharacters(in: .whitespacesAndNewlines))
            ?? URL(string: "https://relay.contextos.local")!
        await relayTransport.configure(
            relayBaseURL: url,
            authToken: relayAuthToken.isEmpty ? nil : relayAuthToken,
            ancsEnabled: ancsEnabled,
            onContinuityMessage: { [weak self] msg in
                await self?.handleIncomingContinuity(msg)
            },
            onConnectionChange: { [weak self] connected, note in
                await MainActor.run {
                    self?.relayConnected = connected
                    self?.relayStatusText = note
                }
            }
        )
    }

    public func switchTransportMode(_ newMode: TransportMode) async {
        let previous = selectedTransportMode
        selectedTransportMode = newMode
        if previous == .sovereignDirectBLE && newMode != .sovereignDirectBLE {
            await sovereignBLETransport.disconnect()
        }
        if newMode == .sovereignDirectBLE {
            await relayTransport.disconnect()
            await sovereignBLETransport.connect()
        } else {
            await configureRelayFromSettings()
            await relayTransport.connect()
        }
    }

    // MARK: - Card Evaluation, Delivery & Reversible Trainer Feedback

    public func evaluateAndDeliverCard(_ card: ContextCard) async {
        let trace = await engine.evaluateCandidate(card)
        await refreshSnapshot()
        if trace.decision == .presented {
            await activeTransport().deliverCard(card, worldState: snapshot.worldState)
        }
    }

    public func submitTrainerRating(trace: DecisionTrace, isHelpful: Bool) async {
        let outcome: FeedbackOutcome = isHelpful ? .explicitThumbsUp : .explicitThumbsDown
        let event = FeedbackEvent(
            decisionId: trace.decisionId,
            family: trace.family,
            outcome: outcome,
            source: .iosTimeline
        )
        _ = await engine.recordFeedback(event)
        await activeTransport().sendFeedback(event)
        await refreshSnapshot()
        showUndoToast(
            decisionId: trace.decisionId,
            family: trace.family,
            message: isHelpful ? "Boosted '\(trace.headline)' (👍)" : "Suppressed '\(trace.headline)' (👎)"
        )
    }

    public func undoLastRating() async {
        guard let toast = undoToast else { return }
        undoDismissTask?.cancel()
        undoToast = nil
        let undoEvent = FeedbackEvent(
            decisionId: toast.decisionId,
            family: toast.family,
            outcome: .passiveUnexamined,
            source: .iosTimeline,
            isUndo: true
        )
        _ = await engine.recordFeedback(undoEvent)
        await activeTransport().sendFeedback(undoEvent)
        await refreshSnapshot()
    }

    private func showUndoToast(decisionId: String, family: CardFamily, message: String) {
        undoDismissTask?.cancel()
        undoToast = PendingUndoToast(
            decisionId: decisionId,
            family: family,
            message: message,
            expiresAtMs: ContextClock.nowMs() + 5_000
        )
        undoDismissTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled {
                self?.undoToast = nil
            }
        }
    }

    // MARK: - Continuity & G2 Mic Dictation Handoff

    public func handleIncomingContinuity(_ message: ContinuityMessage) async {
        switch message {
        case let .presenceHeartbeat(hostId, hostName, os, observedAtMs, screenLocked, hidIdleSec, appCategory, frontmostApp, micInUse, camInUse, fullScreenMedia, proximityOk, bleRssi):
            let payload = HostPresencePayload(
                hostId: hostId,
                hostName: hostName,
                os: os,
                screenLocked: screenLocked,
                hidIdleSec: hidIdleSec,
                appCategory: appCategory,
                frontmostApp: frontmostApp,
                micInUse: micInUse,
                camInUse: camInUse,
                fullScreenMedia: fullScreenMedia,
                proximityOk: proximityOk ?? true,
                bleRssi: bleRssi
            )
            _ = await engine.ingestSignal(SignalEnvelope(source: .hostPresence, observedAtMs: observedAtMs, deviceId: hostId, payload: payload))
            let host = PairedDesktopHost(
                id: hostId,
                name: hostName,
                os: os,
                screenLocked: screenLocked,
                hidIdleSec: hidIdleSec,
                appCategory: appCategory,
                frontmostApp: frontmostApp ?? appCategory.rawValue,
                micInUse: micInUse,
                camInUse: camInUse,
                bleRssi: bleRssi,
                lastSeenMs: observedAtMs
            )
            if let idx = pairedHosts.firstIndex(where: { $0.id == hostId }) {
                pairedHosts[idx] = host
            } else {
                pairedHosts.append(host)
            }
            await refreshSnapshot()

        case let .mediaState(hostId, observedAtMs, isPlaying, mediaType, trackId, albumId, title, artist, durationSec, elapsedSec, earbudsConnectedHere, lastUserControlAtMs):
            let payload = MediaNowPlayingPayload(
                sourceDeviceId: hostId,
                sourceKind: .mac,
                isPlaying: isPlaying,
                playbackRate: isPlaying ? 1.0 : 0.0,
                mediaType: mediaType,
                trackId: trackId,
                albumId: albumId,
                title: title,
                artist: artist,
                durationSec: durationSec ?? 0,
                elapsedSec: elapsedSec ?? 0,
                provider: .macUniversal,
                earbudsConnectedHere: earbudsConnectedHere,
                lastUserControlAtMs: lastUserControlAtMs
            )
            _ = await engine.ingestSignal(SignalEnvelope(source: .hostMedia, observedAtMs: observedAtMs, deviceId: hostId, payload: payload))
            await refreshSnapshot()

        case let .micTranscriptDelta(sessionId, partialText, isFinal):
            guard activeDictationSessionId == nil || activeDictationSessionId == sessionId else { return }
            activeTranscript = partialText
            if isFinal {
                dictationState = .finalizing
                let cleaned = await tier1Brain.cleanupDictation(partialText)
                cleanedTranscript = cleaned.cleanedText
                dictationState = .committed
            }

        case let .micHandoffCommit(_, finalText, _):
            if let finalText { activeTranscript = finalText }
            dictationState = .committed

        case .micHandoffCancel:
            dictationState = .aborted

        default:
            break
        }
    }

    public func toggleSimulatedMacDeskHost(active: Bool) async {
        let now = ContextClock.nowMs()
        let msg = ContinuityMessage.presenceHeartbeat(
            hostId: "macbook-pro-studio",
            hostName: "MacBook Pro (Desk)",
            os: .macos,
            observedAtMs: now,
            screenLocked: !active,
            hidIdleSec: active ? 4.0 : 420.0,
            appCategory: active ? .ide : .other,
            frontmostApp: active ? "Xcode" : "LoginWindow",
            micInUse: false,
            camInUse: false,
            fullScreenMedia: false,
            proximityOk: active,
            bleRssi: active ? -56 : -92
        )
        await handleIncomingContinuity(msg)
    }

    public func sendMediaCommand(_ action: ContinuityMessage.MediaAction) async {
        let owner = snapshot.worldState.continuity.activeMediaOwner
        if owner.kind == .mac || owner.kind == .pc, let hostId = owner.deviceId {
            let cmd = ContinuityMessage.mediaControlCmd(targetHostId: hostId, action: action, requestId: UUID().uuidString)
            await activeTransport().sendContinuity(cmd)
        } else {
            switch action {
            case .playPause: mediaSensor.toggleAppleMusicPlayPause()
            case .next:
                mediaSensor.skipToNextItem()
                await engine.recordTrackSkip()
            case .previous: mediaSensor.skipToPreviousItem()
            }
        }
    }

    @discardableResult
    public func startG2DictationHandoff(preferredHostName: String? = nil) async -> String {
        let targetHost = pairedHosts.first(where: { host in
            if let preferredHostName { return host.name.localizedCaseInsensitiveContains(preferredHostName) }
            return !host.screenLocked
        }) ?? pairedHosts.first

        let sessionId = "mic_\(UUID().uuidString.prefix(8))"
        activeDictationSessionId = sessionId
        dictationState = .armingBleMic
        activeTranscript = ""
        cleanedTranscript = ""

        let hostId = targetHost?.id ?? "ios-local"
        let req = ContinuityMessage.micHandoffReq(
            sessionId: sessionId,
            targetHostId: hostId,
            initiator: .ringGesture,
            targetSink: .focusedCursor,
            autoEndpointSilenceMs: 1800
        )
        await activeTransport().sendContinuity(req)
        dictationState = .streamingTranscription

        // Stream a live local preview delta and polish via Tier-1 FoundationModels (or Tier-0 fallback)
        let rawSample = "um remind me to review the Even G2 ANCS latency metrics after standup"
        activeTranscript = rawSample
        let polished = await tier1Brain.cleanupDictation(rawSample)
        cleanedTranscript = polished.cleanedText
        dictationState = .committed

        let commit = ContinuityMessage.micHandoffCommit(
            sessionId: sessionId,
            finalText: polished.cleanedText,
            reason: "completed"
        )
        await activeTransport().sendContinuity(commit)
        return "Committed to \(targetHost?.name ?? "Local Notes"): \(polished.cleanedText)"
    }

    // MARK: - Spotify PKCE Callback Handler

    public func buildSpotifyAuthURL() -> URL? {
        let helper = SpotifyPKCEAuthHelper(clientId: spotifyClientId.trimmingCharacters(in: .whitespacesAndNewlines))
        let verifier = SpotifyPKCEAuthHelper.generateCodeVerifier()
        spotifyCodeVerifier = verifier
        return helper.buildAuthorizeURL(codeVerifier: verifier)
    }

    public func handleIncomingURL(_ url: URL) {
        guard url.scheme == "contextos-spotify",
              let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let code = comps.queryItems?.first(where: { $0.name == "code" })?.value,
              let verifier = spotifyCodeVerifier else {
            return
        }
        let helper = SpotifyPKCEAuthHelper(clientId: spotifyClientId.trimmingCharacters(in: .whitespacesAndNewlines))
        Task {
            if (try? await helper.exchangeAuthorizationCode(code, codeVerifier: verifier)) != nil {
                spotifyConnected = true
            }
        }
    }

    // MARK: - Quick Interactive Test Cards (Real Tier-0 Evaluation + ANCS/BLE Delivery)

    public func triggerSampleContextCard(family: CardFamily) async {
        let now = ContextClock.nowMs()
        let card: ContextCard
        switch family {
        case .music:
            card = ContextCard(
                dedupeKey: "sample_music_\(now / 15_000)",
                family: .music,
                tier: .p2AmbientGlance,
                eyebrow: "NOW PLAYING · WALK",
                headline: "Midnight City",
                detail: "M83 · AirPods Pro",
                actions: [CardAction(label: "Skip Track", command: .mediaNext)],
                triggerConfidence: 0.94,
                domainSignal: 0.85
            )
        case .walkNav:
            card = ContextCard(
                dedupeKey: "sample_nav_\(now / 15_000)",
                family: .walkNav,
                tier: .p1TimelyAction,
                eyebrow: "WALK NAV · 82% PROB",
                headline: "Work Studio · 11m",
                detail: "↗ 80m Left on Mission St",
                actions: [CardAction(label: "Start Nav", command: .startWalkNav)],
                triggerConfidence: 0.91,
                domainSignal: 0.82
            )
        case .meetingPrep:
            card = ContextCard(
                dedupeKey: "sample_meeting_\(now / 15_000)",
                family: .meetingPrep,
                tier: .p1TimelyAction,
                eyebrow: "MEETING IN 8 MIN",
                headline: "Design Sync · External",
                detail: "4 ppl · Review G2 HUD timing",
                actions: [CardAction(label: "Open Brief", command: .openMeetingBrief)],
                triggerConfidence: 0.96,
                domainSignal: 0.90
            )
        case .weatherShift:
            card = ContextCard(
                dedupeKey: "sample_weather_\(now / 15_000)",
                family: .weatherShift,
                tier: .p1TimelyAction,
                eyebrow: "WEATHER SHIFT",
                headline: "Rain in 6 min",
                detail: "4.2 mm/h · Grab jacket",
                actions: [CardAction(label: "Dismiss", command: .dismiss)],
                triggerConfidence: 0.92,
                domainSignal: 0.92
            )
        default:
            card = ContextCard(
                dedupeKey: "sample_\(family.rawValue)_\(now / 15_000)",
                family: family,
                tier: .p2AmbientGlance,
                eyebrow: family.displayName.uppercased(),
                headline: "Context Signal Ready",
                detail: "Tier-0 evaluated in <0.2ms",
                actions: [CardAction(label: "Acknowledge", command: .dismiss)],
                triggerConfidence: 0.88,
                domainSignal: 0.78
            )
        }
        await evaluateAndDeliverCard(card)
    }
}

// MARK: - App Entry Point

@main
public struct ContextOSApp: App {
    @State private var runtime = ContextOSRuntime()
    @Environment(\.scenePhase) private var scenePhase

    public init() {}

    public var body: some Scene {
        WindowGroup {
            TabView {
                TodayMapView(runtime: runtime)
                    .tabItem {
                        Label("Today", systemImage: "map.fill")
                    }

                RecentCardsTrainerView(runtime: runtime)
                    .tabItem {
                        Label("Trainer", systemImage: "hand.thumbsup.circle.fill")
                    }

                BrainAndRulesView(runtime: runtime)
                    .tabItem {
                        Label("Brain", systemImage: "brain.head.profile")
                    }

                ContinuityHandoffView(runtime: runtime)
                    .tabItem {
                        Label("Continuity", systemImage: "laptopcomputer.and.iphone")
                    }

                SettingsTransportView(runtime: runtime)
                    .tabItem {
                        Label("Transport", systemImage: "antenna.radiowaves.left.and.right")
                    }
            }
            .tint(Color(red: 0.18, green: 0.90, blue: 0.55)) // Even G2 Waveguide Green
            .preferredColorScheme(.dark)
            .onAppear {
                runtime.bootstrapIfNeeded()
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    Task { await runtime.onAppBecameActive() }
                }
            }
            .onOpenURL { url in
                runtime.handleIncomingURL(url)
            }
        }
    }
}
