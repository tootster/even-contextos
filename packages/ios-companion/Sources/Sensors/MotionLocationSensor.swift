import CoreLocation
import CoreMotion
import Foundation
import MapKit

// MARK: - Compact Sendable Walking Navigation Step

public struct WalkingManeuverStep: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let instructions: String
    public let distanceM: Double
    public let targetLat: Double
    public let targetLon: Double
}

public struct ActiveWalkingRoute: Sendable, Equatable {
    public let destinationLabel: String
    public let destinationLat: Double
    public let destinationLon: Double
    public let totalDistanceM: Double
    public let expectedTravelTimeSec: Double
    public let steps: [WalkingManeuverStep]
    public var currentStepIndex: Int
    public let fetchedAtMs: Int64

    public var currentStep: WalkingManeuverStep? {
        guard currentStepIndex >= 0, currentStepIndex < steps.count else { return nil }
        return steps[currentStepIndex]
    }
}

public struct NavigationHUDUpdate: Sendable, Equatable {
    public let destinationLabel: String
    public let instruction: String
    public let distanceToTurnM: Int
    public let remainingEtaMin: Int
}

// MARK: - MapKit 50 req / 60s Sliding-Window Rate Limiter

public actor MapKitDirectionsGovernor {
    private var requestTimestampsMs: [Int64] = []
    private let maxRequestsPerMinute = 45 // Safety margin below Apple's hard 50 req/60s GEOErrorDomain -3 wall
    private var lastRerouteMs: Int64 = 0

    public init() {}

    public func canFetchRoute(nowMs: Int64 = ContextClock.nowMs(), isReroute: Bool = false) -> Bool {
        requestTimestampsMs.removeAll { nowMs - $0 >= 60_000 }
        if requestTimestampsMs.count >= maxRequestsPerMinute { return false }
        if isReroute && nowMs - lastRerouteMs < 15_000 { return false }
        return true
    }

    public func fetchWalkingRoute(
        from origin: CLLocationCoordinate2D,
        to destination: CLLocationCoordinate2D,
        destinationLabel: String,
        isReroute: Bool = false
    ) async -> ActiveWalkingRoute? {
        let now = ContextClock.nowMs()
        guard canFetchRoute(nowMs: now, isReroute: isReroute) else { return nil }
        requestTimestampsMs.append(now)
        if isReroute { lastRerouteMs = now }

        let request = MKDirections.Request()
        request.source = MKMapItem(location: CLLocation(latitude: origin.latitude, longitude: origin.longitude), address: nil)
        request.destination = MKMapItem(location: CLLocation(latitude: destination.latitude, longitude: destination.longitude), address: nil)
        request.transportType = .walking
        request.requestsAlternateRoutes = false

        let directions = MKDirections(request: request)
        do {
            let response = try await directions.calculate()
            guard let route = response.routes.first else { return nil }
            let steps: [WalkingManeuverStep] = route.steps.enumerated().compactMap { idx, step in
                let coordCount = step.polyline.pointCount
                let coord: CLLocationCoordinate2D
                if coordCount > 0 {
                    var coords = [CLLocationCoordinate2D](repeating: CLLocationCoordinate2D(), count: coordCount)
                    step.polyline.getCoordinates(&coords, range: NSRange(location: 0, length: coordCount))
                    coord = coords.last ?? destination
                } else {
                    coord = destination
                }
                let text = step.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
                return WalkingManeuverStep(
                    id: "step_\(idx)",
                    instructions: text.isEmpty ? "Continue ahead" : text,
                    distanceM: step.distance,
                    targetLat: coord.latitude,
                    targetLon: coord.longitude
                )
            }
            return ActiveWalkingRoute(
                destinationLabel: destinationLabel,
                destinationLat: destination.latitude,
                destinationLon: destination.longitude,
                totalDistanceM: route.distance,
                expectedTravelTimeSec: route.expectedTravelTime,
                steps: steps,
                currentStepIndex: 0,
                fetchedAtMs: now
            )
        } catch {
            return nil
        }
    }

    public func remainingQuota(nowMs: Int64 = ContextClock.nowMs()) -> Int {
        requestTimestampsMs.removeAll { nowMs - $0 >= 60_000 }
        return max(0, maxRequestsPerMinute - requestTimestampsMs.count)
    }
}

