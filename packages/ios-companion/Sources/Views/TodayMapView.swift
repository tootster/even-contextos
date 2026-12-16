import SwiftUI

public struct TodayMapView: View {
    public var runtime: ContextOSRuntime

    private let g2Green = Color(red: 0.18, green: 0.90, blue: 0.55)

    public init(runtime: ContextOSRuntime) {
        self.runtime = runtime
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    worldStateHeroCard
                    waveguidePreviewCard
                    attentionBudgetCard
                    predictedDestinationsCard
                    episodesTimelineCard
                    learnedPlacesCard
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle("Today Map")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Evaluate Meeting Card", systemImage: "calendar.badge.clock") {
                            Task { await runtime.triggerSampleContextCard(family: .meetingPrep) }
                        }
                        Button("Evaluate Music Card", systemImage: "music.note") {
                            Task { await runtime.triggerSampleContextCard(family: .music) }
                        }
                        Button("Evaluate Walk Nav Card", systemImage: "figure.walk") {
                            Task { await runtime.triggerSampleContextCard(family: .walkNav) }
                        }
                        Button("Evaluate Rain Shift Card", systemImage: "cloud.rain.fill") {
                            Task { await runtime.triggerSampleContextCard(family: .weatherShift) }
                        }
                        Divider()
                        Button("Refresh Weather & Calendar", systemImage: "arrow.clockwise") {
                            Task {
                                await runtime.syncCalendarAndPrecacheBriefs()
                                await runtime.refreshWeather()
                            }
                        }
                    } label: {
                        Image(systemName: "bolt.circle.fill")
                            .foregroundStyle(g2Green)
                    }
                }
            }
        }
    }

    private var worldStateHeroCard: some View {
        let ws = runtime.snapshot.worldState
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label(ws.dominantSituation.displayName, systemImage: ws.dominantSituation.sfSymbol)
                    .font(.title3.bold())
                    .foregroundStyle(.white)
                Spacer()
                Text("\(Int((ws.situationConfidence * 100).rounded()))%")
                    .font(.caption.monospacedDigit().bold())
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(g2Green.opacity(0.2))
                    .foregroundStyle(g2Green)
                    .clipShape(Capsule())
            }

            HStack(spacing: 12) {
                metricPill(
                    title: "Interruptibility I(t)",
                    value: String(format: "%.2f", ws.interruptibilityScore),
                    tint: ws.interruptibilityScore >= 0.62 ? g2Green : (ws.interruptibilityScore >= 0.40 ? .yellow : .red)
                )
                metricPill(
                    title: "Place",
                    value: ws.place.currentPlaceLabel ?? "In Transit",
                    tint: .cyan
                )
                metricPill(
                    title: "G2 / R1",
                    value: "\(ws.hardware.glassesBatteryPct)% / \(ws.hardware.ringBatteryPct ?? 0)%",
                    tint: .white
                )
            }

            if let veto = ws.hardVetoReason {
                HStack(spacing: 8) {
                    Image(systemName: "hand.raised.fill")
                        .foregroundStyle(.orange)
                    Text("Hard Safety Veto Active: \(veto)")
                        .font(.caption.bold())
                        .foregroundStyle(.orange)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.orange.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08), lineWidth: 1))
    }

    private var waveguidePreviewCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("EVEN G2 WAVEGUIDE (576×288)")
                    .font(.caption2.monospaced().bold())
                    .foregroundStyle(.secondary)
                Spacer()
                if runtime.snapshot.activeCard != nil {
                    Button("Clear") {
                        Task {
                            await runtime.engine.clearActiveCard()
                            await runtime.activeTransport().clearHUD()
                            await runtime.refreshSnapshot()
                        }
                    }
                    .font(.caption.bold())
                    .foregroundStyle(g2Green)
                }
            }

            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 12)
                    .fill(Color.black)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(g2Green.opacity(0.35), lineWidth: 1))

                if let active = runtime.snapshot.activeCard {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(active.card.eyebrow)
                            .font(.caption2.monospaced())
                            .foregroundStyle(g2Green.opacity(0.8))
                        Text(active.card.headline)
                            .font(.headline.monospaced())
                            .foregroundStyle(g2Green)
                        Text(active.card.detail)
                            .font(.subheadline.monospaced())
                            .foregroundStyle(g2Green.opacity(0.9))
                        HStack {
                            Text("• \(active.inputHint): \(active.card.actions.first?.label ?? "Dismiss")")
                                .font(.caption2.monospaced())
                                .foregroundStyle(g2Green.opacity(0.75))
                            Spacer()
                            Text("\(String(format: "%.1fs", Double(active.dwellDurationMs) / 1000.0))")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(g2Green.opacity(0.7))
                        }
                    }
                    .padding(14)
                } else {
                    HStack {
                        Spacer()
                        VStack(spacing: 4) {
                            Text("SILENT TRANSPARENT LENS")
                                .font(.caption.monospaced())
                                .foregroundStyle(g2Green.opacity(0.45))
                            Text("0 lit pixels · Waiting for high-value breakpoint")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 24)
                }
            }
            .frame(minHeight: 112)
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var attentionBudgetCard: some View {
        let budget = runtime.snapshot.attentionBudget
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Dual-Window Attention Budget")
                    .font(.headline)
                Spacer()
                Text("\(budget.cardsPresentedLastHour) cards / hr")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("5-Min Burst Bucket")
                        .font(.caption)
                    Spacer()
                    Text(String(format: "%.1f / %.1f", budget.shortTokens, budget.shortCap))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(g2Green)
                }
                ProgressView(value: min(1.0, max(0.0, budget.shortTokens / max(0.1, budget.shortCap))))
                    .tint(g2Green)
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("60-Min Serenity Bucket")
                        .font(.caption)
                    Spacer()
                    Text(String(format: "%.1f / %.1f", budget.longTokens, budget.longCap))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.cyan)
                }
                ProgressView(value: min(1.0, max(0.0, budget.longTokens / max(0.1, budget.longCap))))
                    .tint(.cyan)
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var predictedDestinationsCard: some View {
        let preds = runtime.snapshot.worldState.place.predictedNextPlaces
        return VStack(alignment: .leading, spacing: 10) {
            Text("Predicted Next Places")
                .font(.headline)
            if preds.isEmpty {
                Text("Move or depart a known place cluster to activate Markov + von Mises heading predictions.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(preds.prefix(3)) { pred in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(pred.label)
                                .font(.subheadline.bold())
                            Text("\(pred.distanceM)m · \(max(1, (pred.etaSeconds ?? 60) / 60)) min walk · cos θ \(String(format: "%.2f", pred.bearingAlignment))")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text("\(Int((pred.probability * 100).rounded()))%")
                            .font(.subheadline.monospacedDigit().bold())
                            .foregroundStyle(g2Green)
                    }
                    .padding(.vertical, 4)
                }
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var episodesTimelineCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Today's Context Episodes")
                .font(.headline)
            ForEach(runtime.snapshot.episodes.prefix(8)) { ep in
                HStack {
                    Image(systemName: ep.situation.sfSymbol)
                        .foregroundStyle(g2Green)
                        .frame(width: 24)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(ep.situation.displayName)
                                .font(.subheadline.bold())
                            if ep.userCorrected == true {
                                Text("Corrected")
                                    .font(.caption2)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color.blue.opacity(0.25))
                                    .clipShape(Capsule())
                            }
                        }
                        Text("\(formatTime(ep.startMs)) · \(ep.placeLabel ?? "Mobile")")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Menu {
                        ForEach(SituationState.allCases) { sit in
                            Button(sit.displayName) {
                                Task {
                                    await runtime.engine.correctEpisode(episodeId: ep.id, situation: sit)
                                    await runtime.refreshSnapshot()
                                }
                            }
                        }
                    } label: {
                        Image(systemName: "pencil.circle")
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var learnedPlacesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Online Place Clusters")
                .font(.headline)
            ForEach(runtime.snapshot.places) { place in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(place.label)
                            .font(.subheadline.bold())
                        Text("\(place.category.displayName) · \(place.visitCount) visits · \(place.radioSignatures.count) Wi-Fi sigs")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text("r=\(Int(place.radiusM))m")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                .padding(.vertical, 3)
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func metricPill(title: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.caption2)
                .foregroundStyle(.secondary)
            Text(value)
                .font(.caption.monospacedDigit().bold())
                .foregroundStyle(tint)
                .lineLimit(1)
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white.opacity(0.05))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private func formatTime(_ ms: Int64) -> String {
        let d = Date(timeIntervalSince1970: Double(ms) / 1000.0)
        return DateFormatter.localizedString(from: d, dateStyle: .none, timeStyle: .short)
    }
}
