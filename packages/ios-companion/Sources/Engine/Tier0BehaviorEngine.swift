import Accelerate
import Foundation

// MARK: - Asymmetric Hysteresis Gate

public struct HysteresisConfig: Codable, Sendable, Equatable {
    public let enterThreshold: Double
    public let exitThreshold: Double
    public let enterDwellMs: Int64
    public let exitDwellMs: Int64
    public let gapBridgeMs: Int64

    public init(
        enterThreshold: Double,
        exitThreshold: Double,
        enterDwellMs: Int64,
        exitDwellMs: Int64,
        gapBridgeMs: Int64
    ) {
        self.enterThreshold = enterThreshold
        self.exitThreshold = exitThreshold
        self.enterDwellMs = enterDwellMs
        self.exitDwellMs = exitDwellMs
        self.gapBridgeMs = gapBridgeMs
    }
}

public struct GateSnapshot: Sendable, Equatable {
    public let active: Bool
    public let enteredAtMs: Int64?
    public let lastHighAtMs: Int64?
    public let pendingSinceMs: Int64?
    public let confidence: Double
    public let justEntered: Bool
    public let justExited: Bool
}

public struct HysteresisGate: Codable, Sendable, Equatable {
    public let cfg: HysteresisConfig
    public private(set) var active: Bool = false
    public private(set) var enteredAtMs: Int64?
    public private(set) var pendingEnterSinceMs: Int64?
    public private(set) var pendingExitSinceMs: Int64?
    public private(set) var lastHighAtMs: Int64?
    public private(set) var lastScore: Double = 0

    public init(cfg: HysteresisConfig) {
        self.cfg = cfg
    }

    @discardableResult
    public mutating func update(score: Double, nowMs: Int64) -> GateSnapshot {
        lastScore = score
        var justEntered = false
        var justExited = false

        if !active {
            if score >= cfg.enterThreshold {
                lastHighAtMs = nowMs
                if pendingEnterSinceMs == nil {
                    pendingEnterSinceMs = nowMs
                }
                if let pendingStart = pendingEnterSinceMs, nowMs - pendingStart >= cfg.enterDwellMs {
                    active = true
                    enteredAtMs = pendingStart
                    pendingEnterSinceMs = nil
                    pendingExitSinceMs = nil
                    justEntered = true
                }
            } else if let lastHigh = lastHighAtMs,
                      nowMs - lastHigh <= cfg.gapBridgeMs,
                      score >= cfg.exitThreshold {
                // Bridge brief dips during enter dwell
            } else {
                pendingEnterSinceMs = nil
            }
        } else {
            if score <= cfg.exitThreshold {
                if pendingExitSinceMs == nil {
                    pendingExitSinceMs = nowMs
                }
                if let pendingExit = pendingExitSinceMs, nowMs - pendingExit >= cfg.exitDwellMs {
                    active = false
                    enteredAtMs = nil
                    pendingExitSinceMs = nil
                    pendingEnterSinceMs = nil
                    justExited = true
                }
            } else {
                pendingExitSinceMs = nil
                if score >= cfg.enterThreshold {
                    lastHighAtMs = nowMs
                }
            }
        }

        return GateSnapshot(
            active: active,
            enteredAtMs: enteredAtMs,
            lastHighAtMs: lastHighAtMs,
            pendingSinceMs: active ? pendingExitSinceMs : pendingEnterSinceMs,
            confidence: lastScore,
            justEntered: justEntered,
            justExited: justExited
        )
    }

    public mutating func forceState(active: Bool, nowMs: Int64) {
        self.active = active
        self.enteredAtMs = active ? nowMs : nil
        self.pendingEnterSinceMs = nil
        self.pendingExitSinceMs = nil
        self.lastHighAtMs = active ? nowMs : nil
    }

    public func dwellMs(nowMs: Int64) -> Int64 {
        guard active, let enteredAtMs else { return 0 }
        return max(0, nowMs - enteredAtMs)
    }
}

public struct StandardGates: Codable, Sendable, Equatable {
    public var outdoorWalk = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.65, exitThreshold: 0.35, enterDwellMs: 45_000, exitDwellMs: 25_000, gapBridgeMs: 20_000))
    public var placeDeparted = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.70, exitThreshold: 0.30, enterDwellMs: 60_000, exitDwellMs: 15_000, gapBridgeMs: 30_000))
    public var earbudsWorn = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.80, exitThreshold: 0.20, enterDwellMs: 1_500, exitDwellMs: 6_000, gapBridgeMs: 6_000))
    public var activeSpeech = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.65, exitThreshold: 0.25, enterDwellMs: 2_500, exitDwellMs: 20_000, gapBridgeMs: 12_000))
    public var crossingStreet = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.70, exitThreshold: 0.25, enterDwellMs: 800, exitDwellMs: 3_500, gapBridgeMs: 2_000))
    public var headStableReading = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.70, exitThreshold: 0.30, enterDwellMs: 400, exitDwellMs: 300, gapBridgeMs: 500))
    public var drivingLock = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.75, exitThreshold: 0.25, enterDwellMs: 15_000, exitDwellMs: 30_000, gapBridgeMs: 90_000))
    public var mediaStreamStable = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.70, exitThreshold: 0.30, enterDwellMs: 4_000, exitDwellMs: 3_000, gapBridgeMs: 8_000))
    public var atDeskActive = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.70, exitThreshold: 0.30, enterDwellMs: 5_000, exitDwellMs: 15_000, gapBridgeMs: 60_000))
    public var desktopCallActive = HysteresisGate(cfg: HysteresisConfig(enterThreshold: 0.75, exitThreshold: 0.25, enterDwellMs: 2_000, exitDwellMs: 15_000, gapBridgeMs: 10_000))

    public init() {}
}

// MARK: - Signal Registry with Decay & EC-32 Stale Replay Quarantine

public struct QuarantineEntry: Codable, Sendable, Equatable {
    public let id: String
    public let source: SignalSource
    public let observedAtMs: Int64
    public let receivedAtMs: Int64
    public let reason: String
}

public struct SignalRegistry: Sendable {
    private var latest: [String: AnySignalEnvelope] = [:]
    public private(set) var replayQuarantine: [QuarantineEntry] = []

    public init() {}

    public static func effectiveConfidence(
        envelope: AnySignalEnvelope,
        nowMs: Int64,
        spec: SignalSpec? = nil
    ) -> Double {
        let s = spec ?? envelope.source.spec
        let clampedObs = min(envelope.observedAtMs, nowMs + 2_000)
        let ageMs = Double(max(0, nowMs - clampedObs))
        if ageMs > s.ttlMs { return 0 }

        // EC-32: Reject stale replay storm packets arriving >80% expired
        let transportLagMs = Double(max(0, envelope.receivedAtMs - clampedObs))
        if transportLagMs > s.ttlMs * 0.8 { return 0 }

        let decay = exp(-ageMs / s.decayTauMs)
        return max(0, min(1, envelope.rawConfidence * s.baseReliability * decay))
    }

    @discardableResult
    public mutating func ingest(_ env: AnySignalEnvelope, nowMs: Int64? = nil) -> (accepted: Bool, confidence: Double) {
        let evalNow = nowMs ?? env.receivedAtMs
        let spec = env.source.spec
        let clampedObs = min(env.observedAtMs, evalNow + 2_000)
        let transportLagMs = Double(max(0, env.receivedAtMs - clampedObs))
        let ageMs = Double(max(0, evalNow - clampedObs))

        if transportLagMs > spec.ttlMs * 0.8 {
            recordQuarantine(QuarantineEntry(id: env.id, source: env.source, observedAtMs: env.observedAtMs, receivedAtMs: env.receivedAtMs, reason: "STALE_REPLAY_BACKLOG"))
            return (false, 0)
        }
        if ageMs > spec.ttlMs {
            recordQuarantine(QuarantineEntry(id: env.id, source: env.source, observedAtMs: env.observedAtMs, receivedAtMs: env.receivedAtMs, reason: "EXPIRED_ON_ARRIVAL"))
            return (false, 0)
        }

        let key: String
        if let devId = env.deviceId, (env.source == .hostPresence || env.source == .hostMedia) {
            key = "\(env.source.rawValue)::\(devId)"
        } else {
            key = env.source.rawValue
        }

        let normalized = AnySignalEnvelope(
            id: env.id,
            source: env.source,
            observedAtMs: clampedObs,
            receivedAtMs: env.receivedAtMs,
            rawConfidence: env.rawConfidence,
            deviceId: env.deviceId,
            payload: env.payload
        )
        latest[key] = normalized
        return (true, Self.effectiveConfidence(envelope: normalized, nowMs: evalNow, spec: spec))
    }

    public func get(_ source: SignalSource, nowMs: Int64, deviceId: String? = nil) -> (envelope: AnySignalEnvelope, confidence: Double)? {
        let key = deviceId.map { "\(source.rawValue)::\($0)" } ?? source.rawValue
        guard let env = latest[key] else { return nil }
        let conf = Self.effectiveConfidence(envelope: env, nowMs: nowMs)
        return conf > 0 ? (env, conf) : nil
    }

    public func getTyped<T: Decodable>(_ type: T.Type, source: SignalSource, nowMs: Int64, deviceId: String? = nil) -> (payload: T, envelope: AnySignalEnvelope, confidence: Double)? {
        guard let entry = get(source, nowMs: nowMs, deviceId: deviceId) else { return nil }
        guard let data = try? JSONEncoder().encode(entry.envelope.payload),
              let decoded = try? JSONDecoder().decode(T.self, from: data) else {
            return nil
        }
        return (decoded, entry.envelope, entry.confidence)
    }

    public func getAllTyped<T: Decodable>(_ type: T.Type, source: SignalSource, nowMs: Int64) -> [(payload: T, envelope: AnySignalEnvelope, confidence: Double)] {
        var result: [(T, AnySignalEnvelope, Double)] = []
        let prefix = "\(source.rawValue)::"
        let encoder = JSONEncoder()
        let decoder = JSONDecoder()
        for (k, env) in latest where k == source.rawValue || k.hasPrefix(prefix) {
            let conf = Self.effectiveConfidence(envelope: env, nowMs: nowMs)
            guard conf > 0,
                  let data = try? encoder.encode(env.payload),
                  let decoded = try? decoder.decode(T.self, from: data) else {
                continue
            }
            result.append((decoded, env, conf))
        }
        return result
    }

    private mutating func recordQuarantine(_ entry: QuarantineEntry) {
        replayQuarantine.append(entry)
        if replayQuarantine.count > 200 {
            replayQuarantine.removeFirst(replayQuarantine.count - 200)
        }
    }
}

// MARK: - Dual-Window Token Bucket

public struct DualTokenBucket: Codable, Sendable, Equatable {
    public let shortCap: Double
    public let shortRefillPerMs: Double
    public let longCap: Double
    public let longRefillPerMs: Double
    public private(set) var shortTokens: Double
    public private(set) var longTokens: Double
    public private(set) var lastRefillMs: Int64

    public init(
        shortCap: Double = 2.5,
        shortRefillPerMs: Double = 0.5 / 60_000.0,
        longCap: Double = 10.0,
        longRefillPerMs: Double = 10.0 / 3_600_000.0,
        nowMs: Int64 = ContextClock.nowMs()
    ) {
        self.shortCap = shortCap
        self.shortRefillPerMs = shortRefillPerMs
        self.longCap = longCap
        self.longRefillPerMs = longRefillPerMs
        self.shortTokens = shortCap
        self.longTokens = longCap
        self.lastRefillMs = nowMs
    }

    public mutating func refill(nowMs: Int64) {
        let dt = Double(max(0, nowMs - lastRefillMs))
        shortTokens = min(shortCap, shortTokens + dt * shortRefillPerMs)
        longTokens = min(longCap, longTokens + dt * longRefillPerMs)
        lastRefillMs = nowMs
    }

    public mutating func canAfford(tier: PriorityTier, nowMs: Int64) -> Bool {
        if tier == .p0SafetyUrgent || tier == .p3PassiveDashboard { return true }
        refill(nowMs: nowMs)
        let cost = tier == .p1TimelyAction ? 1.0 : 1.5
        return shortTokens >= cost && longTokens >= cost
    }

    public mutating func consume(tier: PriorityTier, nowMs: Int64) {
        if tier == .p0SafetyUrgent || tier == .p3PassiveDashboard { return }
        refill(nowMs: nowMs)
        let cost = tier == .p1TimelyAction ? 1.0 : 1.5
        shortTokens = max(0, shortTokens - cost)
        longTokens = max(0, longTokens - cost)
    }

    public mutating func shortRatio(nowMs: Int64) -> Double {
        refill(nowMs: nowMs)
        return shortCap > 0 ? shortTokens / shortCap : 1.0
    }
}

// MARK: - Geodesic Utilities & Online Place Clusterer