// MARK: - CoreMotion + CoreLocation + Adaptive Accuracy + Local Polyline Tracker

@MainActor
public final class MotionLocationSensor: NSObject {
    public typealias SignalSink = @Sendable (AnySignalEnvelope) async -> Void
    public typealias NavHUDHandler = @MainActor (NavigationHUDUpdate) -> Void

    private let locationManager = CLLocationManager()
    private let activityManager = CMMotionActivityManager()
    private let pedometer = CMPedometer()
    private let altimeter = CMAltimeter()
    private let motionQueue: OperationQueue = {
        let q = OperationQueue()
        q.name = "com.contextos.motion"
        q.maxConcurrentOperationCount = 1
        return q
    }()

    public let directionsGovernor = MapKitDirectionsGovernor()

    private var signalSink: SignalSink?
    private var navHUDHandler: NavHUDHandler?
    private var isWalkingAccuracyMode = false
    private var lastLocation: CLLocation?
    private var activeRoute: ActiveWalkingRoute?
    private var altitudeSamples: [(tsMs: Int64, relAltM: Double)] = []
    public private(set) var isRunning = false
    public private(set) var authorizationStatus: CLAuthorizationStatus = .notDetermined

    public override init() {
        super.init()
        locationManager.delegate = self
        locationManager.activityType = .otherNavigation
        locationManager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        locationManager.distanceFilter = 500
        authorizationStatus = locationManager.authorizationStatus
    }

    public func configure(signalSink: @escaping SignalSink, navHUDHandler: NavHUDHandler? = nil) {
        self.signalSink = signalSink
        self.navHUDHandler = navHUDHandler
    }

    public func requestPermissions() {
        locationManager.requestAlwaysAuthorization()
    }

    public func start() {
        guard !isRunning else { return }
        isRunning = true

        // 1. CoreLocation Always-On Wakeup Net + Adaptive Accuracy
        configureBackgroundLocationIfAuthorized()
        locationManager.startMonitoringVisits()
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
            locationManager.startMonitoringSignificantLocationChanges()
        }
        locationManager.startUpdatingLocation()

