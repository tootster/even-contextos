import CryptoKit
import EventKit
import Foundation
import HealthKit
import Network
import UIKit

// MARK: - EventKit Calendar & Reminders Sensor (Public API Only — Zero Private travelTime KVC)

public actor EventKitCalendarSensor {
    private let eventStore = EKEventStore()
    private static let placeholderTitles: Set<String> = [
        "focus", "focus time", "hold", "lunch", "busy", "ooo", "out of office", "block", "do not book"
    ]

    public init() {}

    public func requestAccess() async -> (eventsGranted: Bool, remindersGranted: Bool) {
        let events = (try? await eventStore.requestFullAccessToEvents()) ?? false
        let reminders = (try? await eventStore.requestFullAccessToReminders()) ?? false
        return (events, reminders)
    }

    public func fetchUpcomingEventsEnvelope(hoursAhead: Double = 24.0) -> SignalEnvelope<CalendarEventsPayload>? {
        let status = EKEventStore.authorizationStatus(for: .event)
        guard status == .fullAccess else { return nil }

        let now = Date()
        let end = now.addingTimeInterval(hoursAhead * 3600.0)
        let predicate = eventStore.predicateForEvents(withStart: now.addingTimeInterval(-3600), end: end, calendars: nil)
        let rawEvents = eventStore.events(matching: predicate)

        let items: [CalendarEventItem] = rawEvents.compactMap { ev in
            guard !ev.isAllDay else { return nil }
            guard ev.status != .canceled else { return nil }
            guard ev.availability != .free else { return nil }

            let title = (ev.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if Self.placeholderTitles.contains(title.lowercased()) { return nil }

            let selfAttendee = ev.attendees?.first(where: { $0.isCurrentUser })
            if selfAttendee?.participantStatus == .declined { return nil }

            let selfResp: CalendarEventItem.SelfResponse = {
                switch selfAttendee?.participantStatus {
                case .accepted: return .accepted
                case .declined: return .declined
                case .tentative: return .tentative
                default: return .pending
                }
            }()

            let evStatus: CalendarEventItem.EventStatus = {
                switch ev.status {
                case .confirmed: return .confirmed
                case .tentative: return .tentative
                case .canceled: return .canceled
                default: return .confirmed
                }
            }()

            let avail: CalendarEventItem.Availability = {
                switch ev.availability {
                case .free: return .free
                case .tentative: return .tentative
                default: return .busy
                }
            }()

            let attendeeNames = (ev.attendees ?? []).compactMap { $0.name ?? $0.url.absoluteString }
            let organizerHost = ev.organizer?.url.absoluteString.split(separator: "@").last.map(String.init)
            let isExternal = (ev.attendees ?? []).contains { att in
                guard let orgHost = organizerHost,
                      let attHost = att.url.absoluteString.split(separator: "@").last else { return false }
                return attHost.caseInsensitiveCompare(orgHost) != .orderedSame
            }

            let confUrl = Self.extractConferenceURL(url: ev.url, notes: ev.notes, location: ev.location)
            // Public EventKit only: use structuredLocation.geoLocation — NEVER private value(forKey: "travelTime")!
            let geo = ev.structuredLocation?.geoLocation

            return CalendarEventItem(
                id: ev.eventIdentifier ?? UUID().uuidString,
                title: title.isEmpty ? "Untitled Event" : title,
                startMs: Int64(ev.startDate.timeIntervalSince1970 * 1000.0),
                endMs: Int64(ev.endDate.timeIntervalSince1970 * 1000.0),
                isAllDay: ev.isAllDay,
                status: evStatus,
                selfResponse: selfResp,
                availability: avail,
                attendees: attendeeNames,
                isExternal: isExternal,
                isOrganizedByUser: ev.organizer?.isCurrentUser,
                isRecurring: ev.hasRecurrenceRules,
                locationText: ev.structuredLocation?.title ?? ev.location,
                lat: geo?.coordinate.latitude,
                lon: geo?.coordinate.longitude,
                conferenceUrl: confUrl
            )
        }
        .sorted { $0.startMs < $1.startMs }

        return SignalEnvelope(
            source: .calendarEvents,
            rawConfidence: 0.96,
            payload: CalendarEventsPayload(events: items)
        )
    }

    public static func extractConferenceURL(url: URL?, notes: String?, location: String?) -> String? {
        let candidates = [url?.absoluteString, location, notes].compactMap { $0 }.joined(separator: "\n")
        let patterns = [
            #"https://[a-zA-Z0-9.-]*zoom\.us/[^\s<>"]+"#,
            #"https://meet\.google\.com/[a-zA-Z0-9-]+"#,
            #"https://teams\.microsoft\.com/l/meetup-join/[^\s<>"]+"#,
            #"https://[a-zA-Z0-9.-]*webex\.com/[^\s<>"]+"#
        ]
        for pattern in patterns {
            if let range = candidates.range(of: pattern, options: .regularExpression) {
                return String(candidates[range])
            }
        }
        return nil
    }
}

// MARK: - HealthKit Even R1 Ring Biometrics Sensor (Strictly Unlocked-DB Protected!)

public actor HealthKitR1Sensor {
    private let store = HKHealthStore()
    public private(set) var lastSyncNote: String = "Awaiting unlock sync"

    public init() {}

    public func requestAuthorization() async -> Bool {
        guard HKHealthStore.isHealthDataAvailable() else {
            lastSyncNote = "HealthKit unavailable on this device"
            return false
        }
        var readTypes = Set<HKObjectType>()
        if let hr = HKQuantityType.quantityType(forIdentifier: .heartRate) { readTypes.insert(hr) }
        if let hrv = HKQuantityType.quantityType(forIdentifier: .heartRateVariabilitySDNN) { readTypes.insert(hrv) }
        if let spo2 = HKQuantityType.quantityType(forIdentifier: .oxygenSaturation) { readTypes.insert(spo2) }
        if let steps = HKQuantityType.quantityType(forIdentifier: .stepCount) { readTypes.insert(steps) }
        if let sleep = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) { readTypes.insert(sleep) }

        do {
            try await store.requestAuthorization(toShare: [], read: readTypes)
            return true
        } catch {
            lastSyncNote = "HealthKit auth skipped: \(error.localizedDescription)"
            return false
        }
    }

    /// Reads Even R1 Ring synced HR/HRV/SpO2/sleep/steps strictly when protected data is unlocked!
    /// Forensic Hard Wall: HealthKit throws HKError.errorDatabaseInaccessible while phone is locked.
    public func syncR1BiometricsIfUnlocked() async -> SignalEnvelope<RingBiometricsPayload>? {
        guard HKHealthStore.isHealthDataAvailable() else { return nil }
        let unlocked = await MainActor.run { UIApplication.shared.isProtectedDataAvailable }
        guard unlocked else {
            lastSyncNote = "Deferred: iPhone locked (HealthKit DB encrypted)"
            return nil
        }

        do {
            let hr = try await latestQuantity(.heartRate, unit: HKUnit.count().unitDivided(by: .minute()))
            let hrv = try await latestQuantity(.heartRateVariabilitySDNN, unit: HKUnit.secondUnit(with: .milli))
            let spo2Raw = try await latestQuantity(.oxygenSaturation, unit: HKUnit.percent())
            let spo2 = spo2Raw.map { $0 * 100.0 }
            let steps = try await todayStepCount()
            let sleepStage = try await latestSleepStage()

            let readiness: Double? = {
                guard let hrv else { return nil }
                return max(0.0, min(100.0, 40.0 + hrv * 0.75))
            }()

            lastSyncNote = "Synced R1/HealthKit at \(DateFormatter.localizedString(from: Date(), dateStyle: .none, timeStyle: .short))"
            let payload = RingBiometricsPayload(
                heartRateBpm: hr,
                hrMaxBpm: nil,
                hrvMs: hrv,
                spo2Pct: spo2,
                sleepStage: sleepStage,
                stepsToday: steps,
                readinessScore: readiness
            )
            return SignalEnvelope(source: .ringBiometrics, rawConfidence: 0.90, payload: payload)
        } catch let hkError as HKError where hkError.code == .errorDatabaseInaccessible {
            lastSyncNote = "Deferred: HealthKit database inaccessible while locked"
            return nil
        } catch {
            lastSyncNote = "HealthKit sync error: \(error.localizedDescription)"
            return nil
        }
    }

    private func latestQuantity(_ id: HKQuantityTypeIdentifier, unit: HKUnit) async throws -> Double? {
        guard let qType = HKQuantityType.quantityType(forIdentifier: id) else { return nil }
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.quantitySample(type: qType)],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)],
            limit: 1
        )
        let samples = try await descriptor.result(for: store)
        return samples.first?.quantity.doubleValue(for: unit)
    }

    private func todayStepCount() async throws -> Int? {
        guard let stepType = HKQuantityType.quantityType(forIdentifier: .stepCount) else { return nil }
        let startOfDay = Calendar.current.startOfDay(for: Date())
        let predicate = HKQuery.predicateForSamples(withStart: startOfDay, end: Date(), options: .strictStartDate)
        let descriptor = HKStatisticsQueryDescriptor(
            predicate: .quantitySample(type: stepType, predicate: predicate),
            options: .cumulativeSum
        )
        let stats = try await descriptor.result(for: store)
        return stats?.sumQuantity().map { Int($0.doubleValue(for: .count())) }
    }

    private func latestSleepStage() async throws -> RingBiometricsPayload.SleepStage? {
        guard let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.categorySample(type: sleepType)],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)],
            limit: 1
        )
        let samples = try await descriptor.result(for: store)
        guard let first = samples.first else { return nil }
        switch first.value {
        case HKCategoryValueSleepAnalysis.awake.rawValue: return .awake
        case HKCategoryValueSleepAnalysis.asleepREM.rawValue: return .rem
        case HKCategoryValueSleepAnalysis.asleepCore.rawValue: return .core
        case HKCategoryValueSleepAnalysis.asleepDeep.rawValue: return .deep
        default: return .unknown
        }
    }
}