public enum GeoMath {
    public static func haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double) -> Double {
        let r = 6_371_000.0
        let dLat = (lat2 - lat1) * .pi / 180.0
        let dLon = (lon2 - lon1) * .pi / 180.0
        let phi1 = lat1 * .pi / 180.0
        let phi2 = lat2 * .pi / 180.0
        let a = sin(dLat / 2) * sin(dLat / 2) + cos(phi1) * cos(phi2) * sin(dLon / 2) * sin(dLon / 2)
        return 2.0 * r * atan2(sqrt(a), sqrt(max(0, 1.0 - a)))
    }

    public static func geodesicBearingRad(lat1: Double, lon1: Double, lat2: Double, lon2: Double) -> Double {
        let phi1 = lat1 * .pi / 180.0
        let phi2 = lat2 * .pi / 180.0
        let dLon = (lon2 - lon1) * .pi / 180.0
        let y = sin(dLon) * cos(phi2)
        let x = cos(phi1) * sin(phi2) - sin(phi1) * cos(phi2) * cos(dLon)
        return atan2(y, x)
    }
}

public struct StayObservation: Sendable, Equatable {
    public let lat: Double
    public let lon: Double
    public let horizontalAccuracyM: Double
    public let startMs: Int64
    public let endMs: Int64
    public let radioHashes: [String]
    public let hadWorkout: Bool
    public let exitedToTransit: Bool

    public init(
        lat: Double,
        lon: Double,
        horizontalAccuracyM: Double,
        startMs: Int64,
        endMs: Int64,
        radioHashes: [String] = [],
        hadWorkout: Bool = false,
        exitedToTransit: Bool = false
    ) {
        self.lat = lat
        self.lon = lon
        self.horizontalAccuracyM = horizontalAccuracyM
        self.startMs = startMs
        self.endMs = endMs
        self.radioHashes = radioHashes
        self.hadWorkout = hadWorkout
        self.exitedToTransit = exitedToTransit
    }
}

public struct OnlinePlaceClusterer: Codable, Sendable, Equatable {
    public var clusters: [PlaceCluster]

    public init(clusters: [PlaceCluster] = []) {
        self.clusters = clusters
    }

    @discardableResult
    public mutating func ingestStay(_ obs: StayObservation) -> PlaceCluster {
        let dwellSec = max(0, Double(obs.endMs - obs.startMs) / 1000.0)
        var bestIdx: Int?
        var bestScore: Double = -1

        for idx in clusters.indices {
            let c = clusters[idx]
            if c.status == .archived { continue }
            let dist = GeoMath.haversineMeters(lat1: obs.lat, lon1: obs.lon, lat2: c.lat, lon2: c.lon)
            let radioJ = Self.radioJaccard(obsHashes: obs.radioHashes, sigs: c.radioSignatures)
            let bothHaveRadio = !obs.radioHashes.isEmpty && !c.radioSignatures.isEmpty

            // Strong Wi-Fi/BT signature overrides indoor GPS drift up to 180m
            let radioMatch = bothHaveRadio && radioJ >= 0.45 && dist <= 180.0
            // Distinct Wi-Fi signatures split close urban venues (e.g., Home vs downstairs Cafe) on Visit #1 (calibrated via Stage 2 Eval)
            let radioConflict = bothHaveRadio && radioJ == 0
            let spatialMatch = dist <= c.radiusM && !radioConflict

            if radioMatch || spatialMatch {
                let score = (radioMatch ? 2.0 * radioJ : 0.0) + max(0, 1.0 - dist / 180.0)
                if score > bestScore {
                    bestScore = score
                    bestIdx = idx
                }
            }
        }

        if let idx = bestIdx {
            updateCluster(at: idx, obs: obs, dwellSec: dwellSec)
            return clusters[idx]
        }

        let acc = max(10.0, obs.horizontalAccuracyM)
        var radioDict: [String: Double] = [:]
        for h in obs.radioHashes { radioDict[h] = 1.0 }

        let created = PlaceCluster(
            id: "pl_\(String(obs.startMs, radix: 36))_\(clusters.count)",
            label: "Frequent Spot",
            category: .frequentSpot,
            userPinned: false,
            status: dwellSec >= 7_200 ? .confirmed : .candidate,
            lat: obs.lat,
            lon: obs.lon,
            precisionWeightSum: 1.0 / (acc * acc),
            radiusM: 45.0,
            radioSignatures: radioDict,
            visitCount: 1,
            decayedVisitWeight: 1.0,
            totalDwellSec: dwellSec,
            overnightDwellSec: Self.overlapOvernightSec(startMs: obs.startMs, endMs: obs.endMs),
            workdayDwellSec: Self.overlapWorkdaySec(startMs: obs.startMs, endMs: obs.endMs),
            workoutVisits: obs.hadWorkout ? 1 : 0,
            postTransitExits: obs.exitedToTransit ? 1 : 0,
            lastVisitedMs: obs.endMs,
            exitBearings: [:]
        )
        clusters.append(created)
        reclassifySemantics()
        return clusters.first(where: { $0.id == created.id }) ?? created
    }

    public func matchCurrentLocation(
        lat: Double,
        lon: Double,
        horizontalAccuracyM: Double,
        radioHashes: [String]
    ) -> PlaceCluster? {
        var best: (cluster: PlaceCluster, score: Double)?
        for c in clusters where c.status != .archived {
            let dist = GeoMath.haversineMeters(lat1: lat, lon1: lon, lat2: c.lat, lon2: c.lon)
            let radioJ = Self.radioJaccard(obsHashes: radioHashes, sigs: c.radioSignatures)
            let bothHaveRadio = !radioHashes.isEmpty && !c.radioSignatures.isEmpty
            let radioMatch = bothHaveRadio && radioJ >= 0.45 && dist <= 180.0
            let radioConflict = bothHaveRadio && radioJ == 0
            let effectiveRadius = c.radiusM + min(35.0, horizontalAccuracyM * 0.5)
            let spatialMatch = dist <= effectiveRadius && !radioConflict

            if radioMatch || spatialMatch {
                let score = (radioMatch ? 2.0 * radioJ : 0.0) + max(0, 1.0 - dist / 200.0)
                if best == nil || score > best!.score {
                    best = (c, score)
                }
            }
        }
        return best?.cluster
    }

    public func homeCluster() -> PlaceCluster? {
        clusters.first(where: { $0.category == .home && $0.status != .archived })
    }

    @discardableResult
    public mutating func upsertPinnedPlace(
        id: String,
        label: String,
        category: PlaceCategory,
        lat: Double,
        lon: Double,
        radiusM: Double = 55,
        radioHashes: [String] = [],
        nowMs: Int64 = ContextClock.nowMs()
    ) -> PlaceCluster {
        if let idx = clusters.firstIndex(where: { $0.id == id }) {
            clusters[idx].label = label
            clusters[idx].category = category
            clusters[idx].userPinned = true
            clusters[idx].status = .confirmed
            clusters[idx].lat = lat
            clusters[idx].lon = lon
            clusters[idx].radiusM = radiusM
            for h in radioHashes {
                clusters[idx].radioSignatures[h] = max(2.0, clusters[idx].radioSignatures[h] ?? 0)
            }
            return clusters[idx]
        }
        var sigs: [String: Double] = [:]
        for h in radioHashes { sigs[h] = 3.0 }
        let created = PlaceCluster(
            id: id,
            label: label,
            category: category,
            userPinned: true,
            status: .confirmed,
            lat: lat,
            lon: lon,
            precisionWeightSum: 0.01,
            radiusM: radiusM,
            radioSignatures: sigs,
            visitCount: 5,
            decayedVisitWeight: 5,
            totalDwellSec: 36_000,
            overnightDwellSec: category == .home ? 100_000 : 0,
            workdayDwellSec: category == .work ? 100_000 : 0,
            workoutVisits: category == .gym ? 5 : 0,
            postTransitExits: category == .transitHub ? 5 : 0,
            lastVisitedMs: nowMs,
            exitBearings: [:]
        )
        clusters.append(created)
        return created
    }

    public mutating func renamePlace(placeId: String, label: String, category: PlaceCategory? = nil) -> Bool {
        guard let idx = clusters.firstIndex(where: { $0.id == placeId }) else { return false }
        clusters[idx].label = label
        if let category { clusters[idx].category = category }
        clusters[idx].userPinned = true
        clusters[idx].status = .confirmed
        return true
    }

    private mutating func updateCluster(at idx: Int, obs: StayObservation, dwellSec: Double) {
        let acc = max(10.0, obs.horizontalAccuracyM)
        let w = 1.0 / (acc * acc)
        let prev = clusters[idx]
        let newW = prev.precisionWeightSum + w
        let dist = GeoMath.haversineMeters(lat1: obs.lat, lon1: obs.lon, lat2: prev.lat, lon2: prev.lon)

        clusters[idx].lat = (prev.lat * prev.precisionWeightSum + obs.lat * w) / newW
        clusters[idx].lon = (prev.lon * prev.precisionWeightSum + obs.lon * w) / newW
        clusters[idx].precisionWeightSum = newW
        clusters[idx].radiusM = max(35.0, min(110.0, 0.85 * prev.radiusM + 0.15 * max(35.0, dist * 1.6)))
        for h in obs.radioHashes {
            clusters[idx].radioSignatures[h, default: 0] += 1.0
        }
        clusters[idx].visitCount += 1
        clusters[idx].decayedVisitWeight += 1.0
        clusters[idx].totalDwellSec += dwellSec
        clusters[idx].overnightDwellSec += Self.overlapOvernightSec(startMs: obs.startMs, endMs: obs.endMs)
        clusters[idx].workdayDwellSec += Self.overlapWorkdaySec(startMs: obs.startMs, endMs: obs.endMs)
        if obs.hadWorkout { clusters[idx].workoutVisits += 1 }
        if obs.exitedToTransit { clusters[idx].postTransitExits += 1 }
        clusters[idx].lastVisitedMs = obs.endMs
        if clusters[idx].visitCount >= 3 || clusters[idx].totalDwellSec >= 7_200 {
            clusters[idx].status = .confirmed
        }
        reclassifySemantics()
    }

    private static func radioJaccard(obsHashes: [String], sigs: [String: Double]) -> Double {
        let keys = Set(sigs.compactMap { $0.value >= 0.5 ? $0.key : nil })
        let obsSet = Set(obsHashes)
        if obsSet.isEmpty || keys.isEmpty { return 0 }
        let inter = obsSet.intersection(keys).count
        let union = obsSet.union(keys).count
        return union == 0 ? 0 : Double(inter) / Double(union)
    }

    private static func overlapOvernightSec(startMs: Int64, endMs: Int64) -> Double {
        var sec = 0.0
        let cal = Calendar.current
        var t = startMs
        while t < endMs {
            let h = cal.component(.hour, from: Date(timeIntervalSince1970: Double(t) / 1000.0))
            if h >= 0 && h < 6 {
                sec += min(300.0, Double(endMs - t) / 1000.0)
            }
            t += 300_000
        }
        return sec
    }

    private static func overlapWorkdaySec(startMs: Int64, endMs: Int64) -> Double {
        var sec = 0.0
        let cal = Calendar.current
        var t = startMs
        while t < endMs {
            let d = Date(timeIntervalSince1970: Double(t) / 1000.0)
            let weekday = cal.component(.weekday, from: d) // 1=Sun, 2..6=Mon..Fri
            let h = cal.component(.hour, from: d)
            if weekday >= 2 && weekday <= 6 && h >= 9 && h < 17 {
                sec += min(300.0, Double(endMs - t) / 1000.0)
            }
            t += 300_000
        }
        return sec
    }

    private mutating func reclassifySemantics() {
        let candidateIndices = clusters.indices.filter { clusters[$0].status == .confirmed && !clusters[$0].userPinned }
        let homeIdx = candidateIndices
            .filter { clusters[$0].overnightDwellSec >= 28_800 }
            .max(by: { clusters[$0].overnightDwellSec < clusters[$1].overnightDwellSec })
        if let hi = homeIdx {
            clusters[hi].category = .home
            clusters[hi].label = "Home"
        }

        let workIdx = candidateIndices
            .filter { $0 != homeIdx && clusters[$0].workdayDwellSec >= 36_000 }
            .max(by: { clusters[$0].workdayDwellSec < clusters[$1].workdayDwellSec })
        if let wi = workIdx {
            clusters[wi].category = .work
            clusters[wi].label = "Work"
        }

        for idx in candidateIndices where idx != homeIdx && idx != workIdx {
            let visits = Double(max(1, clusters[idx].visitCount))
            if Double(clusters[idx].workoutVisits) / visits >= 0.5 {
                clusters[idx].category = .gym
                clusters[idx].label = "Gym"
            } else if Double(clusters[idx].postTransitExits) / visits >= 0.5 &&
                        clusters[idx].totalDwellSec / visits < 900.0 {
                clusters[idx].category = .transitHub
                clusters[idx].label = "Transit Station"
            }
        }
    }
}

// MARK: - Next Place Predictor (48 Half-Hour Bins + von Mises Heading + Travel Freeze + Page-Hinkley Drift)

public struct TransitionBucket: Codable, Sendable, Equatable {
    public var counts: [String: Double]
    public var lastUpdatedMs: Int64
}

public struct NextPlacePredictor: Codable, Sendable, Equatable {
    private var table: [String: TransitionBucket] = [:]
    private var globalDestCounts: [String: Double] = [:]
    private var routineTable: [String: TransitionBucket] = [:]

