import Foundation
import XCTest
@testable import ContextOS

final class Tier0BehaviorEngineTests: XCTestCase {

    // MARK: - 1. Hysteresis Gate

    func testHysteresisGateAsymmetricDwellAndGapBridge() {
        var gate = HysteresisGate(cfg: HysteresisConfig(
            enterThreshold: 0.70,
            exitThreshold: 0.30,
            enterDwellMs: 5_000,
            exitDwellMs: 3_000,
            gapBridgeMs: 2_000
        ))
        XCTAssertFalse(gate.update(score: 0.80, nowMs: 1_000).active)
        // Brief dip above exitThreshold within gapBridgeMs must preserve pending enter
        XCTAssertFalse(gate.update(score: 0.50, nowMs: 2_500).active)
        let entered = gate.update(score: 0.80, nowMs: 6_200)
        XCTAssertTrue(entered.active)
        XCTAssertTrue(entered.justEntered)

        // Exiting requires exitDwellMs below exitThreshold
        XCTAssertTrue(gate.update(score: 0.10, nowMs: 8_000).active)
        let exited = gate.update(score: 0.10, nowMs: 11_500)
        XCTAssertFalse(exited.active)
        XCTAssertTrue(exited.justExited)
    }

    // MARK: - 2. Dual-Window Token Bucket

    func testDualTokenBucketAccountingAndRefill() {
        var bucket = DualTokenBucket(nowMs: 0)
        XCTAssertTrue(bucket.canAfford(tier: .p2AmbientGlance, nowMs: 0))
        bucket.consume(tier: .p2AmbientGlance, nowMs: 0) // costs 1.5 -> 1.0 remaining in short bucket
        XCTAssertTrue(bucket.canAfford(tier: .p1TimelyAction, nowMs: 0))
        bucket.consume(tier: .p1TimelyAction, nowMs: 0) // costs 1.0 -> 0.0 remaining
        XCTAssertFalse(bucket.canAfford(tier: .p1TimelyAction, nowMs: 1_000))
        // P0 always exempt
        XCTAssertTrue(bucket.canAfford(tier: .p0SafetyUrgent, nowMs: 1_000))
        // After 3 minutes (+1.5 tokens refilled), P2 is affordable again
        XCTAssertTrue(bucket.canAfford(tier: .p2AmbientGlance, nowMs: 180_000))
    }

    // MARK: - 3. Online Place Clusterer & Next Place Predictor

    func testOnlinePlaceClustererAndVonMisesHeadingCollapse() {
        var clusterer = OnlinePlaceClusterer()
        let home = clusterer.upsertPinnedPlace(
            id: "home",
            label: "Home",
            category: .home,
            lat: 37.7749,
            lon: -122.4194,
            radioHashes: ["hash_home_wifi"]
        )
        let work = clusterer.upsertPinnedPlace(
            id: "work",
            label: "Work",
            category: .work,
            lat: 37.7897,
            lon: -122.4014,
            radioHashes: ["hash_work_wifi"]
        )
        let southGym = clusterer.upsertPinnedPlace(
            id: "gym",
            label: "Gym",
            category: .gym,
            lat: 37.7600,
            lon: -122.4194,
            radioHashes: ["hash_gym_wifi"]
        )

        // Radio Jaccard matches Home even with indoor GPS drift
        let matched = clusterer.matchCurrentLocation(lat: 37.7755, lon: -122.4190, horizontalAccuracyM: 45, radioHashes: ["hash_home_wifi"])
        XCTAssertEqual(matched?.id, "home")

        var predictor = NextPlacePredictor()
        let now: Int64 = 1_765_843_200_000
        let bearingToWork = GeoMath.geodesicBearingRad(lat1: home.lat, lon1: home.lon, lat2: work.lat, lon2: work.lon)
        var homeMut: PlaceCluster? = home
        for i in 0..<5 {
            predictor.recordTransition(fromId: home.id, toId: work.id, departMs: now - Int64(i * 86_400_000), initialBearingRad: bearingToWork, fromCluster: &homeMut)
        }

        // Heading straight toward Work boosts Work probability strongly
        let alignedPreds = predictor.predict(
            fromCluster: homeMut!,
            candidates: [homeMut!, work, southGym],
            nowMs: now,
            walkedDistanceM: 120,
            headingRad: bearingToWork
        )
        XCTAssertEqual(alignedPreds.first?.placeId, "work")
        XCTAssertGreaterThan(alignedPreds.first?.probability ?? 0, 0.85)

        // Heading strictly South (opposite Work, toward Gym) collapses Work via von Mises
        let bearingSouth = GeoMath.geodesicBearingRad(lat1: home.lat, lon1: home.lon, lat2: southGym.lat, lon2: southGym.lon)
        let oppositePreds = predictor.predict(
            fromCluster: homeMut!,
            candidates: [homeMut!, work, southGym],
            nowMs: now,
            walkedDistanceM: 150,
            headingRad: bearingSouth
        )
        XCTAssertEqual(oppositePreds.first?.placeId, "gym")
    }

