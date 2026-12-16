import Foundation
import UIKit
#if canImport(FoundationModels)
import FoundationModels
#endif

// MARK: - Tier-1 Output DTOs (Sendable across isolation boundaries)

public struct MeetingBriefResult: Sendable, Equatable {
    public let headline: String
    public let oneLineBrief: String
    public let suggestedAction: String
    public let usedFoundationModels: Bool
}

public struct ParsedRuleDraft: Sendable, Equatable {
    public let rule: PolicyRule
    public let usedFoundationModels: Bool
    public let explanation: String
}

public struct DictationCleanupResult: Sendable, Equatable {
    public let cleanedText: String
    public let intentTag: String
    public let usedFoundationModels: Bool
}

public struct Tier1AvailabilitySnapshot: Sendable, Equatable {
    public let available: Bool
    public let statusDescription: String
    public let thermalStateLabel: String
    public let isForegroundActive: Bool
}

// MARK: - iOS 26 FoundationModels @Generable Schemas

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable(description: "Ultra-concise Even G2 smart-glasses meeting prep card.")
struct MeetingBriefCard {
    @Guide(description: "Short HUD headline, max 28 characters, plain ASCII.")
    var headline: String

    @Guide(description: "One-line actionable meeting brief, max 46 characters.")
    var oneLineBrief: String

    @Guide(description: "Recommended primary single-tap ring action.", .anyOf(["open_meeting_brief", "start_walk_nav", "dismiss"]))
    var suggestedAction: String
}

@available(iOS 26.0, *)
@Generable(description: "Deterministic ContextOS hard policy rule parsed from natural language.")
struct NaturalLanguagePolicyRule {
    @Guide(description: "Hard rule effect.", .anyOf(["NEVER", "ALWAYS"]))
    var effect: String

    @Guide(description: "Target card family or ALL.", .anyOf(["music", "walk_nav", "meeting_prep", "weather_shift", "place_arrival", "commute_eta", "focus_nudge", "voice_ambient", "ALL"]))
    var family: String

    @Guide(description: "Situation scope or ANY.", .anyOf([
        "ANY", "SLEEPING", "MORNING_ROUTINE", "COMMUTING_WALK", "COMMUTING_TRANSIT",
        "DRIVING", "DEEP_WORK", "IN_MEETING", "IN_CONVERSATION", "ERRAND_WALK",
        "WORKOUT", "RELAXING_HOME", "SOCIAL_OUTING", "TRAVELING_NEW_CITY", "TRANSITIONING"
    ]))
    var situation: String

    @Guide(description: "Place category or ANY.", .anyOf(["ANY", "HOME", "WORK", "GYM", "CAFE", "TRANSIT_HUB", "FREQUENT_SPOT", "CUSTOM"]))
    var placeCategory: String

    @Guide(description: "Day type scope or ANY.", .anyOf(["ANY", "WEEKDAY", "WEEKEND"]))
    var dayType: String

    @Guide(description: "Short human-readable rule label, max 44 characters.")
    var summaryLabel: String
}

@available(iOS 26.0, *)
@Generable(description: "Cleaned dictation transcript from Even G2 microphone.")
struct DictationCleanup {
    @Guide(description: "Punctuated, concise cleaned text with filler words removed.")
    var cleanedText: String

    @Guide(description: "Primary user intent category.", .anyOf(["note", "message", "code_prompt", "reminder", "search"]))
    var intentTag: String
}
#endif

// MARK: - Tier-1 Opportunistic On-Device Brain (Foreground + Thermal + Non-Reentrant Guarded)