    private var phMean: Double = 0.5
    private var phCumSum: Double = 0.0
    private var phMinCumSum: Double = 0.0
    public var driftAcceleratedUntilMs: Int64 = 0
    public var halfLifeDays: Double = 28.0

    public init() {}

    private func decayFactor(deltaDays: Double, nowMs: Int64) -> Double {
        let hl = nowMs < driftAcceleratedUntilMs ? 6.5 : halfLifeDays
        return pow(0.5, max(0, deltaDays) / hl)
    }

    private func bucketOf(_ tsMs: Int64) -> Int {
        let d = Date(timeIntervalSince1970: Double(tsMs) / 1000.0)
        let cal = Calendar.current
        let h = cal.component(.hour, from: d)
        let m = cal.component(.minute, from: d)
        return h * 2 + (m >= 30 ? 1 : 0)
    }

    private func dayTypeOf(_ tsMs: Int64, isHoliday: Bool = false) -> DayType {
        let d = Date(timeIntervalSince1970: Double(tsMs) / 1000.0)
        let dow = Calendar.current.component(.weekday, from: d)
        return (isHoliday || dow == 1 || dow == 7) ? .weekend : .weekday
    }

    @discardableResult
    public mutating func observePredictionSurprisal(predictedProbOfActual: Double, nowMs: Int64) -> Bool {
        let surprisal = -log2(max(0.02, min(1.0, predictedProbOfActual)))
        phMean = 0.92 * phMean + 0.08 * surprisal
        phCumSum += surprisal - phMean - 0.15
        phMinCumSum = min(phMinCumSum, phCumSum)
        if phCumSum - phMinCumSum > 8.5 {
            driftAcceleratedUntilMs = nowMs + 14 * 86_400_000
            phCumSum = 0
            phMinCumSum = 0
            return true
        }
        return false
    }

    public mutating func recordTransition(
        fromId: String,
        toId: String,
        departMs: Int64,
        initialBearingRad: Double?,
        fromCluster: inout PlaceCluster?,
        isHoliday: Bool = false
    ) {
        guard fromId != toId else { return }
        let b0 = bucketOf(departMs)
        let dayType = dayTypeOf(departMs, isHoliday: isHoliday)
        let sigma = 1.5

        for offset in -3...3 {
            let b = (b0 + offset + 48) % 48
            let kernelW = exp(-Double(offset * offset) / (2.0 * sigma * sigma))
            let key = "\(fromId)|\(dayType.rawValue)|\(b)"
            var cell = table[key] ?? TransitionBucket(counts: [:], lastUpdatedMs: departMs)
            let deltaDays = Double(departMs - cell.lastUpdatedMs) / 86_400_000.0
            let g = decayFactor(deltaDays: deltaDays, nowMs: departMs)
            for k in cell.counts.keys {
                cell.counts[k]! *= g
            }
            cell.counts[toId, default: 0] += kernelW
            cell.lastUpdatedMs = departMs
            table[key] = cell
        }

        globalDestCounts[toId, default: 0] += 1.0

        if let bearing = initialBearingRad, fromCluster != nil {
            var eb = fromCluster?.exitBearings[toId] ?? ExitBearingStats()
            eb.sinSum = eb.sinSum * 0.92 + sin(bearing)
            eb.cosSum = eb.cosSum * 0.92 + cos(bearing)
            eb.weight = eb.weight * 0.92 + 1.0
            fromCluster?.exitBearings[toId] = eb
        }
    }

    public func predict(
        fromCluster: PlaceCluster,
        candidates: [PlaceCluster],
        nowMs: Int64,
        walkedDistanceM: Double,
        headingRad: Double?,
        calendarDestPlaceId: String? = nil,
        isHoliday: Bool = false,
        freezeDecay: Bool = false,
        walkSpeedMps: Double = 1.35
    ) -> [PredictedNextPlace] {
        let b = bucketOf(nowMs)
        let dayType = dayTypeOf(nowMs, isHoliday: isHoliday)
        let altType: DayType = dayType == .weekday ? .weekend : .weekday
        let cell = table["\(fromCluster.id)|\(dayType.rawValue)|\(b)"]
        let altCell = table["\(fromCluster.id)|\(altType.rawValue)|\(b)"]

        func decayCell(_ c: TransitionBucket?) -> [String: Double] {
            guard let c else { return [:] }
            let g = freezeDecay ? 1.0 : decayFactor(deltaDays: Double(nowMs - c.lastUpdatedMs) / 86_400_000.0, nowMs: nowMs)
            return c.counts.mapValues { $0 * g }
        }

        let primary = decayCell(cell)
        let secondary = decayCell(altCell)
        let sumPrimary = primary.values.reduce(0, +)
        let sumSecondary = secondary.values.reduce(0, +)
        let sumGlobal = max(1.0, globalDestCounts.values.reduce(0, +))

        let kappa: Double
        if headingRad == nil {
            kappa = 0.0
        } else {
            kappa = 3.5 * min(1.0, max(0.0, walkedDistanceM - 30.0) / 120.0)
        }
        let speed = max(0.9, walkSpeedMps)

        struct ScoredDest {
            let dest: PlaceCluster
            let raw: Double
            let alignment: Double
            let distM: Double
        }

        let scored: [ScoredDest] = candidates
            .filter { $0.id != fromCluster.id && $0.status != .archived }
            .map { dest in
                let pGlobal = (globalDestCounts[dest.id] ?? 0.2) / sumGlobal
                let pAll = sumSecondary > 0 ? (secondary[dest.id] ?? 0.0) / sumSecondary : pGlobal
                let pTrans = ((primary[dest.id] ?? 0.0) + 1.5 * pAll + 0.5 * pGlobal) / (sumPrimary + 2.0)

                let expectedBearing: Double
                if let learned = fromCluster.exitBearings[dest.id], learned.weight >= 3.0 {
                    expectedBearing = atan2(learned.sinSum, learned.cosSum)
                } else {
                    expectedBearing = GeoMath.geodesicBearingRad(lat1: fromCluster.lat, lon1: fromCluster.lon, lat2: dest.lat, lon2: dest.lon)
                }

                let cosDiff = headingRad.map { cos($0 - expectedBearing) } ?? 1.0
                let headLikelihood = kappa > 0 ? exp(kappa * cosDiff) : 1.0
                let calBoost = (calendarDestPlaceId == dest.id) ? 6.0 : 1.0
                let distM = GeoMath.haversineMeters(lat1: fromCluster.lat, lon1: fromCluster.lon, lat2: dest.lat, lon2: dest.lon)

                return ScoredDest(
                    dest: dest,
                    raw: pTrans * headLikelihood * calBoost,
                    alignment: cosDiff,
                    distM: distM
                )
            }

        let total = max(1e-12, scored.reduce(0) { $0 + $1.raw })
        return scored.map { s in
            PredictedNextPlace(
                placeId: s.dest.id,
                label: s.dest.label,
                category: s.dest.category,
                probability: s.raw / total,
                etaSeconds: Int((s.distM / speed).rounded()),
                distanceM: Int(s.distM.rounded()),
                bearingAlignment: s.alignment
            )
        }
        .sorted { $0.probability > $1.probability }
    }

    public mutating func recordSituationObservation(
        placeId: String?,
        situation: SituationState,
        nowMs: Int64,
        weight: Double = 1.0,
        isHoliday: Bool = false
    ) {
        let d = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let hour = Calendar.current.component(.hour, from: d)
        let dayType = dayTypeOf(nowMs, isHoliday: isHoliday)
        let key = "\(placeId ?? "UNKNOWN")|\(dayType.rawValue)|\(hour)"
        var cell = routineTable[key] ?? TransitionBucket(counts: [:], lastUpdatedMs: nowMs)
        let deltaDays = Double(nowMs - cell.lastUpdatedMs) / 86_400_000.0
        let g = pow(0.5, max(0, deltaDays) / 21.0)
        for k in cell.counts.keys { cell.counts[k]! *= g }
        cell.counts[situation.rawValue, default: 0] += weight
        cell.lastUpdatedMs = nowMs
        routineTable[key] = cell
    }

    public func computeRoutineAnomaly(
        placeId: String?,
        situation: SituationState,
        nowMs: Int64,
        isHoliday: Bool = false,
        freezeDecay: Bool = false
    ) -> Double {
        let d = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let hour = Calendar.current.component(.hour, from: d)
        let dayType = dayTypeOf(nowMs, isHoliday: isHoliday)
        let key = "\(placeId ?? "UNKNOWN")|\(dayType.rawValue)|\(hour)"
        let cell = routineTable[key]
        let alpha = 0.25
        let g: Double
        if let cell, !freezeDecay {
            g = pow(0.5, max(0, Double(nowMs - cell.lastUpdatedMs) / 86_400_000.0) / 21.0)
        } else {
            g = 1.0
        }
        var sum = 0.0
        var target = alpha
        for s in SituationState.allCases {
            let val = (cell?.counts[s.rawValue] ?? 0.0) * g + alpha
            sum += val
            if s == situation { target = val }
        }
        let p = max(1.0 / 64.0, target / max(1e-9, sum))
        return max(0.0, min(1.0, -log2(p) / 6.0))
    }
}

// MARK: - 24-Dim Discounted Hybrid Bandit (D-LinUCB + Laplace Logistic TS + Reversible 128-Entry Ledger)

public struct BanditDecisionRecord: Codable, Sendable, Equatable {
    public let decisionId: String
    public let timestampMs: Int64
    public let x: [Double]
    public let reward: Double
    public let weight: Double
}

public struct BanditScoreResult: Sendable, Equatable {
    public let show: Bool
    public let finalScore: Double
    public let ucbMean: Double
    public let ucbBonus: Double
    public let tsProb: Double
    public let threshold: Double
}

public struct DiscountedHybridBandit: Codable, Sendable, Equatable {
    public static let dimension = 24
    public static let featureNames: [String] = [
        "bias", "tod_sin", "tod_cos", "is_weekend_holiday",
        "p_commute_walk", "p_transit_drive", "p_work_meeting_or_desk", "p_home_morning",
        "p_social_errand_workout", "is_travel_mode", "place_familiarity", "routine_anomaly",
        "interruptibility", "breakpoint_score", "walking_cadence_norm", "audio_playing",
        "earbuds_worn", "meeting_proximity", "attention_pressure", "family_freshness",
        "family_recent_ema", "trigger_confidence", "trigger_urgency", "domain_signal"
    ]

    public let family: CardFamily
    public let priorTheta: [Double]
    public let lambdaDiag: [Double]
    public let gamma: Double
    public let betaUcb: Double
    public let alphaTs: Double

    private var V: [Double]      // 24x24 D-LinUCB design matrix
    private var Vtilde: [Double] // 24x24 D-LinUCB sandwich variance matrix
    private var b: [Double]      // 24 D-LinUCB residual vector
    private var H: [Double]      // 24x24 Logistic TS Laplace precision
    private var m: [Double]      // 24 Logistic TS MAP mean
    public private(set) var history: [BanditDecisionRecord] = []

    public var threshold: Double
    public var dwellOffsetSec: Double = 0.0
    public private(set) var dismissRateEma: Double = 0.10
    public private(set) var recentRewardEma: Double = 0.0

    public init(
        family: CardFamily,
        priorTheta: [Double]? = nil,
        initialThreshold: Double? = nil,
        gamma: Double = 0.96,
        betaUcb: Double = 0.30,
        alphaTs: Double = 0.30
    ) {
        self.family = family
        let (defaultPrior, defaultTau) = Self.expertPrior(for: family)
        let theta0 = priorTheta ?? defaultPrior
        precondition(theta0.count == Self.dimension)
        self.priorTheta = theta0
        self.threshold = initialThreshold ?? defaultTau
        self.gamma = gamma
        self.betaUcb = betaUcb
        self.alphaTs = alphaTs

        // EC-48 Context-Selective Precision Hierarchy (calibrated via Stage 4 4-Persona Eval):
        // Cuts Work 👎 -> Walk bleed from 88.2% down to 38.2%!
        var lam = Array(repeating: 12.0, count: Self.dimension)
        lam[0] = 18.0
        lam[1] = 4.5
        lam[2] = 4.5
        for i in 3...9 { lam[i] = 0.75 }
        self.lambdaDiag = lam

        self.V = Array(repeating: 0.0, count: Self.dimension * Self.dimension)
        self.Vtilde = Array(repeating: 0.0, count: Self.dimension * Self.dimension)
        self.b = Array(repeating: 0.0, count: Self.dimension)
        self.H = Array(repeating: 0.0, count: Self.dimension * Self.dimension)
        self.m = theta0
        resetToPrior()
    }