    // MARK: - 4. 24-Dim DiscountedHybridBandit: Differential Regularization, Reversible Undo & Passive Decay

    func testDiscountedHybridBanditDifferentialRegularizationAndUndo() {
        var bandit = DiscountedHybridBandit(family: .music)

        var workContext = Array(repeating: 0.0, count: 24)
        workContext[0] = 1.0 // shared bias (lambda_0 = 9.0)
        workContext[6] = 1.0 // p_work_meeting_or_desk (lambda_ctx = 3.0)

        var walkContext = Array(repeating: 0.0, count: 24)
        walkContext[0] = 1.0 // shared bias only (orthogonal on all context dims!)
        walkContext[4] = 1.0 // p_commute_walk
        walkContext[15] = 1.0 // audio_playing
        walkContext[16] = 1.0 // earbuds_worn

        let initialWork = bandit.score(x: workContext, deterministicSample: true)
        let initialWalk = bandit.score(x: walkContext, deterministicSample: true)

        // Strong negative explicit feedback during Work context
        bandit.observe(
            BanditDecisionRecord(decisionId: "dec_work_1", timestampMs: 1000, x: workContext, reward: -2.0, weight: 1.5),
            wasDismissed: true
        )

        let afterWork = bandit.score(x: workContext, deterministicSample: true)
        let afterWalk = bandit.score(x: walkContext, deterministicSample: true)

        // Exact differential regularization property: (1/9) / (1/9 + 1/3) = 0.25 bleed on orthogonal context!
        let workDrop = initialWork.ucbMean - afterWork.ucbMean
        let walkDrop = initialWalk.ucbMean - afterWalk.ucbMean
        XCTAssertGreaterThan(workDrop, 0.35)
        XCTAssertLessThan(abs(walkDrop), workDrop * 0.28)

        // Reversible Undo restores exact prior ucbMean
        XCTAssertTrue(bandit.undoDecision(decisionId: "dec_work_1"))
        let restoredWork = bandit.score(x: workContext, deterministicSample: true)
        XCTAssertEqual(restoredWork.ucbMean, initialWork.ucbMean, accuracy: 1e-6)

        // Daily passive decay moves learned weights back toward prior
        bandit.observe(BanditDecisionRecord(decisionId: "dec_work_2", timestampMs: 2000, x: workContext, reward: -2.0, weight: 1.5))
        let suppressed = bandit.score(x: workContext, deterministicSample: true).ucbMean
        for _ in 0..<15 { bandit.dailyPassiveDecay(gammaDay: 0.90) }
        let softened = bandit.score(x: workContext, deterministicSample: true).ucbMean
        XCTAssertGreaterThan(softened, suppressed)
    }

    // MARK: - 5. Tier-0 Engine Hard Vetoes, Policy Rules & Atomic Persistence