        // 2. CoreMotion Activity Updates (live while awake)
        if CMMotionActivityManager.isActivityAvailable() {
            activityManager.startActivityUpdates(to: motionQueue) { [weak self] activity in
                guard let activity else { return }
                let payload = MotionActivityPayload(
                    stationary: activity.stationary,
                    walking: activity.walking,
                    running: activity.running,
                    cycling: activity.cycling,
                    automotive: activity.automotive,
                    unknown: activity.unknown
                )
                let conf: Double
                switch activity.confidence {
                case .high: conf = 0.95
                case .medium: conf = 0.78
                case .low: conf = 0.55
                @unknown default: conf = 0.60
                }
                let env = SignalEnvelope(source: .motionActivity, rawConfidence: conf, payload: payload).erased()
                let isMoving = activity.walking || activity.running || activity.cycling || activity.automotive
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.setAdaptiveAccuracy(walkingOrMoving: isMoving)
                    await self.signalSink?(env)
                }
            }
        }

        // 3. CMPedometer live cadence/steps
        if CMPedometer.isStepCountingAvailable() {
            pedometer.startUpdates(from: Date()) { [weak self] data, _ in
                guard let data else { return }
                let cadence = data.currentCadence?.doubleValue ?? 0.0
                let payload = PedometerPayload(
                    cadenceStepsPerSec: cadence,
                    stepsDelta: data.numberOfSteps.intValue,
                    distanceM: data.distance?.doubleValue,
                    floorsAscended: data.floorsAscended?.intValue,
                    floorsDescended: data.floorsDescended?.intValue
                )
                let env = SignalEnvelope(source: .motionPedometer, rawConfidence: 0.96, payload: payload).erased()
                Task { @MainActor [weak self] in
                    await self?.signalSink?(env)
                }
            }
        }

        // 4. CMAltimeter for EC-18 elevator / vertical transit guard (|Δz| > 3.5m in <8s)
        if CMAltimeter.isRelativeAltitudeAvailable() {
            altimeter.startRelativeAltitudeUpdates(to: motionQueue) { [weak self] data, _ in
                guard let data else { return }
                let relAlt = data.relativeAltitude.doubleValue
                let nowMs = ContextClock.nowMs()
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.handleAltitudeSample(relAltM: relAlt, nowMs: nowMs)
                }
            }
        }
    }

    public func stop() {
        isRunning = false
        locationManager.stopUpdatingLocation()
        locationManager.stopMonitoringVisits()
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
            locationManager.stopMonitoringSignificantLocationChanges()
        }
        activityManager.stopActivityUpdates()
        pedometer.stopUpdates()
        altimeter.stopRelativeAltitudeUpdates()
    }

    /// Adaptive Accuracy: ThreeKilometers stationary -> Best walking (pausesLocationUpdatesAutomatically = false).
    public func setAdaptiveAccuracy(walkingOrMoving: Bool) {
        guard walkingOrMoving != isWalkingAccuracyMode else { return }
        isWalkingAccuracyMode = walkingOrMoving
        if walkingOrMoving {
            locationManager.desiredAccuracy = kCLLocationAccuracyBest
            locationManager.distanceFilter = 10
        } else {
            locationManager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
            locationManager.distanceFilter = 500
        }
    }

    public func startWalkingNavigation(toLat lat: Double, lon: Double, label: String) async -> ActiveWalkingRoute? {
        let origin = lastLocation?.coordinate ?? CLLocationCoordinate2D(latitude: 37.7749, longitude: -122.4194)
        let dest = CLLocationCoordinate2D(latitude: lat, longitude: lon)
        setAdaptiveAccuracy(walkingOrMoving: true)
        guard let route = await directionsGovernor.fetchWalkingRoute(from: origin, to: dest, destinationLabel: label) else {
            return nil
        }
        activeRoute = route
        if let first = route.currentStep {
            navHUDHandler?(NavigationHUDUpdate(
                destinationLabel: route.destinationLabel,
                instruction: first.instructions,
                distanceToTurnM: Int(first.distanceM.rounded()),
                remainingEtaMin: max(1, Int((route.expectedTravelTimeSec / 60.0).rounded()))
            ))
        }
        return route
    }

    public func cancelWalkingNavigation() {
        activeRoute = nil
    }

    private func configureBackgroundLocationIfAuthorized() {
        let status = locationManager.authorizationStatus
        authorizationStatus = status
        if status == .authorizedAlways {
            locationManager.allowsBackgroundLocationUpdates = true
            locationManager.pausesLocationUpdatesAutomatically = false
            locationManager.showsBackgroundLocationIndicator = false
        }
    }

    private func handleAltitudeSample(relAltM: Double, nowMs: Int64) {
        altitudeSamples.append((nowMs, relAltM))
        altitudeSamples.removeAll { nowMs - $0.tsMs > 8_000 }
        guard let oldest = altitudeSamples.first else { return }
        let delta8s = relAltM - oldest.relAltM
        let env = SignalEnvelope(
            source: .motionAltimeter,
            observedAtMs: nowMs,
            rawConfidence: 0.94,
            payload: AltimeterPayload(relativeAltitudeM: relAltM, deltaMeters8s: delta8s)
        ).erased()
        Task { await signalSink?(env) }
    }

    private func updateLocalNavigationProgress(location: CLLocation) {
        guard var route = activeRoute, let step = route.currentStep else { return }
        let distToStep = GeoMath.haversineMeters(
            lat1: location.coordinate.latitude,
            lon1: location.coordinate.longitude,
            lat2: step.targetLat,
            lon2: step.targetLon
        )
        let distToDest = GeoMath.haversineMeters(
            lat1: location.coordinate.latitude,
            lon1: location.coordinate.longitude,
            lat2: route.destinationLat,
            lon2: route.destinationLon
        )

        // Advance step locally when within 18m
        if distToStep < 18.0 && route.currentStepIndex + 1 < route.steps.count {
            route.currentStepIndex += 1
            activeRoute = route
        }

        // Off-route check (> 40m deviation from expected step distance) -> debounced reroute
        if distToStep > max(40.0, step.distanceM + 45.0) {
            let destCoord = CLLocationCoordinate2D(latitude: route.destinationLat, longitude: route.destinationLon)
            let label = route.destinationLabel
            Task { [weak self] in
                guard let self else { return }
                if let refreshed = await self.directionsGovernor.fetchWalkingRoute(
                    from: location.coordinate,
                    to: destCoord,
                    destinationLabel: label,
                    isReroute: true
                ) {
                    self.activeRoute = refreshed
                }
            }
        }

        if let activeStep = route.currentStep {
            let speed = max(1.1, location.speed > 0.3 ? location.speed : 1.35)
            let etaMin = max(1, Int((distToDest / speed / 60.0).rounded()))
            navHUDHandler?(NavigationHUDUpdate(
                destinationLabel: route.destinationLabel,
                instruction: activeStep.instructions,
                distanceToTurnM: Int(distToStep.rounded()),
                remainingEtaMin: etaMin
            ))
        }
    }
}