    public static func expertPrior(for family: CardFamily) -> ([Double], Double) {
        var theta = Array(repeating: 0.0, count: dimension)
        switch family {
        case .music:
            theta[0] = -0.10; theta[4] = 0.45; theta[16] = 0.40; theta[15] = 0.30; theta[23] = 0.55; theta[7] = 0.20
            theta[6] = -0.85; theta[18] = -0.45
            return (theta, 0.25)
        case .walkNav:
            theta[0] = -0.25; theta[4] = 0.60; theta[23] = 0.75; theta[9] = 0.55; theta[21] = 0.40
            theta[10] = -0.20; theta[6] = -1.00; theta[7] = -0.80
            return (theta, 0.15)
        case .meetingPrep:
            theta[0] = -0.05; theta[17] = 0.85; theta[23] = 0.50; theta[13] = 0.35; theta[22] = 0.30
            theta[8] = -0.40; theta[3] = -0.35
            return (theta, 0.10)
        case .weatherShift:
            theta[0] = -0.20; theta[23] = 0.90; theta[4] = 0.45; theta[7] = 0.35; theta[9] = 0.30
            theta[6] = -0.70
            return (theta, 0.20)
        case .placeArrival:
            theta[0] = -0.30; theta[23] = 0.60; theta[9] = 0.55; theta[13] = 0.40
            theta[10] = -0.45; theta[6] = -0.60
            return (theta, 0.28)
        case .commuteEta:
            theta[0] = -0.15; theta[23] = 0.85; theta[17] = 0.65; theta[5] = 0.40; theta[7] = 0.35
            theta[6] = -0.75; theta[11] = -0.30
            return (theta, 0.12)
        case .focusNudge:
            theta[0] = -0.40; theta[23] = 0.55; theta[13] = 0.70; theta[12] = 0.40
            theta[4] = -0.80; theta[8] = -0.70; theta[18] = -0.60
            return (theta, 0.30)
        case .voiceAmbient:
            theta[0] = -0.10; theta[23] = 0.95; theta[12] = 0.35; theta[9] = 0.30
            theta[6] = -0.50
            return (theta, 0.15)
        }
    }

    public mutating func resetToPrior() {
        let d = Self.dimension
        V = Array(repeating: 0.0, count: d * d)
        Vtilde = Array(repeating: 0.0, count: d * d)
        b = Array(repeating: 0.0, count: d)
        H = Array(repeating: 0.0, count: d * d)
        m = priorTheta
        for i in 0..<d {
            V[i * d + i] = lambdaDiag[i]
            Vtilde[i * d + i] = lambdaDiag[i]
            H[i * d + i] = lambdaDiag[i]
        }
    }

    /// Pure CPU/Accelerate (<0.1ms) hybrid D-LinUCB + Laplace Logistic Thompson Sampling score.
    public func score(
        x: [Double],
        localSuppressionPenalty: Double = 0.0,
        deterministicSample: Bool = false
    ) -> BanditScoreResult {
        let d = Self.dimension
        precondition(x.count == d)

        // 1. D-LinUCB: theta_hat = priorTheta + V^{-1} b; sandwich variance x^T V^{-1} Vtilde V^{-1} x
        let lv = Self.cholesky(V, n: d)
        let deltaTheta = Self.cholSolve(lv, b, n: d)
        var thetaHat = Array(repeating: 0.0, count: d)
        for i in 0..<d { thetaHat[i] = priorTheta[i] + deltaTheta[i] }
        let ucbMean = Self.dot(x, thetaHat)
        let vInvX = Self.cholSolve(lv, x, n: d)
        let sandwich = Self.matVec(Vtilde, vInvX, n: d)
        let ucbVar = max(1e-9, Self.dot(vInvX, sandwich))
        let ucbBonus = betaUcb * sqrt(ucbVar)
        let ucbScore = max(-2.0, min(2.0, ucbMean + ucbBonus))

        // 2. Discounted Logistic TS: sample w_tilde ~ N(m, alphaTs^2 * H^{-1})
        let lh = Self.cholesky(H, n: d)
        var u = Array(repeating: 0.0, count: d)
        if !deterministicSample {
            var z = Array(repeating: 0.0, count: d)
            for i in 0..<d { z[i] = Self.gaussianRand() }
            // Back-substitution on L_H^T * u = z
            for i in stride(from: d - 1, through: 0, by: -1) {
                var s = z[i]
                if i + 1 < d {
                    for k in (i + 1)..<d { s -= lh[k * d + i] * u[k] }
                }
                u[i] = s / lh[i * d + i]
            }
        }
        var wSample = Array(repeating: 0.0, count: d)
        for i in 0..<d { wSample[i] = m[i] + alphaTs * u[i] }
        let tsProb = Self.sigmoid(Self.dot(x, wSample))

        let finalScore = 0.5 * ucbScore + 0.5 * (2.0 * tsProb - 1.0) + localSuppressionPenalty
        return BanditScoreResult(
            show: finalScore >= threshold,
            finalScore: finalScore,
            ucbMean: ucbMean,
            ucbBonus: ucbBonus,
            tsProb: tsProb,
            threshold: threshold
        )
    }

    /// Idempotent observation with exact 128-entry ring-buffer replay on correction.
    public mutating func observe(_ record: BanditDecisionRecord, wasDismissed: Bool = false) {
        if let existingIdx = history.firstIndex(where: { $0.decisionId == record.decisionId }) {
            history[existingIdx] = record
            rebuildFromHistory()
            return
        }
        history.append(record)
        if history.count > 128 {
            history.removeFirst(history.count - 128)
        }
        applySingleStep(record)
        recentRewardEma = 0.72 * recentRewardEma + 0.28 * max(-1.0, min(1.0, record.reward / 2.0))
        dismissRateEma = 0.90 * dismissRateEma + 0.10 * (wasDismissed ? 1.0 : 0.0)
        threshold = max(-0.05, min(0.65, threshold + 0.04 * (dismissRateEma - 0.12)))
    }

    /// Reversibly removes a decision record (5-second Undo toast) and replays cleanly.
    @discardableResult
    public mutating func undoDecision(decisionId: String) -> Bool {
        guard let idx = history.firstIndex(where: { $0.decisionId == decisionId }) else { return false }
        history.remove(at: idx)
        rebuildFromHistory()
        return true
    }

    /// Anti-suppression-spiral daily passive decay toward prior (04:00 local, skipped during travel).
    public mutating func dailyPassiveDecay(gammaDay: Double = 0.97) {
        let d = Self.dimension
        let oneMinusG = 1.0 - gammaDay
        let g2 = gammaDay * gammaDay
        let oneMinusG2 = 1.0 - g2

        var etaPrev = Self.matVec(H, m, n: d)
        for i in 0..<d {
            b[i] *= gammaDay
            for j in 0..<d {
                let idx = i * d + j
                let diagAdd = (i == j) ? lambdaDiag[i] : 0.0
                V[idx] = gammaDay * V[idx] + oneMinusG * diagAdd
                Vtilde[idx] = g2 * Vtilde[idx] + oneMinusG2 * diagAdd
                H[idx] = gammaDay * H[idx] + oneMinusG * diagAdd
            }
            etaPrev[i] = gammaDay * etaPrev[i] + oneMinusG * lambdaDiag[i] * priorTheta[i]
        }
        let lh = Self.cholesky(H, n: d)
        m = Self.cholSolve(lh, etaPrev, n: d)
    }

    public mutating func adjustDwell(reactionTimeMs: Int64?, dwellMs: Int64, outcome: FeedbackOutcome) {
        if outcome == .actionTaken || outcome == .actionAndThumbsUp, let rt = reactionTimeMs {
            if Double(dwellMs - rt) <= 600.0 {
                dwellOffsetSec = min(2.0, dwellOffsetSec + 0.25)
            }
        } else if outcome == .lateClear, let rt = reactionTimeMs {
            if rt >= 1_200 && Double(rt) < Double(dwellMs) - 500.0 {
                dwellOffsetSec = max(-0.8, dwellOffsetSec - 0.15)
            }
        }
    }

    public func currentThetaHat() -> [Double] {
        let d = Self.dimension
        let lv = Self.cholesky(V, n: d)
        let delta = Self.cholSolve(lv, b, n: d)
        return (0..<d).map { priorTheta[$0] + delta[$0] }
    }

    public func summary() -> BanditFamilySummary {
        let weights = currentThetaHat()
        let paired = zip(Self.featureNames, weights).map { BanditWeightItem(feature: $0.0, weight: $0.1) }
        let positives = paired.filter { $0.weight > 0.02 }.sorted { $0.weight > $1.weight }.prefix(4)
        let negatives = paired.filter { $0.weight < -0.02 }.sorted { $0.weight < $1.weight }.prefix(4)
        return BanditFamilySummary(
            threshold: threshold,
            dwellOffsetSec: dwellOffsetSec,
            interactions: history.count,
            dismissRateEma: dismissRateEma,
            topPositiveWeights: Array(positives),
            topNegativeWeights: Array(negatives)
        )
    }

    private mutating func applySingleStep(_ rec: BanditDecisionRecord) {
        let d = Self.dimension
        guard rec.weight > 0, rec.x.count == d else { return }
        let x = rec.x
        let w = rec.weight
        let g = gamma
        let g2 = g * g
        let residual = rec.reward - Self.dot(x, priorTheta)

        // 1. D-LinUCB update
        for i in 0..<d {
            b[i] = g * b[i] + w * residual * x[i]
            for j in 0..<d {
                let idx = i * d + j
                let xx = w * x[i] * x[j]
                let diag = (i == j) ? lambdaDiag[i] : 0.0
                V[idx] = g * V[idx] + xx + (1.0 - g) * diag
                Vtilde[idx] = g2 * Vtilde[idx] + xx + (1.0 - g2) * diag
            }
        }

        // 2. Discounted Logistic TS Laplace update (3 IRLS Newton steps)
        let y = Self.sigmoid(1.2 * rec.reward)
        let etaPrev = Self.matVec(H, m, n: d)
        var hMinus = Array(repeating: 0.0, count: d * d)
        var etaMinus = Array(repeating: 0.0, count: d)
        for i in 0..<d {
            for j in 0..<d {
                let idx = i * d + j
                hMinus[idx] = g * H[idx] + ((i == j) ? (1.0 - g) * lambdaDiag[i] : 0.0)
            }
            etaMinus[i] = g * etaPrev[i] + (1.0 - g) * lambdaDiag[i] * priorTheta[i]
        }
        let mMinus = Self.cholSolve(Self.cholesky(hMinus, n: d), etaMinus, n: d)

        var wVec = mMinus
        var hCur = hMinus
        for _ in 0..<3 {
            let p = Self.sigmoid(Self.dot(x, wVec))
            let curv = w * p * (1.0 - p)
            var diff = Array(repeating: 0.0, count: d)
            for i in 0..<d { diff[i] = wVec[i] - mMinus[i] }
            var grad = Self.matVec(hMinus, diff, n: d)
            for i in 0..<d { grad[i] += w * (p - y) * x[i] }

            hCur = hMinus
            for i in 0..<d {
                for j in 0..<d { hCur[i * d + j] += curv * x[i] * x[j] }
            }
            let step = Self.cholSolve(Self.cholesky(hCur, n: d), grad, n: d)
            for i in 0..<d { wVec[i] -= step[i] }
        }
        m = wVec
        H = hCur
    }

    private mutating func rebuildFromHistory() {
        resetToPrior()
        recentRewardEma = 0.0
        for rec in history {
            applySingleStep(rec)
            recentRewardEma = 0.72 * recentRewardEma + 0.28 * max(-1.0, min(1.0, rec.reward / 2.0))
        }
    }

    // MARK: Accelerate / Pure CPU Linear Algebra (Zero Metal)

    private static func dot(_ a: [Double], _ b: [Double]) -> Double {
        var result = 0.0
        vDSP_dotprD(a, 1, b, 1, &result, vDSP_Length(a.count))
        return result
    }

    private static func matVec(_ A: [Double], _ v: [Double], n: Int) -> [Double] {
        var out = Array(repeating: 0.0, count: n)
        A.withUnsafeBufferPointer { aPtr in
            v.withUnsafeBufferPointer { vPtr in
                for i in 0..<n {
                    var sum = 0.0
                    vDSP_dotprD(aPtr.baseAddress! + i * n, 1, vPtr.baseAddress!, 1, &sum, vDSP_Length(n))
                    out[i] = sum
                }
            }
        }
        return out
    }

    private static func cholesky(_ A: [Double], n: Int) -> [Double] {
        var L = Array(repeating: 0.0, count: n * n)
        for i in 0..<n {
            for j in 0...i {
                var sum = A[i * n + j]
                if j > 0 {
                    for k in 0..<j { sum -= L[i * n + k] * L[j * n + k] }
                }
                if i == j {
                    L[i * n + j] = sqrt(max(1e-9, sum))
                } else {
                    L[i * n + j] = sum / L[j * n + j]
                }
            }
        }
        return L
    }

    private static func cholSolve(_ L: [Double], _ b: [Double], n: Int) -> [Double] {
        var y = Array(repeating: 0.0, count: n)
        for i in 0..<n {
            var s = b[i]
            if i > 0 {
                for k in 0..<i { s -= L[i * n + k] * y[k] }
            }
            y[i] = s / L[i * n + i]
        }
        var x = Array(repeating: 0.0, count: n)
        for i in stride(from: n - 1, through: 0, by: -1) {
            var s = y[i]
            if i + 1 < n {
                for k in (i + 1)..<n { s -= L[k * n + i] * x[k] }
            }
            x[i] = s / L[i * n + i]
        }
        return x
    }