    func testTier0EngineSafetyVetoesAndPolicyRules() async {
        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent("test_tier0_\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tempURL) }

        let engine = Tier0BehaviorEngine(persistenceURL: tempURL)
        let now = ContextClock.nowMs()

        // Hard Veto: Glasses not worn -> interruptibility = 0 and card suppressed
        _ = await engine.ingestSignal(
            SignalEnvelope(
                source: .glassesStatus,
                observedAtMs: now,
                payload: GlassesStatusPayload(connectType: .connected, isWearing: false, isInCase: true, isCharging: true, batteryLevel: 90)
            ),
            nowMs: now
        )
        let card = ContextCard(
            dedupeKey: "music_test_1",
            family: .music,
            tier: .p2AmbientGlance,
            eyebrow: "NOW PLAYING",
            headline: "Test Track",
            detail: "Artist",
            actions: [CardAction(label: "Skip", command: .mediaNext)],
            triggerConfidence: 0.95,
            domainSignal: 0.9
        )
        let vetoTrace = await engine.evaluateCandidate(card, nowMs: now, deterministicSample: true)
        XCTAssertEqual(vetoTrace.decision, .suppressed)
        XCTAssertTrue(vetoTrace.reasonCode.contains("GLASSES_NOT_WORN"))

        // Wear glasses again + add NEVER policy rule for music -> DROPPED deterministically
        _ = await engine.ingestSignal(
            SignalEnvelope(
                source: .glassesStatus,
                observedAtMs: now + 1000,
                payload: GlassesStatusPayload(connectType: .connected, isWearing: true, isInCase: false, isCharging: false, batteryLevel: 90)
            ),
            nowMs: now + 1000
        )
        await engine.addPolicyRule(PolicyRule(effect: .never, family: CardFamily.music.rawValue, label: "Never Music"))
        let ruleTrace = await engine.evaluateCandidate(card, nowMs: now + 2000, deterministicSample: true)
        XCTAssertEqual(ruleTrace.decision, .dropped)
        XCTAssertTrue(ruleTrace.reasonCode.contains("POLICY_RULE_NEVER"))

        // Verify atomic JSON persistence round-trip
        let reloaded = Tier0BehaviorEngine(persistenceURL: tempURL)
        let reloadedSnap = await reloaded.snapshot()
        XCTAssertEqual(reloadedSnap.rules.count, 1)
        XCTAssertEqual(reloadedSnap.rules.first?.label, "Never Music")
    }

    // MARK: - 6. G2 BLE CRC-16/CCITT-FALSE & Wire Framing

    func testG2CRC16CCITTFALSEAndFraming() {
        // Canonical CRC-16/CCITT-FALSE check vector: ASCII "123456789" -> 0x29B1
        let vector = Data("123456789".utf8)
        XCTAssertEqual(G2WireFramer.crc16CCITTFALSE(vector), 0x29B1)

        // Multi-frame encoding & parse validation
        let payload = Data(repeating: 0x42, count: 300)
        let frames = G2WireFramer.buildFrames(serviceId: G2BLEConstants.sidEvenHubUI, payload: payload, sequence: 7)
        XCTAssertEqual(frames.count, 2)

        let parsed0 = G2WireFramer.parseFrame(frames[0])
        let parsed1 = G2WireFramer.parseFrame(frames[1])
        XCTAssertNotNil(parsed0)
        XCTAssertNotNil(parsed1)
        XCTAssertTrue(parsed0?.crcValid == true)
        XCTAssertTrue(parsed1?.crcValid == true)
        XCTAssertEqual(parsed0?.totalPackets, 2)
        XCTAssertEqual(parsed0?.packetIndex, 1)
        XCTAssertEqual(parsed1?.packetIndex, 2)
        XCTAssertEqual((parsed0?.payload.count ?? 0) + (parsed1?.payload.count ?? 0), 300)

        // Blank text upgrade uses space " ", never "\n"
        let blankPayload = G2WireFramer.buildTextUpgradePayload(text: "")
        XCTAssertEqual(blankPayload.last, UInt8(ascii: " "))
    }

    // MARK: - 7. Continuity Wire Schema, Spotify PKCE & EventKit URL Parser

    func testContinuityJSONWireCompatibilityAndHelpers() throws {
        let msg = ContinuityMessage.micHandoffReq(
            sessionId: "sess_1",
            targetHostId: "mac_1",
            initiator: .ringGesture,
            targetSink: .focusedCursor,
            autoEndpointSilenceMs: 1800
        )
        let data = try JSONEncoder().encode(msg)
        let jsonString = String(data: data, encoding: .utf8) ?? ""
        XCTAssertTrue(jsonString.contains("\"type\":\"MIC_HANDOFF_REQ\""))
        let decoded = try JSONDecoder().decode(ContinuityMessage.self, from: data)
        XCTAssertEqual(decoded, msg)

        // Spotify PKCE uses custom scheme (never http://localhost)
        let spotify = SpotifyPKCEAuthHelper(clientId: "test_client_id")
        let verifier = SpotifyPKCEAuthHelper.generateCodeVerifier()
        let url = spotify.buildAuthorizeURL(codeVerifier: verifier)
        XCTAssertNotNil(url)
        let queryItems = URLComponents(url: url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let redirectParam = queryItems.first(where: { $0.name == "redirect_uri" })?.value
        XCTAssertEqual(redirectParam, "contextos-spotify://callback")
        XCTAssertFalse(url!.absoluteString.contains("localhost"))

        // Conference URL extraction
        let zoom = EventKitCalendarSensor.extractConferenceURL(
            url: nil,
            notes: "Join us at https://us06web.zoom.us/j/1234567890?pwd=abc please",
            location: nil
        )
        XCTAssertEqual(zoom, "https://us06web.zoom.us/j/1234567890?pwd=abc")
    }
}