public actor Tier1FoundationModelsBrain {
    private var isGenerating = false
    private var prewarmed = false
    private var lastFallbackReason: String?

    public init() {}

    public func availabilitySnapshot() async -> Tier1AvailabilitySnapshot {
        let isForeground = await MainActor.run { UIApplication.shared.applicationState == .active }
        let thermal = ProcessInfo.processInfo.thermalState
        let thermalLabel: String = {
            switch thermal {
            case .nominal: return "Nominal"
            case .fair: return "Fair"
            case .serious: return "Serious (Throttled)"
            case .critical: return "Critical (Blocked)"
            @unknown default: return "Unknown"
            }
        }()

        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available:
                let allowed = isForeground && thermal != .serious && thermal != .critical && !ProcessInfo.processInfo.isLowPowerModeEnabled
                return Tier1AvailabilitySnapshot(
                    available: allowed,
                    statusDescription: allowed ? "Apple Intelligence Ready (Tier-1 Active)" : "Guarded (BG / Thermal / Low Power → Tier-0 Fallback)",
                    thermalStateLabel: thermalLabel,
                    isForegroundActive: isForeground
                )
            case .unavailable(let reason):
                let detail: String
                switch reason {
                case .deviceNotEligible:
                    detail = "Device Not Eligible (Needs A17 Pro+) → Tier-0 Active"
                case .appleIntelligenceNotEnabled:
                    detail = "Apple Intelligence Disabled → Tier-0 Active"
                case .modelNotReady:
                    detail = "On-Device Model Downloading → Tier-0 Active"
                @unknown default:
                    detail = "Model Unavailable → Tier-0 Active"
                }
                return Tier1AvailabilitySnapshot(
                    available: false,
                    statusDescription: detail,
                    thermalStateLabel: thermalLabel,
                    isForegroundActive: isForeground
                )
            }
        }
        #endif

        return Tier1AvailabilitySnapshot(
            available: false,
            statusDescription: "FoundationModels Unavailable → Tier-0 Fallback",
            thermalStateLabel: thermalLabel,
            isForegroundActive: isForeground
        )
    }

    public func prewarmIfAllowed() async {
        guard await canInvokeModel() else { return }
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            let session = LanguageModelSession(instructions: "Format ultra-concise Even G2 smart-glasses cards.")
            session.prewarm()
            prewarmed = true
        }
        #endif
    }

    /// Foreground pre-caching hook: pre-digests upcoming calendar events while app is active
    /// so later locked-screen HUD cards render rich briefs with ZERO background LLM calls.
    public func precacheMeetingBriefs(events: [CalendarEventItem]) async -> [String: MeetingBriefResult] {
        var out: [String: MeetingBriefResult] = [:]
        let upcoming = events.prefix(5)
        for event in upcoming {
            let brief = await generateMeetingBrief(for: event)
            out[event.id] = brief
        }
        return out
    }

    public func generateMeetingBrief(for event: CalendarEventItem) async -> MeetingBriefResult {
        let fallback = deterministicMeetingBrief(for: event)
        guard await canInvokeModel(), !isGenerating else { return fallback }

        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            isGenerating = true
            defer { isGenerating = false }

            // Fresh session per card avoids 4,096-token transcript accumulation
            let session = LanguageModelSession(
                instructions: "Summarize calendar meetings into ultra-concise Even G2 smart-glasses HUD cards. No emojis."
            )
            guard !session.isResponding else { return fallback }

            let prompt = """
            Title: \(event.title)
            External: \(event.isExternal)
            Attendees count: \(event.attendees.count)
            Location: \(event.locationText ?? (event.conferenceUrl != nil ? "Video call" : "None"))
            Produce a short HUD headline (<=28 chars) and 1-line brief (<=46 chars).
            """

            do {
                let response = try await session.respond(to: prompt, generating: MeetingBriefCard.self)
                let card = response.content
                return MeetingBriefResult(
                    headline: String(card.headline.prefix(28)),
                    oneLineBrief: String(card.oneLineBrief.prefix(46)),
                    suggestedAction: card.suggestedAction,
                    usedFoundationModels: true
                )
            } catch LanguageModelSession.GenerationError.rateLimited {
                lastFallbackReason = "rateLimited"
                return fallback
            } catch LanguageModelSession.GenerationError.guardrailViolation {
                lastFallbackReason = "guardrailViolation"
                return fallback
            } catch LanguageModelSession.GenerationError.exceededContextWindowSize {
                lastFallbackReason = "exceededContextWindowSize"
                return fallback
            } catch LanguageModelSession.GenerationError.concurrentRequests {
                lastFallbackReason = "concurrentRequests"
                return fallback
            } catch LanguageModelSession.GenerationError.assetsUnavailable {
                lastFallbackReason = "assetsUnavailable"
                return fallback
            } catch LanguageModelSession.GenerationError.refusal {
                lastFallbackReason = "refusal"
                return fallback
            } catch {
                lastFallbackReason = error.localizedDescription
                return fallback
            }
        }
        #endif
        return fallback
    }

    public func parseNaturalLanguageRule(_ text: String) async -> ParsedRuleDraft {
        let fallback = deterministicRuleParse(text)
        guard await canInvokeModel(), !isGenerating else { return fallback }

        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            isGenerating = true
            defer { isGenerating = false }

            let session = LanguageModelSession(
                instructions: "Convert the user's preference into a strict ContextOS PolicyRule with NEVER or ALWAYS."
            )
            guard !session.isResponding else { return fallback }

            do {
                let response = try await session.respond(
                    to: "User preference: \"\(text)\"",
                    generating: NaturalLanguagePolicyRule.self
                )
                let g = response.content
                let rule = PolicyRule(
                    effect: g.effect == "ALWAYS" ? .always : .never,
                    family: g.family,
                    situation: g.situation,
                    placeCategory: g.placeCategory,
                    dayType: g.dayType,
                    label: String(g.summaryLabel.prefix(44)),
                    enabled: true
                )
                return ParsedRuleDraft(
                    rule: rule,
                    usedFoundationModels: true,
                    explanation: "Parsed on-device via iOS 26 FoundationModels"
                )
            } catch LanguageModelSession.GenerationError.rateLimited,
                    LanguageModelSession.GenerationError.guardrailViolation,
                    LanguageModelSession.GenerationError.exceededContextWindowSize,
                    LanguageModelSession.GenerationError.concurrentRequests,
                    LanguageModelSession.GenerationError.assetsUnavailable,
                    LanguageModelSession.GenerationError.refusal {
                return fallback
            } catch {
                return fallback
            }
        }
        #endif
        return fallback
    }

    public func cleanupDictation(_ rawTranscript: String) async -> DictationCleanupResult {
        let fallback = deterministicDictationCleanup(rawTranscript)
        guard !rawTranscript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return fallback }
        guard await canInvokeModel(), !isGenerating else { return fallback }

        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            isGenerating = true
            defer { isGenerating = false }

            let session = LanguageModelSession(
                instructions: "Clean raw voice dictation from smart glasses: fix punctuation, remove filler words (um, uh), preserve meaning."
            )
            guard !session.isResponding else { return fallback }

            do {
                let response = try await session.respond(
                    to: "Raw transcript: \(rawTranscript)",
                    generating: DictationCleanup.self
                )
                return DictationCleanupResult(
                    cleanedText: response.content.cleanedText,
                    intentTag: response.content.intentTag,
                    usedFoundationModels: true
                )
            } catch {
                return fallback
            }
        }
        #endif
        return fallback
    }

    // MARK: - Strict Foreground / Thermal / Availability Guard

    private func canInvokeModel() async -> Bool {
        let isActive = await MainActor.run { UIApplication.shared.applicationState == .active }
        guard isActive else { return false }
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious, thermal != .critical else { return false }
        guard !ProcessInfo.processInfo.isLowPowerModeEnabled else { return false }

        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            if case .available = SystemLanguageModel.default.availability {
                return true
            }
        }
        #endif
        return false
    }

    // MARK: - Deterministic Tier-0 Fallbacks (100% Reliable, Zero Latency, Zero Guardrail Violations)

    public nonisolated func deterministicMeetingBrief(for event: CalendarEventItem) -> MeetingBriefResult {
        let cleanTitle = String(event.title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(28))
        let attendeePart = event.attendees.isEmpty ? "Solo" : "\(event.attendees.count) ppl"
        let placePart: String
        if event.conferenceUrl != nil {
            placePart = "Video link"
        } else if let loc = event.locationText, !loc.isEmpty {
            placePart = String(loc.prefix(20))
        } else {
            placePart = event.isExternal ? "External" : "Internal"
        }
        let detail = String("\(attendeePart) · \(placePart)".prefix(46))
        let action = (event.lat != nil && event.conferenceUrl == nil) ? "start_walk_nav" : "open_meeting_brief"
        return MeetingBriefResult(
            headline: cleanTitle.isEmpty ? "Upcoming Meeting" : cleanTitle,
            oneLineBrief: detail,
            suggestedAction: action,
            usedFoundationModels: false
        )
    }

    public nonisolated func deterministicRuleParse(_ input: String) -> ParsedRuleDraft {
        let lower = input.lowercased()
        let effect: PolicyRule.Effect = (lower.contains("always") || lower.contains("allow")) ? .always : .never

        let family: String = {
            if lower.contains("music") || lower.contains("spotify") || lower.contains("song") { return CardFamily.music.rawValue }
            if lower.contains("walk") || lower.contains("nav") || lower.contains("direction") { return CardFamily.walkNav.rawValue }
            if lower.contains("meeting") || lower.contains("calendar") { return CardFamily.meetingPrep.rawValue }
            if lower.contains("weather") || lower.contains("rain") { return CardFamily.weatherShift.rawValue }
            if lower.contains("arrival") || lower.contains("place") { return CardFamily.placeArrival.rawValue }
            if lower.contains("commute") || lower.contains("eta") { return CardFamily.commuteEta.rawValue }
            if lower.contains("focus") || lower.contains("nudge") { return CardFamily.focusNudge.rawValue }
            if lower.contains("voice") || lower.contains("shazam") { return CardFamily.voiceAmbient.rawValue }
            return "ALL"
        }()

        let situation: String = {
            if lower.contains("deep work") || lower.contains("coding") || lower.contains("desk") { return SituationState.deepWork.rawValue }
            if lower.contains("meeting") || lower.contains("call") { return SituationState.inMeeting.rawValue }
            if lower.contains("conversation") || lower.contains("talking") { return SituationState.inConversation.rawValue }
            if lower.contains("driving") || lower.contains("car") { return SituationState.driving.rawValue }
            if lower.contains("workout") || lower.contains("run") || lower.contains("gym") { return SituationState.workout.rawValue }
            if lower.contains("walk") || lower.contains("commut") { return SituationState.commutingWalk.rawValue }
            if lower.contains("sleep") || lower.contains("night") { return SituationState.sleeping.rawValue }
            if lower.contains("relax") { return SituationState.relaxingHome.rawValue }
            return "ANY"
        }()

        let placeCategory: String = {
            if lower.contains("home") { return PlaceCategory.home.rawValue }
            if lower.contains("work") || lower.contains("office") { return PlaceCategory.work.rawValue }
            if lower.contains("gym") { return PlaceCategory.gym.rawValue }
            if lower.contains("cafe") || lower.contains("coffee") { return PlaceCategory.cafe.rawValue }
            return "ANY"
        }()

        let dayType: String = {
            if lower.contains("weekend") || lower.contains("saturday") || lower.contains("sunday") { return DayType.weekend.rawValue }
            if lower.contains("weekday") || lower.contains("workday") { return DayType.weekday.rawValue }
            return "ANY"
        }()

        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        let label = trimmed.isEmpty
            ? "\(effect.rawValue) \(family) during \(situation)"
            : String(trimmed.prefix(44))

        return ParsedRuleDraft(
            rule: PolicyRule(
                effect: effect,
                family: family,
                situation: situation,
                placeCategory: placeCategory,
                dayType: dayType,
                label: label,
                enabled: true
            ),
            usedFoundationModels: false,
            explanation: "Parsed deterministically via Tier-0 Rule Compiler"
        )
    }

    public nonisolated func deterministicDictationCleanup(_ raw: String) -> DictationCleanupResult {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        for filler in [" um ", " uh ", " like, ", " you know "] {
            text = text.replacingOccurrences(of: filler, with: " ", options: .caseInsensitive)
        }
        while text.contains("  ") {
            text = text.replacingOccurrences(of: "  ", with: " ")
        }
        if let first = text.first {
            text = first.uppercased() + text.dropFirst()
        }
        if !text.isEmpty && !".!?".contains(text.last!) {
            text += "."
        }
        let lower = text.lowercased()
        let intent: String
        if lower.contains("remind") || lower.contains("todo") { intent = "reminder" }
        else if lower.contains("function") || lower.contains("refactor") || lower.contains("swift") { intent = "code_prompt" }
        else if lower.contains("tell ") || lower.contains("reply") { intent = "message" }
        else { intent = "note" }
        return DictationCleanupResult(cleanedText: text, intentTag: intent, usedFoundationModels: false)
    }
}