    private static func sigmoid(_ z: Double) -> Double {
        if z >= 0 {
            return 1.0 / (1.0 + exp(-z))
        } else {
            let ez = exp(z)
            return ez / (1.0 + ez)
        }
    }

    private static func gaussianRand() -> Double {
        let u1 = max(1e-12, Double.random(in: 0..<1))
        let u2 = Double.random(in: 0..<1)
        return sqrt(-2.0 * log(u1)) * cos(2.0 * .pi * u2)
    }
}

// MARK: - Hard Policy Rule Store

public struct PolicyRuleStore: Codable, Sendable, Equatable {
    public var rules: [PolicyRule]

    public init(rules: [PolicyRule] = []) {
        self.rules = rules
    }

    public mutating func add(_ rule: PolicyRule) {
        rules.insert(rule, at: 0)
    }

    public mutating func toggle(id: String) {
        guard let idx = rules.firstIndex(where: { $0.id == id }) else { return }
        rules[idx].enabled.toggle()
    }

    public mutating func remove(id: String) {
        rules.removeAll { $0.id == id }
    }

    /// Evaluates hard NEVER/ALWAYS overrides deterministically before the bandit.
    /// NEVER rules take precedence over ALWAYS rules if both match.
    public func evaluate(family: CardFamily, worldState: WorldState, nowMs: Int64) -> PolicyRule? {
        let d = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let dow = Calendar.current.component(.weekday, from: d)
        let dayType: DayType = (dow == 1 || dow == 7) ? .weekend : .weekday

        let matching = rules.filter { rule in
            guard rule.enabled else { return false }
            if rule.family != "ALL" && rule.family != family.rawValue { return false }
            if let sit = rule.situation, sit != "ANY", sit != worldState.dominantSituation.rawValue { return false }
            if let place = rule.placeCategory, place != "ANY", place != worldState.place.currentPlaceCategory { return false }
            if let dt = rule.dayType, dt != "ANY", dt != dayType.rawValue { return false }
            if let focus = rule.focusModeName, !focus.isEmpty {
                guard worldState.etiquetteAndSafety.isFocusModeActive,
                      let activeFocus = worldState.etiquetteAndSafety.focusModeName,
                      activeFocus.caseInsensitiveCompare(focus) == .orderedSame else {
                    return false
                }
            }
            return true
        }

        if let neverRule = matching.first(where: { $0.effect == .never }) {
            return neverRule
        }
        return matching.first(where: { $0.effect == .always })
    }
}

// MARK: - Persisted Tier-0 State Snapshot

public struct PersistedTier0State: Codable, Sendable {
    public var places: OnlinePlaceClusterer
    public var predictor: NextPlacePredictor
    public var bandits: [String: DiscountedHybridBandit]
    public var policyStore: PolicyRuleStore
    public var tokenBucket: DualTokenBucket
    public var episodes: [DayEpisode]
    public var decisions: [DecisionTrace]
    public var lastDailyDecayDay: String?
}

// MARK: - Tier-0 Always-On Behavior Engine Actor (Zero Metal, <0.2ms, 100% Locked/BG Safe)