// MARK: - CLLocationManagerDelegate

extension MotionLocationSensor: CLLocationManagerDelegate {
    nonisolated public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor [weak self] in
            self?.configureBackgroundLocationIfAuthorized()
        }
    }

    nonisolated public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        let obsMs = Int64(loc.timestamp.timeIntervalSince1970 * 1000.0)
        let nowMs = ContextClock.nowMs()
        let speed = loc.speed >= 0 ? loc.speed : nil
        let course = (loc.course >= 0 && (loc.speed >= 0.8)) ? loc.course : nil

        let gpsEnv = SignalEnvelope(
            source: .locGps,
            observedAtMs: obsMs,
            receivedAtMs: nowMs,
            rawConfidence: loc.horizontalAccuracy <= 25 ? 0.95 : 0.72,
            payload: GpsPayload(
                lat: loc.coordinate.latitude,
                lon: loc.coordinate.longitude,
                horizontalAccuracyM: max(0, loc.horizontalAccuracy),
                speedMps: speed,
                courseDeg: course
            )
        ).erased()

        Task { @MainActor [weak self] in
            guard let self else { return }
            let prev = self.lastLocation
            self.lastLocation = loc
            await self.signalSink?(gpsEnv)

            if let course, let prev {
                let disp = loc.distance(from: prev)
                if disp >= 5.0 {
                    let headingEnv = SignalEnvelope(
                        source: .locHeading,
                        observedAtMs: obsMs,
                        receivedAtMs: nowMs,
                        rawConfidence: 0.85,
                        payload: HeadingPayload(headingDeg: course, displacementM: disp)
                    ).erased()
                    await self.signalSink?(headingEnv)
                }
            }
            self.updateLocalNavigationProgress(location: loc)
        }
    }

    nonisolated public func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        let arrivalMs = visit.arrivalDate == .distantPast
            ? ContextClock.nowMs() - 600_000
            : Int64(visit.arrivalDate.timeIntervalSince1970 * 1000.0)
        let departureMs: Int64? = visit.departureDate == .distantFuture
            ? nil
            : Int64(visit.departureDate.timeIntervalSince1970 * 1000.0)

        let env = SignalEnvelope(
            source: .locVisit,
            rawConfidence: 0.95,
            payload: VisitPayload(
                lat: visit.coordinate.latitude,
                lon: visit.coordinate.longitude,
                horizontalAccuracyM: max(5, visit.horizontalAccuracy),
                arrivalMs: arrivalMs,
                departureMs: departureMs
            )
        ).erased()

        Task { @MainActor [weak self] in
            await self?.signalSink?(env)
        }
    }
}