// MARK: - NWPathMonitor Instant Wi-Fi <-> Cellular Doorway Detector

public final class NetworkDoorwayMonitor: @unchecked Sendable {
    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "com.contextos.nwpath")
    private var lastIsWifi: Bool?
    private var onTransition: (@Sendable (AnySignalEnvelope) async -> Void)?

    public init() {}

    public func start(onSignal: @escaping @Sendable (AnySignalEnvelope) async -> Void) {
        self.onTransition = onSignal
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let isWifi = path.usesInterfaceType(.wifi) && path.status == .satisfied
            guard self.lastIsWifi == nil || self.lastIsWifi != isWifi else { return }
            self.lastIsWifi = isWifi
            let env = SignalEnvelope(
                source: .netAmbientSig,
                rawConfidence: 0.93,
                payload: AmbientSigPayload(wifiConnected: isWifi, radioHashes: [])
            ).erased()
            Task { await self.onTransition?(env) }
        }
        monitor.start(queue: queue)
    }

    public func stop() {
        monitor.cancel()
    }
}

// MARK: - Open-Meteo 15-Min Geohash-Cached Weather Client (<100 calls/day)

public actor OpenMeteoWeatherClient {
    private struct CacheEntry {
        let fetchedAtMs: Int64
        let payload: WeatherPayload
    }

    private var cache: [String: CacheEntry] = [:]
    private let cacheTtlMs: Int64 = 15 * 60 * 1000

    public init() {}

    public static func geohashKey(lat: Double, lon: Double) -> String {
        // ~2km spatial cell quantization -> drastically reduces Open-Meteo calls
        let latBucket = Int((lat * 50.0).rounded())
        let lonBucket = Int((lon * 50.0).rounded())
        return "\(latBucket)_\(lonBucket)"
    }

    public func fetchWeather(lat: Double, lon: Double, nowMs: Int64 = ContextClock.nowMs()) async -> SignalEnvelope<WeatherPayload>? {
        let key = Self.geohashKey(lat: lat, lon: lon)
        if let entry = cache[key], nowMs - entry.fetchedAtMs < cacheTtlMs {
            return SignalEnvelope(source: .envWeather, observedAtMs: entry.fetchedAtMs, receivedAtMs: nowMs, rawConfidence: 0.92, payload: entry.payload)
        }

        var comps = URLComponents(string: "https://api.open-meteo.com/v1/forecast")
        comps?.queryItems = [
            URLQueryItem(name: "latitude", value: String(format: "%.4f", lat)),
            URLQueryItem(name: "longitude", value: String(format: "%.4f", lon)),
            URLQueryItem(name: "current", value: "temperature_2m,precipitation,weather_code"),
            URLQueryItem(name: "minutely_15", value: "precipitation"),
            URLQueryItem(name: "forecast_days", value: "1")
        ]
        guard let url = comps?.url else { return nil }

        do {
            var req = URLRequest(url: url)
            req.timeoutInterval = 10
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                return nil
            }
            struct OpenMeteoWire: Decodable {
                struct Current: Decodable {
                    let temperature_2m: Double
                    let precipitation: Double
                    let weather_code: Int
                }
                struct Minutely15: Decodable {
                    let precipitation: [Double]
                }
                let current: Current
                let minutely_15: Minutely15?
            }
            let wire = try JSONDecoder().decode(OpenMeteoWire.self, from: data)
            let curPrecip = wire.current.precipitation
            let next15 = wire.minutely_15?.precipitation.prefix(4).max() ?? curPrecip
            let delta = next15 - curPrecip
            let rainInMin: Int? = {
                guard let series = wire.minutely_15?.precipitation else { return nil }
                for (idx, mm) in series.prefix(4).enumerated() where mm >= 0.4 {
                    return idx * 15
                }
                return nil
            }()

            let payload = WeatherPayload(
                tempC: wire.current.temperature_2m,
                condition: Self.describeWeatherCode(wire.current.weather_code),
                precipMmPerHr: curPrecip,
                precipNext15mMmPerHr: next15,
                precipDeltaMmPerHr: delta,
                rainStartsInMin: rainInMin
            )
            cache[key] = CacheEntry(fetchedAtMs: nowMs, payload: payload)
            return SignalEnvelope(source: .envWeather, observedAtMs: nowMs, receivedAtMs: nowMs, rawConfidence: 0.92, payload: payload)
        } catch {
            return nil
        }
    }

    public static func describeWeatherCode(_ code: Int) -> String {
        switch code {
        case 0: return "Clear"
        case 1...3: return "Partly Cloudy"
        case 45, 48: return "Fog"
        case 51...57: return "Drizzle"
        case 61...67: return "Rain"
        case 71...77: return "Snow"
        case 80...82: return "Showers"
        case 95...99: return "Thunderstorm"
        default: return "Cloudy"
        }
    }
}

// MARK: - Privacy-Preserving Salted Radio Hash Helper

public enum RadioFingerprintHasher {
    public static func saltedHash(ssidOrName: String) -> String {
        let input = "contextos-local-salt::\(ssidOrName.lowercased().trimmingCharacters(in: .whitespacesAndNewlines))"
        let digest = SHA256.hash(data: Data(input.utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }
}