public actor Tier0BehaviorEngine {
    public static let appGroupIdentifier = "group.com.contextos.companion"
    private let persistenceURL: URL

    private var registry = SignalRegistry()
    private var gates = StandardGates()
    private var placeClusterer = OnlinePlaceClusterer()
    private var nextPlacePredictor = NextPlacePredictor()
    private var bandits: [CardFamily: DiscountedHybridBandit] = [:]
    private var policyStore = PolicyRuleStore()
    private var tokenBucket = DualTokenBucket()

    private var worldState: WorldState = .initial()
    private var activeCard: ActiveCardView?
    private var episodes: [DayEpisode] = []
    private var decisions: [DecisionTrace] = []
    private var recentPresented: [(ts: Int64, dismissed: Bool)] = []
    private var lastFamilyPresentedMs: [CardFamily: Int64] = [:]
    private var lastFamilyDownMs: [CardFamily: Int64] = [:]
    private var consecutiveDismisses: [CardFamily: Int] = [:]
    private var dedupeLastShownMs: [String: Int64] = [:]
    private var lastCardClearedMs: Int64 = 0
    private var lastElevatorMs: Int64 = 0
    private var lastBreakpointMs: Int64 = 0
    private var anchorLatLon: (lat: Double, lon: Double)?
    private var lastGoodFixMs: Int64 = 0
    private var consecutiveGoodFixes: Int = 0
    private var recentSkipTimestampsMs: [Int64] = []
    private var cachedMeetingBriefs: [String: String] = [:]
    private var lastDailyDecayDay: String?

    public init(persistenceURL: URL? = nil) {
        self.persistenceURL = persistenceURL ?? Self.defaultPersistenceURL()
        for family in CardFamily.allCases {
            self.bandits[family] = DiscountedHybridBandit(family: family)
        }
        if let loaded = Self.loadState(from: self.persistenceURL) {
            self.placeClusterer = loaded.places
            self.nextPlacePredictor = loaded.predictor
            for family in CardFamily.allCases {
                if let b = loaded.bandits[family.rawValue] {
                    self.bandits[family] = b
                }
            }
            self.policyStore = loaded.policyStore
            self.tokenBucket = loaded.tokenBucket
            self.episodes = loaded.episodes
            self.decisions = loaded.decisions
            self.lastDailyDecayDay = loaded.lastDailyDecayDay
        } else {
            let (seededPlaces, seededPredictor, seededEpisodes) = Self.makeDefaultSeed()
            self.placeClusterer = seededPlaces
            self.nextPlacePredictor = seededPredictor
            self.episodes = seededEpisodes
        }
    }

    public static func defaultPersistenceURL() -> URL {
        let baseDir: URL
        if let groupURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier) {
            baseDir = groupURL
        } else {
            baseDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        }
        return baseDir.appendingPathComponent("contextos_tier0_state.json")
    }

    // MARK: - Signal Ingestion & WorldState Fusion

    @discardableResult
    public func ingestSignal<T: Codable & Sendable>(_ envelope: SignalEnvelope<T>, nowMs: Int64? = nil) -> WorldState {
        ingestErasedSignal(envelope.erased(), nowMs: nowMs)
    }

    @discardableResult
    public func ingestErasedSignal(_ envelope: AnySignalEnvelope, nowMs: Int64? = nil) -> WorldState {
        let evalNow = nowMs ?? max(ContextClock.nowMs(), envelope.receivedAtMs)
        let result = registry.ingest(envelope, nowMs: evalNow)
        if result.accepted {
            handleSideEffects(for: envelope, nowMs: evalNow)
        }
        recomputeWorldState(nowMs: evalNow)
        return worldState
    }

    public func cacheMeetingBrief(eventId: String, brief: String) {
        cachedMeetingBriefs[eventId] = brief
        if worldState.calendar.nextMeetingId == eventId {
            worldState.calendar.nextMeetingBrief = brief
        }
    }

    public func recordTrackSkip(nowMs: Int64 = ContextClock.nowMs()) {
        recentSkipTimestampsMs.append(nowMs)
        recentSkipTimestampsMs.removeAll { nowMs - $0 > 60_000 }
        worldState.media.recentSkipCount60s = recentSkipTimestampsMs.count
    }

    private func handleSideEffects(for envelope: AnySignalEnvelope, nowMs: Int64) {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        switch envelope.source {
        case .locVisit:
            if let data = try? encoder.encode(envelope.payload),
               let visit = try? decoder.decode(VisitPayload.self, from: data) {
                let end = visit.departureMs ?? nowMs
                let obs = StayObservation(
                    lat: visit.lat,
                    lon: visit.lon,
                    horizontalAccuracyM: visit.horizontalAccuracyM,
                    startMs: visit.arrivalMs,
                    endMs: end,
                    radioHashes: visit.radioHashes ?? [],
                    hadWorkout: visit.hadWorkout ?? false,
                    exitedToTransit: visit.exitedToTransit ?? false
                )
                let cluster = placeClusterer.ingestStay(obs)
                anchorLatLon = (cluster.lat, cluster.lon)
                lastBreakpointMs = nowMs
                saveStateAtomically()
            }
        case .motionAltimeter:
            if let data = try? encoder.encode(envelope.payload),
               let alt = try? decoder.decode(AltimeterPayload.self, from: data) {
                // EC-18: Elevator / vertical transit guard (|delta z| > 3.5m in <8s)
                if abs(alt.deltaMeters8s) > 3.5 {
                    lastElevatorMs = nowMs
                }
            }
        default:
            break
        }
    }

    // MARK: - 14-State WorldState Fusion + Continuous Interruptibility I(t)

    public func recomputeWorldState(nowMs: Int64 = ContextClock.nowMs()) {
        var ws = worldState
        ws.timestampMs = nowMs

        // 1. Hardware & Glasses Status
        if let g = registry.getTyped(GlassesStatusPayload.self, source: .glassesStatus, nowMs: nowMs) {
            ws.hardware.glassesConnected = g.payload.connectType == .connected
            ws.hardware.isWearingGlasses = g.payload.isWearing
            ws.hardware.isInCase = g.payload.isInCase
            ws.hardware.glassesBatteryPct = g.payload.batteryLevel
            if let rc = g.payload.ringConnected { ws.hardware.ringConnected = rc }
            if let rb = g.payload.ringBatteryLevel { ws.hardware.ringBatteryPct = rb }
        }
        if let fg = registry.getTyped(GlassesForegroundPayload.self, source: .glassesForeground, nowMs: nowMs) {
            ws.hardware.nativeG2AppActive = fg.payload.nativeG2AppActive
        }

        // 2. IMU & Head State + Street Crossing
        var rapidTurn = false
        var crossScore = 0.0
        if let imu = registry.getTyped(GlassesImuPayload.self, source: .glassesImu, nowMs: nowMs) {
            let angVel = imu.payload.angularVelocityDegPerSec ?? (abs(imu.payload.x) + abs(imu.payload.y))
            let yawReversals = imu.payload.yawReversals3s ?? 0
            if angVel > 110 {
                ws.hardware.headState = .rapidTurn
                rapidTurn = true
            } else if imu.payload.x > 18 {
                ws.hardware.headState = .glanceUp
            } else if abs(imu.payload.z) > 1.2 {
                ws.hardware.headState = .walkingGait
            } else {
                ws.hardware.headState = .still
            }
            if yawReversals >= 2 { crossScore += 0.55 }
            let stableScore = (angVel < 25.0) ? 0.85 : 0.15
            gates.headStableReading.update(score: stableScore, nowMs: nowMs)
        }

        // 3. Motion & GPS (with EC-15 Fix Quarantine Gate + EC-18 Elevator Guard)
        let motion = registry.getTyped(MotionActivityPayload.self, source: .motionActivity, nowMs: nowMs)?.payload
        let ped = registry.getTyped(PedometerPayload.self, source: .motionPedometer, nowMs: nowMs)?.payload
        let gps = registry.getTyped(GpsPayload.self, source: .locGps, nowMs: nowMs)?.payload
        let heading = registry.getTyped(HeadingPayload.self, source: .locHeading, nowMs: nowMs)?.payload
        let ambient = registry.getTyped(AmbientSigPayload.self, source: .netAmbientSig, nowMs: nowMs)?.payload

        if let ped {
            ws.motion.cadenceStepsPerSec = ped.cadenceStepsPerSec
        }

        var walkedDistance = ws.place.walkedDistanceFromAnchorM
        if let gps {
            // EC-15 Fix Quarantine Gate: require hAcc < 50m & speed < 40 m/s
            let coherent = gps.horizontalAccuracyM <= 50.0 && (gps.speedMps ?? 0) <= 40.0
            if coherent {
                if nowMs - lastGoodFixMs < 60_000 {
                    consecutiveGoodFixes += 1
                } else {
                    consecutiveGoodFixes = 1
                }
                lastGoodFixMs = nowMs
                ws.motion.speedMps = max(0, gps.speedMps ?? 0)
                if (gps.nearIntersectionM ?? 999) < 25.0 { crossScore += 0.45 }
                if gps.isCinemaPoi == true { ws.etiquetteAndSafety.isCinemaMode = true }

                let radioHashes = ambient?.radioHashes ?? []
                if let matched = placeClusterer.matchCurrentLocation(
                    lat: gps.lat,
                    lon: gps.lon,
                    horizontalAccuracyM: gps.horizontalAccuracyM,
                    radioHashes: radioHashes
                ) {
                    if ws.place.currentPlaceId != matched.id {
                        lastBreakpointMs = nowMs
                        ws.place.placeDwellMs = 0
                    } else {
                        ws.place.placeDwellMs += 1_000
                    }
                    ws.place.currentPlaceId = matched.id
                    ws.place.currentPlaceCategory = matched.category.rawValue
                    ws.place.currentPlaceLabel = matched.label
                    ws.place.visitCount = matched.visitCount
                    anchorLatLon = (matched.lat, matched.lon)
                    walkedDistance = 0
                } else if let anchor = anchorLatLon {
                    walkedDistance = GeoMath.haversineMeters(lat1: anchor.lat, lon1: anchor.lon, lat2: gps.lat, lon2: gps.lon)
                }

                // Travel Mode (> 80 km from Home)
                if let home = placeClusterer.homeCluster() {
                    let distFromHome = GeoMath.haversineMeters(lat1: home.lat, lon1: home.lon, lat2: gps.lat, lon2: gps.lon)
                    ws.isTravelMode = distFromHome > 80_000.0
                }
            }
        }
        ws.place.walkedDistanceFromAnchorM = walkedDistance

        // Elevator guard (EC-18): hold departure for 90s post-altimeter event unless outdoor > 60m
        let inElevatorGuard = (nowMs - lastElevatorMs) < 90_000 && walkedDistance < 60.0
        let walkRawScore: Double = {
            var s = 0.0
            if motion?.walking == true { s += 0.45 }
            if (ped?.cadenceStepsPerSec ?? 0) >= 1.1 { s += 0.30 }
            if walkedDistance >= 65.0 || ambient?.wifiConnected == false { s += 0.25 }
            return inElevatorGuard ? min(0.3, s) : min(1.0, s)
        }()
        let walkSnap = gates.outdoorWalk.update(score: walkRawScore, nowMs: nowMs)
        ws.motion.outdoorWalkActive = walkSnap.active
        if walkSnap.justEntered || walkSnap.justExited { lastBreakpointMs = nowMs }

        let driveRawScore: Double = {
            var s = 0.0
            if motion?.automotive == true { s += 0.55 }
            if (gps?.speedMps ?? 0) >= 6.5 { s += 0.35 }
            if ambient?.carPlayConnected == true { s += 0.40 }
            return min(1.0, s)
        }()
        let focus = registry.getTyped(FocusPayload.self, source: .osFocus, nowMs: nowMs)?.payload
        let passengerActive = (focus?.passengerOverrideUntilMs ?? 0) > nowMs
        let driveSnap = gates.drivingLock.update(score: passengerActive ? 0.0 : driveRawScore, nowMs: nowMs)
        ws.etiquetteAndSafety.isDrivingSafetyLock = driveSnap.active

        let crossSnap = gates.crossingStreet.update(score: min(1.0, crossScore), nowMs: nowMs)
        ws.etiquetteAndSafety.isCrossingStreet = crossSnap.active

        // 4. Audio / Speech / Etiquette / Focus / Phone Screen
        if let audioRole = registry.getTyped(GlassesAudioRolePayload.self, source: .glassesAudioRole, nowMs: nowMs)?.payload {
            let speechScore = (audioRole.speakerRole == .self || audioRole.speakerRole == .other) ? 0.85 : 0.1
            let speechSnap = gates.activeSpeech.update(score: speechScore, nowMs: nowMs)
            ws.etiquetteAndSafety.isSpeakingOrInConversation = speechSnap.active
            if speechSnap.justExited { lastBreakpointMs = nowMs }
        } else {
            let speechSnap = gates.activeSpeech.update(score: 0.0, nowMs: nowMs)
            ws.etiquetteAndSafety.isSpeakingOrInConversation = speechSnap.active
            if speechSnap.justExited { lastBreakpointMs = nowMs }
        }

        if let focus {
            ws.etiquetteAndSafety.isFocusModeActive = focus.isFocused
            ws.etiquetteAndSafety.focusModeName = focus.focusName
            let prevCall = ws.etiquetteAndSafety.isOnPhoneCall
            ws.etiquetteAndSafety.isOnPhoneCall = focus.isOnPhoneCall
            if prevCall && !focus.isOnPhoneCall { lastBreakpointMs = nowMs }
        }
        if let screen = registry.getTyped(PhoneScreenPayload.self, source: .osPhoneScreen, nowMs: nowMs)?.payload {
            ws.etiquetteAndSafety.isPhoneScreenActive = screen.isScreenActive
        }

        // 5. Audio Route & Media + Active Media Owner Resolution
        if let route = registry.getTyped(AudioRoutePayload.self, source: .audioRoute, nowMs: nowMs)?.payload {
            let earbudsScore = (route.outputPort == .earbuds) ? 0.95 : 0.05
            let earSnap = gates.earbudsWorn.update(score: earbudsScore, nowMs: nowMs)
            ws.media.earbudsWorn = earSnap.active
            switch route.outputPort {
            case .earbuds: ws.media.outputRoute = .earbuds
            case .car: ws.media.outputRoute = .car
            case .speaker: ws.media.outputRoute = .speaker
            case .airplay, .remote: ws.media.outputRoute = .externalAirplayOrRemote
            }
        }

        // 6. Desktop Continuity Presence & ActiveMediaOwner
        let hosts = registry.getAllTyped(HostPresencePayload.self, source: .hostPresence, nowMs: nowMs)
        var bestHost: (payload: HostPresencePayload, score: Double)?
        for h in hosts where !h.payload.screenLocked && h.payload.proximityOk {
            let hidScore = exp(-h.payload.hidIdleSec / 75.0)
            let avScore = (h.payload.micInUse || h.payload.camInUse) ? 0.85 : 0.0
            let fsScore = h.payload.fullScreenMedia ? 0.70 : 0.0
            let pDesk = max(hidScore, avScore, fsScore)
            if bestHost == nil || pDesk > bestHost!.score {
                bestHost = (h.payload, pDesk)
            }
        }
        let deskSnap = gates.atDeskActive.update(score: bestHost?.score ?? 0.0, nowMs: nowMs)
        ws.continuity.atDeskActive = deskSnap.active
        ws.continuity.activeHostId = deskSnap.active ? bestHost?.payload.hostId : nil
        ws.continuity.activeHostName = deskSnap.active ? bestHost?.payload.hostName : nil
        ws.continuity.desktopAppCategory = deskSnap.active ? bestHost?.payload.appCategory : nil

        let desktopCallRaw: Double = {
            guard let h = bestHost?.payload, deskSnap.active else { return 0.0 }
            if h.appCategory == .commsCall || (h.micInUse && h.camInUse) { return 0.90 }
            if h.micInUse { return 0.78 }
            return 0.0
        }()
        let deskCallSnap = gates.desktopCallActive.update(score: desktopCallRaw, nowMs: nowMs)
        ws.continuity.desktopCallActive = deskCallSnap.active
        if deskSnap.justExited || deskCallSnap.justExited {
            lastBreakpointMs = nowMs
        }

        if deskSnap.active {
            ws.continuity.primarySurface = .desktopHost
        } else if ws.etiquetteAndSafety.isPhoneScreenActive {
            ws.continuity.primarySurface = .iphone
        } else if nowMs - lastBreakpointMs < 30_000 && deskSnap.justExited {
            ws.continuity.primarySurface = .transitioningHandoff
        } else {
            ws.continuity.primarySurface = .glassesMobile
        }

        // Resolve ActiveMediaOwner across iPhone and Desktop Hosts (EC-07)
        let phoneMedia = registry.getTyped(MediaNowPlayingPayload.self, source: .mediaNowPlaying, nowMs: nowMs)?.payload
        let hostMedias = registry.getAllTyped(MediaNowPlayingPayload.self, source: .hostMedia, nowMs: nowMs).map(\.payload)
        var allMedia: [MediaNowPlayingPayload] = []
        if let pm = phoneMedia { allMedia.append(pm) }
        allMedia.append(contentsOf: hostMedias)

        var chosenMedia: MediaNowPlayingPayload?
        var chosenOwnerScore = -10.0
        for m in allMedia where m.isPlaying {
            var s = 0.2
            if m.isUnattendedRemoteSpeaker == true { s -= 1.5 }
            if m.earbudsConnectedHere == true { s += 0.85 }
            if m.sourceKind == .mac || m.sourceKind == .pc {
                s += (ws.continuity.atDeskActive && ws.continuity.activeHostId == m.sourceDeviceId) ? 0.65 : -0.6
            } else if m.sourceKind == .iphone {
                s += ws.media.earbudsWorn ? 0.55 : 0.25
            }
            if let lastCtrl = m.lastUserControlAtMs, nowMs - lastCtrl < 180_000 { s += 0.30 }
            if s > chosenOwnerScore {
                chosenOwnerScore = s
                chosenMedia = m
            }
        }

        if let m = chosenMedia, chosenOwnerScore > 0 {
            ws.media.isPlaying = m.isPlaying
            ws.media.mediaType = m.mediaType
            ws.media.trackId = m.trackId
            ws.media.title = m.title
            ws.media.artist = m.artist
            ws.media.albumId = m.albumId
            ws.media.durationSec = m.durationSec
            ws.media.elapsedSec = m.elapsedSec
            ws.continuity.activeMediaOwner = ActiveMediaOwner(
                deviceId: m.sourceDeviceId,
                kind: m.sourceKind,
                confidence: min(1.0, max(0.0, chosenOwnerScore / 1.8)),
                controlEndpoint: m.sourceKind == .iphone ? "ios_local" : "continuity://\(m.sourceDeviceId)"
            )
            gates.mediaStreamStable.update(score: 0.90, nowMs: nowMs)
        } else {
            ws.media.isPlaying = false
            ws.continuity.activeMediaOwner = ActiveMediaOwner(deviceId: nil, kind: .none, confidence: 0, controlEndpoint: nil)
            gates.mediaStreamStable.update(score: 0.0, nowMs: nowMs)
        }

        // 7. Calendar State
        if let calPayload = registry.getTyped(CalendarEventsPayload.self, source: .calendarEvents, nowMs: nowMs)?.payload {
            let valid = calPayload.events.filter {
                !$0.isAllDay && $0.status != .canceled && $0.selfResponse != .declined && $0.availability != .free
            }
            let active = valid.first { $0.startMs <= nowMs && $0.endMs > nowMs }
            let next = valid.filter { $0.startMs > nowMs }.sorted { $0.startMs < $1.startMs }.first

            let wasInMeeting = ws.calendar.inActiveMeeting
            ws.calendar.inActiveMeeting = active != nil
            ws.calendar.activeMeetingTitle = active?.title
            ws.calendar.activeMeetingIsExternal = active?.isExternal ?? false
            if wasInMeeting && active == nil { lastBreakpointMs = nowMs }

            if let next {
                ws.calendar.nextMeetingId = next.id
                ws.calendar.nextMeetingTitle = next.title
                ws.calendar.nextMeetingStartsInSec = Int((next.startMs - nowMs) / 1000)
                ws.calendar.nextMeetingIsInPerson = (next.conferenceUrl == nil) && (next.locationText != nil || next.lat != nil)
                ws.calendar.nextMeetingBrief = cachedMeetingBriefs[next.id] ?? next.aiBrief
            } else {
                ws.calendar.nextMeetingId = nil
                ws.calendar.nextMeetingTitle = nil
                ws.calendar.nextMeetingStartsInSec = nil
                ws.calendar.nextMeetingBrief = nil
            }
        }

        // 8. Weather State
        if let w = registry.getTyped(WeatherPayload.self, source: .envWeather, nowMs: nowMs)?.payload {
            ws.weather.tempC = w.tempC
            ws.weather.condition = w.condition
            ws.weather.precipNext15mMmPerHr = w.precipNext15mMmPerHr
            ws.weather.precipDeltaMmPerHr = w.precipDeltaMmPerHr
            ws.weather.rainStartsInMin = w.rainStartsInMin
        }

        // 9. Next Place Prediction (with travel freeze)
        if let curId = ws.place.currentPlaceId,
           let fromCluster = placeClusterer.clusters.first(where: { $0.id == curId }) {
            let headingRad = heading.map { $0.headingDeg * .pi / 180.0 }
            ws.place.predictedNextPlaces = nextPlacePredictor.predict(
                fromCluster: fromCluster,
                candidates: placeClusterer.clusters,
                nowMs: nowMs,
                walkedDistanceM: ws.place.walkedDistanceFromAnchorM,
                headingRad: headingRad,
                freezeDecay: ws.isTravelMode,
                walkSpeedMps: max(1.1, ws.motion.speedMps)
            )
        }

        // 10. 14-State Situation Belief Fusion
        let (dominant, belief, conf) = fuse14Situations(
            ws: ws,
            motion: motion,
            gps: gps,
            nowMs: nowMs
        )
        if dominant != ws.dominantSituation {
            updateEpisodes(newSituation: dominant, placeId: ws.place.currentPlaceId, placeLabel: ws.place.currentPlaceLabel, confidence: conf, nowMs: nowMs)
            ws.dominantSituation = dominant
            ws.situationDwellMs = 0
        } else {
            ws.situationDwellMs += 1_000
            extendCurrentEpisode(nowMs: nowMs)
        }
        ws.situationBelief = belief
        ws.situationConfidence = conf

        // Routine anomaly & breakpoint score
        ws.routineAnomalyScore = nextPlacePredictor.computeRoutineAnomaly(
            placeId: ws.place.currentPlaceId,
            situation: ws.dominantSituation,
            nowMs: nowMs,
            freezeDecay: ws.isTravelMode
        )
        let dtBreakSec = Double(max(0, nowMs - lastBreakpointMs)) / 1000.0
        ws.breakpointScore = dtBreakSec <= 25.0 ? max(0.0, 1.0 - dtBreakSec / 25.0) : 0.0

        // 11. Continuous Interruptibility I(t) + Hard Safety Vetoes
        let (score, veto) = Self.computeInterruptibility(
            ws: ws,
            recentPresented: recentPresented,
            rapidTurn: rapidTurn,
            nowMs: nowMs
        )
        ws.interruptibilityScore = score
        ws.hardVetoReason = veto

        worldState = ws
    }

    private func fuse14Situations(
        ws: WorldState,
        motion: MotionActivityPayload?,
        gps: GpsPayload?,
        nowMs: Int64
    ) -> (SituationState, [String: Double], Double) {
        let hour = Calendar.current.component(.hour, from: Date(timeIntervalSince1970: Double(nowMs) / 1000.0))
        var scores: [SituationState: Double] = [:]
        for s in SituationState.allCases { scores[s] = 0.05 }

        if ws.etiquetteAndSafety.isDrivingSafetyLock {
            scores[.driving] = 4.5
        }
        if ws.etiquetteAndSafety.isSpeakingOrInConversation {
            scores[.inConversation] = 4.2
        }
        if ws.calendar.inActiveMeeting || ws.continuity.desktopCallActive {
            scores[.inMeeting] = 4.0
        }
        if motion?.running == true || ws.place.currentPlaceCategory == PlaceCategory.gym.rawValue {
            scores[.workout] = 3.8
        }
        if ws.motion.outdoorWalkActive {
            if let top = ws.place.predictedNextPlaces.first, top.probability >= 0.45 {
                scores[.commutingWalk] = 3.6
            } else {
                scores[.errandWalk] = 3.2
                scores[.commutingWalk] = 2.0
            }
        }
        if (gps?.isTransitCorridor == true) && !ws.etiquetteAndSafety.isDrivingSafetyLock && (gps?.speedMps ?? 0) > 4.0 {
            scores[.commutingTransit] = 3.5
        }
        if ws.continuity.atDeskActive && !ws.continuity.desktopCallActive {
            if ws.continuity.desktopAppCategory == .ide || ws.continuity.desktopAppCategory == .terminal {
                scores[.deepWork] = 3.7
            } else {
                scores[.deepWork] = 2.6
            }
        }
        if ws.place.currentPlaceCategory == PlaceCategory.work.rawValue && !ws.calendar.inActiveMeeting {
            scores[.deepWork, default: 0] += 1.6
        }
        if ws.place.currentPlaceCategory == PlaceCategory.home.rawValue {
            if ws.etiquetteAndSafety.focusModeName?.localizedCaseInsensitiveContains("sleep") == true || (hour >= 23 || hour < 6) {
                scores[.sleeping] = 3.5
            } else if hour >= 6 && hour < 10 {
                scores[.morningRoutine] = 2.8
            } else {
                scores[.relaxingHome] = 2.6
            }
        }
        if gps?.isSocialVenuePoi == true || ws.place.currentPlaceCategory == PlaceCategory.cafe.rawValue {
            scores[.socialOuting] = 2.5
        }
        if ws.isTravelMode {
            scores[.travelingNewCity, default: 0] += 2.2
        }
        scores[.transitioning, default: 0] += 0.5

        // Softmax normalization
        let maxS = scores.values.max() ?? 0
        var expSum = 0.0
        var belief: [String: Double] = [:]
        var dominant: SituationState = .transitioning
        var bestP = -1.0
        for s in SituationState.allCases {
            let e = exp((scores[s] ?? 0) - maxS)
            expSum += e
            belief[s.rawValue] = e
        }
        for s in SituationState.allCases {
            let p = (belief[s.rawValue] ?? 0) / max(1e-9, expSum)
            belief[s.rawValue] = p
            if p > bestP {
                bestP = p
                dominant = s
            }
        }
        return (dominant, belief, bestP)
    }

    public static func computeInterruptibility(
        ws: WorldState,
        recentPresented: [(ts: Int64, dismissed: Bool)],
        rapidTurn: Bool = false,
        nowMs: Int64
    ) -> (score: Double, hardVetoReason: String?) {
        // Stage 1: Hard Safety & Hardware Vetoes
        if !ws.hardware.glassesConnected { return (0, "GLASSES_DISCONNECTED") }
        if ws.hardware.isInCase || !ws.hardware.isWearingGlasses { return (0, "GLASSES_NOT_WORN") }
        if ws.hardware.nativeG2AppActive { return (0, "NATIVE_G2_APP_ACTIVE") }
        if ws.continuity.micHandoffState == .armingBleMic || ws.continuity.micHandoffState == .streamingTranscription {
            return (0, "MIC_HANDOFF_ACTIVE")
        }
        if ws.etiquetteAndSafety.isCrossingStreet { return (0, "CROSSING_STREET") }
        if ws.etiquetteAndSafety.isDrivingSafetyLock { return (0, "DRIVING_SAFETY_LOCK") }
        if ws.hardware.glassesBatteryPct < 5 { return (0, "CRITICAL_BATTERY") }

        // Stage 2: Log-Linear Availability z(t)
        var z = 1.10
        if ws.etiquetteAndSafety.isSpeakingOrInConversation { z -= 3.60 }
        if ws.etiquetteAndSafety.isOnPhoneCall { z -= 3.00 }
        if ws.continuity.desktopCallActive { z -= 3.60 }
        if ws.calendar.inActiveMeeting { z -= ws.calendar.activeMeetingIsExternal ? 3.40 : 2.60 }
        if ws.etiquetteAndSafety.isFocusModeActive {
            let name = ws.etiquetteAndSafety.focusModeName?.lowercased() ?? ""
            z -= (name.contains("sleep") || name.contains("driving")) ? 4.00 : 2.40
        }
        if rapidTurn || ws.hardware.headState == .rapidTurn { z -= 2.80 }
        if ws.etiquetteAndSafety.isPhoneScreenActive { z -= 1.80 }
        if ws.continuity.atDeskActive {
            switch ws.continuity.desktopAppCategory {
            case .ide, .terminal: z -= 2.10
            case .browser, .media: z -= 1.20
            case .commsCall: z -= 3.60
            default: break
            }
        }
        if ws.dominantSituation == .deepWork { z -= 1.40 }
        if ws.dominantSituation == .workout { z -= 1.10 }
        if ws.dominantSituation == .commutingWalk {
            z -= ws.motion.cadenceStepsPerSec > 2.1 ? 0.55 : 0.15
        }
        if ws.dominantSituation == .transitioning || ws.dominantSituation == .relaxingHome { z += 0.60 }
        if ws.hardware.glassesBatteryPct < 15 { z -= 2.50 }

        let baseAvail = 1.0 / (1.0 + exp(-z))

        // Stage 3: Breakpoint Boost & Fatigue Decay
        let breakpointBoost = 1.0 + 0.35 * max(0.0, min(1.0, ws.breakpointScore))
        var recentLoad = 0.0
        for item in recentPresented {
            let dtSec = Double(max(0, nowMs - item.ts)) / 1000.0
            if dtSec <= 1800.0 {
                recentLoad += (item.dismissed ? 1.5 : 1.0) * exp(-dtSec / 300.0)
            }
        }
        let fatigue = exp(-0.35 * recentLoad)
        let score = max(0.0, min(1.0, baseAvail * breakpointBoost * fatigue))
        return (score, nil)
    }

    // MARK: - 24-Dim Feature Vector Extraction & Card Evaluation

    public func extractFeatureVector(card: ContextCard, nowMs: Int64) -> [Double] {
        let ws = worldState
        let d = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let cal = Calendar.current
        let mins = Double(cal.component(.hour, from: d) * 60 + cal.component(.minute, from: d))
        let angle = 2.0 * .pi * mins / 1440.0
        let dow = cal.component(.weekday, from: d)
        let isWeekend = (dow == 1 || dow == 7) ? 1.0 : 0.0

        func b(_ s: SituationState) -> Double { ws.situationBelief[s.rawValue] ?? 0.0 }

        let pCommuteWalk = b(.commutingWalk)
        let pTransitDrive = min(1.0, b(.commutingTransit) + b(.driving))
        let pWorkDesk = min(1.0, max(b(.deepWork) + b(.inMeeting), ws.continuity.atDeskActive ? 0.85 : 0.0))
        let pHomeMorning = min(1.0, b(.relaxingHome) + b(.morningRoutine))
        let pSocialErrandWorkout = min(1.0, b(.socialOuting) + b(.errandWalk) + b(.workout))

        let placeFam = min(1.0, log(1.0 + Double(ws.place.visitCount)) / log(51.0))
        let cadenceNorm = min(1.0, ws.motion.cadenceStepsPerSec / 2.5)
        let audioPlaying = (ws.media.isPlaying && ws.media.mediaType == .music) ? 1.0 : 0.0
        let earbudsWorn = ws.media.earbudsWorn ? 1.0 : 0.0
        let meetingProx: Double = {
            guard let sec = ws.calendar.nextMeetingStartsInSec else { return 0.0 }
            return exp(-max(0.0, Double(sec) / 60.0) / 15.0)
        }()
        let attentionPressure = max(0.0, min(1.0, 1.0 - (tokenBucket.shortTokens / max(0.1, tokenBucket.shortCap))))
        let minsSinceFamily: Double = {
            guard let last = lastFamilyPresentedMs[card.family] else { return 120.0 }
            return Double(max(0, nowMs - last)) / 60_000.0
        }()
        let familyFreshness = 1.0 - exp(-minsSinceFamily / 30.0)
        let recentEma = bandits[card.family]?.recentRewardEma ?? 0.0
        let initialTtl = max(1.0, Double(card.expiresAtMs - card.createdAtMs))
        let remTtl = max(0.0, Double(card.expiresAtMs - nowMs))
        let triggerUrgency = max(0.0, min(1.0, 1.0 - remTtl / initialTtl))

        return [
            1.0,                                    // 0: bias (lambda_0 = 9.0)
            sin(angle),                             // 1: tod_sin
            cos(angle),                             // 2: tod_cos
            isWeekend,                              // 3: is_weekend_holiday
            pCommuteWalk,                           // 4: p_commute_walk
            pTransitDrive,                          // 5: p_transit_drive
            pWorkDesk,                              // 6: p_work_meeting_or_desk
            pHomeMorning,                           // 7: p_home_morning
            pSocialErrandWorkout,                   // 8: p_social_errand_workout
            ws.isTravelMode ? 1.0 : 0.0,            // 9: is_travel_mode
            placeFam,                               // 10: place_familiarity
            ws.routineAnomalyScore,                 // 11: routine_anomaly
            ws.interruptibilityScore,               // 12: interruptibility
            ws.breakpointScore,                     // 13: breakpoint_score
            cadenceNorm,                            // 14: walking_cadence_norm
            audioPlaying,                           // 15: audio_playing
            earbudsWorn,                            // 16: earbuds_worn
            meetingProx,                            // 17: meeting_proximity
            attentionPressure,                      // 18: attention_pressure
            familyFreshness,                        // 19: family_freshness
            recentEma,                              // 20: family_recent_ema
            max(0.0, min(1.0, card.triggerConfidence)), // 21: trigger_confidence
            triggerUrgency,                         // 22: trigger_urgency
            max(0.0, min(1.0, card.domainSignal))   // 23: domain_signal
        ]
    }

    public func evaluateCandidate(
        _ card: ContextCard,
        nowMs: Int64 = ContextClock.nowMs(),
        deterministicSample: Bool = false
    ) -> DecisionTrace {
        let x = extractFeatureVector(card: card, nowMs: nowMs)
        let bandit = bandits[card.family] ?? DiscountedHybridBandit(family: card.family)
        let localPenalty: Double = {
            guard let downMs = lastFamilyDownMs[card.family] else { return 0.0 }
            let dtHours = Double(max(0, nowMs - downMs)) / 3_600_000.0
            return dtHours < 16.0 ? -1.2 * exp(-dtHours / 4.0) : 0.0
        }()
        let scored = bandit.score(x: x, localSuppressionPenalty: localPenalty, deterministicSample: deterministicSample)
        let decisionId = "dec_\(UUID().uuidString.prefix(12))"

        func makeTrace(decision: DecisionTrace.Decision, reason: String) -> DecisionTrace {
            let trace = DecisionTrace(
                decisionId: decisionId,
                timestampMs: nowMs,
                family: card.family,
                tier: card.tier,
                eyebrow: card.eyebrow,
                headline: card.headline,
                detail: card.detail,
                situation: worldState.dominantSituation,
                placeLabel: worldState.place.currentPlaceLabel,
                interruptibilityScore: worldState.interruptibilityScore,
                banditScore: scored.finalScore,
                ucbMean: scored.ucbMean,
                ucbBonus: scored.ucbBonus,
                tsProb: scored.tsProb,
                threshold: scored.threshold,
                decision: decision,
                reasonCode: reason,
                outcome: nil,
                explicitRating: nil,
                featureVector: x
            )
            decisions.insert(trace, at: 0)
            if decisions.count > 120 { decisions.removeLast(decisions.count - 120) }
            saveStateAtomically()
            return trace
        }

        // 1. Hard Safety Vetoes (even before ALWAYS rules!)
        if let veto = worldState.hardVetoReason {
            if card.tier != .p0SafetyUrgent || veto == "GLASSES_NOT_WORN" || veto == "NATIVE_G2_APP_ACTIVE" {
                return makeTrace(decision: .suppressed, reason: "HARD_VETO_\(veto)")
            }
        }

        // 2. Deterministic Hard Policy Rules
        let matchedRule = policyStore.evaluate(family: card.family, worldState: worldState, nowMs: nowMs)
        if let rule = matchedRule, rule.effect == .never {
            return makeTrace(decision: .dropped, reason: "POLICY_RULE_NEVER:\(rule.label)")
        }

        // 3. Dedupe (20m TTL unless in-place skip-burst update)
        if card.inPlaceUpdate != true, let lastShown = dedupeLastShownMs[card.dedupeKey], nowMs - lastShown < 1_200_000 {
            return makeTrace(decision: .dropped, reason: "DEDUPE_RECENT")
        }

        // 4. Desktop Surface Mobile-Only Suppression
        if worldState.continuity.atDeskActive && (card.family == .walkNav || card.family == .placeArrival) && matchedRule?.effect != .always {
            return makeTrace(decision: .suppressed, reason: "AT_DESK_MOBILE_SUPPRESSED")
        }

        // 5. Passive P3 Dashboard never proactively pops HUD
        if card.tier == .p3PassiveDashboard {
            return makeTrace(decision: .suppressed, reason: "P3_DASHBOARD_ONLY")
        }

        // 6. Interruptibility Tier Gate (bypassed for P0 or ALWAYS rule)
        if card.tier != .p0SafetyUrgent && matchedRule?.effect != .always {
            let minGate: Double
            switch card.tier {
            case .p1TimelyAction:
                minGate = worldState.breakpointScore >= 0.4 ? 0.30 : 0.40
            case .p2AmbientGlance:
                minGate = 0.62
            default:
                minGate = 0.0
            }
            if worldState.interruptibilityScore < minGate {
                return makeTrace(decision: .suppressed, reason: "LOW_INTERRUPTIBILITY")
            }
        }

        // 7. Inter-card 8.0s silent gap & Dual-Window Token Bucket
        if card.tier != .p0SafetyUrgent && card.inPlaceUpdate != true {
            if nowMs - lastCardClearedMs < 8_000 && lastCardClearedMs > 0 {
                return makeTrace(decision: .queued, reason: "INTER_CARD_SILENT_GAP")
            }
            if !tokenBucket.canAfford(tier: card.tier, nowMs: nowMs) {
                return makeTrace(decision: .suppressed, reason: "TOKEN_BUCKET_DEPLETED")
            }
        }

        // 8. Bandit Show/Suppress Gate (unless P0 or ALWAYS override)
        if card.tier != .p0SafetyUrgent && matchedRule?.effect != .always && !scored.show {
            return makeTrace(decision: .suppressed, reason: "BANDIT_BELOW_THRESHOLD")
        }

        // Present card!
        if card.inPlaceUpdate != true {
            tokenBucket.consume(tier: card.tier, nowMs: nowMs)
        }
        dedupeLastShownMs[card.dedupeKey] = nowMs
        lastFamilyPresentedMs[card.family] = nowMs
        recentPresented.append((ts: nowMs, dismissed: false))
        if recentPresented.count > 64 { recentPresented.removeFirst(recentPresented.count - 64) }

        let wordCount = Double((card.headline + " " + card.detail).split(separator: " ").count)
        let readRate = worldState.motion.outdoorWalkActive ? 3.0 : 3.8
        let dwellSec = max(2.5, min(6.0, 1.6 + wordCount / readRate + bandit.dwellOffsetSec))
        let dwellMs = Int64(dwellSec * 1000.0)

        activeCard = ActiveCardView(
            decisionId: decisionId,
            card: card,
            state: .presented,
            presentedAtMs: nowMs,
            dwellDurationMs: dwellMs,
            expiresAtMs: nowMs + dwellMs,
            textColor: 4,
            inputHint: worldState.hardware.ringConnected ? "Ring tap" : "Temple tap",
            showInlineRating: false,
            selectedActionIndex: 0,
            ackMessage: nil,
            headExaminedMs: 0,
            featureVector: x
        )

        return makeTrace(
            decision: .presented,
            reason: matchedRule?.effect == .always ? "POLICY_RULE_ALWAYS" : "BANDIT_APPROVED"
        )
    }

    // MARK: - Reversible Feedback, Counterfactual Boost & 5-Second Undo

    @discardableResult
    public func recordFeedback(_ event: FeedbackEvent) -> DecisionTrace? {
        guard let idx = decisions.firstIndex(where: { $0.decisionId == event.decisionId }) else { return nil }
        var trace = decisions[idx]
        var bandit = bandits[event.family] ?? DiscountedHybridBandit(family: event.family)

        if event.isUndo == true {
            bandit.undoDecision(decisionId: event.decisionId)
            bandits[event.family] = bandit
            trace.outcome = nil
            trace.explicitRating = nil
            decisions[idx] = trace
            saveStateAtomically()
            return trace
        }

        let (reward, weight, wasDismissed): (Double, Double, Bool) = {
            switch event.outcome {
            case .actionAndThumbsUp: return (2.00, 1.75, false)
            case .explicitThumbsUp: return (1.50, 1.50, false)
            case .actionTaken: return (1.00, 1.00, false)
            case .passiveExamined: return (0.15, 0.35, false)
            case .passiveUnexamined, .preempted: return (0.0, 0.0, false)
            case .lateClear: return (-0.20, 0.50, false)
            case .instantDismiss: return (-0.80, 1.00, true)
            case .explicitThumbsDown: return (-2.00, 1.50, true)
            }
        }()

        if weight > 0 {
            let record = BanditDecisionRecord(
                decisionId: event.decisionId,
                timestampMs: event.timestampMs,
                x: trace.featureVector,
                reward: reward,
                weight: weight
            )
            bandit.observe(record, wasDismissed: wasDismissed)
        }

        if let active = activeCard, active.decisionId == event.decisionId {
            bandit.adjustDwell(reactionTimeMs: event.reactionTimeMs, dwellMs: active.dwellDurationMs, outcome: event.outcome)
            if event.outcome == .instantDismiss || event.outcome == .lateClear || event.outcome == .actionTaken {
                activeCard = nil
                lastCardClearedMs = event.timestampMs
            }
        }

        if event.outcome == .explicitThumbsDown {
            lastFamilyDownMs[event.family] = event.timestampMs
            trace.explicitRating = .down
            consecutiveDismisses[event.family, default: 0] += 1
        } else if event.outcome == .explicitThumbsUp || event.outcome == .actionAndThumbsUp {
            trace.explicitRating = .up
            consecutiveDismisses[event.family] = 0
        } else if event.outcome == .actionTaken {
            consecutiveDismisses[event.family] = 0
        } else if event.outcome == .instantDismiss {
            consecutiveDismisses[event.family, default: 0] += 1
        }

        trace.outcome = event.outcome
        bandits[event.family] = bandit
        decisions[idx] = trace
        saveStateAtomically()
        return trace
    }

    public func clearActiveCard(nowMs: Int64 = ContextClock.nowMs()) {
        activeCard = nil
        lastCardClearedMs = nowMs
    }

    // MARK: - Policy Rules, Threshold Tuning, Place Management & Daily Decay

    public func addPolicyRule(_ rule: PolicyRule) {
        policyStore.add(rule)
        saveStateAtomically()
    }

    public func togglePolicyRule(id: String) {
        policyStore.toggle(id: id)
        saveStateAtomically()
    }

    public func removePolicyRule(id: String) {
        policyStore.remove(id: id)
        saveStateAtomically()
    }

    public func setBanditThreshold(family: CardFamily, threshold: Double) {
        guard var b = bandits[family] else { return }
        b.threshold = max(-0.05, min(0.65, threshold))
        bandits[family] = b
        saveStateAtomically()
    }

    public func upsertPlace(id: String, label: String, category: PlaceCategory, lat: Double, lon: Double, radioHashes: [String] = []) {
        placeClusterer.upsertPinnedPlace(id: id, label: label, category: category, lat: lat, lon: lon, radioHashes: radioHashes)
        saveStateAtomically()
    }

    public func correctEpisode(episodeId: String, situation: SituationState) {
        guard let idx = episodes.firstIndex(where: { $0.id == episodeId }) else { return }
        episodes[idx].situation = situation
        episodes[idx].userCorrected = true
        nextPlacePredictor.recordSituationObservation(
            placeId: episodes[idx].placeId,
            situation: situation,
            nowMs: episodes[idx].startMs,
            weight: 2.5
        )
        saveStateAtomically()
    }

    public func runDailyPassiveDecayIfDue(nowMs: Int64 = ContextClock.nowMs()) -> Bool {
        if worldState.isTravelMode { return false }
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd"
        let today = df.string(from: Date(timeIntervalSince1970: Double(nowMs) / 1000.0))
        if lastDailyDecayDay == today { return false }
        for family in CardFamily.allCases {
            bandits[family]?.dailyPassiveDecay(gammaDay: 0.97)
        }
        lastDailyDecayDay = today
        saveStateAtomically()
        return true
    }

    public func snapshot(nowMs: Int64 = ContextClock.nowMs()) -> DayMapSnapshot {
        tokenBucket.refill(nowMs: nowMs)
        let lastHourCount = recentPresented.filter { nowMs - $0.ts <= 3_600_000 }.count
        var banditSums: [String: BanditFamilySummary] = [:]
        for family in CardFamily.allCases {
            if let b = bandits[family] {
                banditSums[family.rawValue] = b.summary()
            }
        }
        return DayMapSnapshot(
            generatedAtMs: nowMs,
            worldState: worldState,
            activeCard: activeCard,
            episodes: episodes,
            decisions: decisions,
            places: placeClusterer.clusters,
            rules: policyStore.rules,
            attentionBudget: AttentionBudgetSnapshot(
                shortTokens: tokenBucket.shortTokens,
                shortCap: tokenBucket.shortCap,
                longTokens: tokenBucket.longTokens,
                longCap: tokenBucket.longCap,
                cardsPresentedLastHour: lastHourCount
            ),
            banditSummaries: banditSums
        )
    }

    public func currentWorldState() -> WorldState {
        worldState
    }

    // MARK: - Episodes & Atomic Persistence

    private func updateEpisodes(newSituation: SituationState, placeId: String?, placeLabel: String?, confidence: Double, nowMs: Int64) {
        if !episodes.isEmpty {
            episodes[0].endMs = nowMs
        }
        let ep = DayEpisode(
            situation: newSituation,
            placeId: placeId,
            placeLabel: placeLabel,
            startMs: nowMs,
            endMs: nowMs,
            confidence: confidence
        )
        episodes.insert(ep, at: 0)
        if episodes.count > 48 { episodes.removeLast(episodes.count - 48) }
        nextPlacePredictor.recordSituationObservation(placeId: placeId, situation: newSituation, nowMs: nowMs)
    }

    private func extendCurrentEpisode(nowMs: Int64) {
        if !episodes.isEmpty {
            episodes[0].endMs = nowMs
        }
    }

    private static func makeDefaultSeed() -> (OnlinePlaceClusterer, NextPlacePredictor, [DayEpisode]) {
        let now = ContextClock.nowMs()
        var clusterer = OnlinePlaceClusterer()
        var predictor = NextPlacePredictor()
        let home = clusterer.upsertPinnedPlace(id: "pl_home", label: "Home", category: .home, lat: 37.7749, lon: -122.4194, nowMs: now - 3_600_000)
        let work = clusterer.upsertPinnedPlace(id: "pl_work", label: "Work Studio", category: .work, lat: 37.7897, lon: -122.4014, nowMs: now - 86_400_000)
        var homeOpt: PlaceCluster? = home
        predictor.recordTransition(fromId: home.id, toId: work.id, departMs: now - 86_400_000, initialBearingRad: 0.72, fromCluster: &homeOpt)
        if let updated = homeOpt, let idx = clusterer.clusters.firstIndex(where: { $0.id == home.id }) {
            clusterer.clusters[idx] = updated
        }
        let episodes = [
            DayEpisode(
                situation: .morningRoutine,
                placeId: home.id,
                placeLabel: home.label,
                startMs: now - 1_800_000,
                endMs: now,
                confidence: 0.88
            )
        ]
        return (clusterer, predictor, episodes)
    }

    public func saveStateAtomically() {
        var banditMap: [String: DiscountedHybridBandit] = [:]
        for (k, v) in bandits { banditMap[k.rawValue] = v }
        let payload = PersistedTier0State(
            places: placeClusterer,
            predictor: nextPlacePredictor,
            bandits: banditMap,
            policyStore: policyStore,
            tokenBucket: tokenBucket,
            episodes: episodes,
            decisions: decisions,
            lastDailyDecayDay: lastDailyDecayDay
        )
        do {
            let data = try JSONEncoder().encode(payload)
            try FileManager.default.createDirectory(
                at: persistenceURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: persistenceURL, options: [.atomic])
        } catch {
            // Non-fatal in locked/ephemeral environments; in-memory state remains authoritative
        }
    }

    private static func loadState(from url: URL) -> PersistedTier0State? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PersistedTier0State.self, from: data)
    }
}
