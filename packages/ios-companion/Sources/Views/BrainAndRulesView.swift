import SwiftUI

public struct BrainAndRulesView: View {
    public var runtime: ContextOSRuntime

    @State private var naturalLanguageRuleText: String = ""
    @State private var isParsingRule: Bool = false
    @State private var lastParsedNote: String?

    private let g2Green = Color(red: 0.18, green: 0.90, blue: 0.55)

    public init(runtime: ContextOSRuntime) {
        self.runtime = runtime
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    tierStatusCard
                    naturalLanguageRuleCard
                    activeRulesCard
                    banditFamiliesCard
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle("Brain & Rules")
        }
    }

    private var tierStatusCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Label("Two-Tier On-Device Intelligence", systemImage: "cpu.fill")
                    .font(.headline)
                Spacer()
                Text(runtime.tier1Availability.thermalStateLabel)
                    .font(.caption2.monospaced())
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color.white.opacity(0.08))
                    .clipShape(Capsule())
            }
            HStack(spacing: 8) {
                Circle().fill(g2Green).frame(width: 8, height: 8)
                Text("Tier-0 (Always-On): Pure Swift + Accelerate CPU · <0.2ms · 0 Metal · Locked-Safe")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            HStack(spacing: 8) {
                Circle().fill(runtime.tier1Availability.available ? g2Green : .yellow).frame(width: 8, height: 8)
                Text("Tier-1 (iOS 26 FoundationModels): \(runtime.tier1Availability.statusDescription)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var naturalLanguageRuleCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Add Hard Policy Rule (Natural Language)")
                .font(.headline)
            Text("Hard NEVER/ALWAYS rules execute deterministically before the bandit. Parsed via iOS 26 FoundationModels in foreground with deterministic Tier-0 fallback.")
                .font(.caption)
                .foregroundStyle(.secondary)

            HStack(spacing: 8) {
                TextField("e.g. Never show music during deep work", text: $naturalLanguageRuleText)
                    .textFieldStyle(.plain)
                    .padding(10)
                    .background(Color.white.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 10))

                Button {
                    let text = naturalLanguageRuleText.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    isParsingRule = true
                    Task {
                        let draft = await runtime.tier1Brain.parseNaturalLanguageRule(text)
                        await runtime.engine.addPolicyRule(draft.rule)
                        await runtime.refreshSnapshot()
                        lastParsedNote = "\(draft.explanation): \(draft.rule.effect.rawValue) \(draft.rule.family)"
                        naturalLanguageRuleText = ""
                        isParsingRule = false
                    }
                } label: {
                    if isParsingRule {
                        ProgressView().tint(.black)
                    } else {
                        Text("Add")
                            .font(.subheadline.bold())
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(g2Green)
                .foregroundStyle(.black)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .disabled(isParsingRule)
            }

            if let note = lastParsedNote {
                Text(note)
                    .font(.caption2)
                    .foregroundStyle(g2Green)
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var activeRulesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Hard Policy Rules (\(runtime.snapshot.rules.count))")
                    .font(.headline)
                Spacer()
            }
            if runtime.snapshot.rules.isEmpty {
                Text("No hard overrides yet. Pin one from Recent Cards Trainer or enter one above.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(runtime.snapshot.rules) { rule in
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(rule.effect.rawValue)
                                    .font(.caption2.monospaced().bold())
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(rule.effect == .never ? Color.red.opacity(0.25) : g2Green.opacity(0.25))
                                    .foregroundStyle(rule.effect == .never ? .red : g2Green)
                                    .clipShape(Capsule())
                                Text(rule.label)
                                    .font(.subheadline.bold())
                                    .lineLimit(1)
                            }
                            Text("Family: \(rule.family) · Sit: \(rule.situation ?? "ANY") · Place: \(rule.placeCategory ?? "ANY") · Day: \(rule.dayType ?? "ANY")")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { rule.enabled },
                            set: { _ in
                                Task {
                                    await runtime.engine.togglePolicyRule(id: rule.id)
                                    await runtime.refreshSnapshot()
                                }
                            }
                        ))
                        .labelsHidden()
                        Button(role: .destructive) {
                            Task {
                                await runtime.engine.removePolicyRule(id: rule.id)
                                await runtime.refreshSnapshot()
                            }
                        } label: {
                            Image(systemName: "trash")
                                .foregroundStyle(.red.opacity(0.8))
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var banditFamiliesCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("24-Dim Discounted Hybrid Bandits")
                .font(.headline)
            Text("D-LinUCB + Laplace Logistic TS with differential regularization (λ₀=9.0 bias vs λ_ctx=3.0).")
                .font(.caption)
                .foregroundStyle(.secondary)

            ForEach(CardFamily.allCases) { family in
                if let summary = runtime.snapshot.banditSummaries[family.rawValue] {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Label(family.displayName, systemImage: family.sfSymbol)
                                .font(.subheadline.bold())
                            Spacer()
                            Text("\(summary.interactions) obs · dismiss \(Int((summary.dismissRateEma * 100).rounded()))%")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }

                        HStack {
                            Text("Threshold τ = \(String(format: "%.2f", summary.threshold))")
                                .font(.caption.monospacedDigit())
                            Spacer()
                            Text("Dwell \(String(format: "%+.2fs", summary.dwellOffsetSec))")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }

                        Slider(
                            value: Binding(
                                get: { summary.threshold },
                                set: { newVal in
                                    Task {
                                        await runtime.engine.setBanditThreshold(family: family, threshold: newVal)
                                        await runtime.refreshSnapshot()
                                    }
                                }
                            ),
                            in: -0.05...0.65,
                            step: 0.01
                        )
                        .tint(g2Green)

                        HStack(alignment: .top, spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Top + Contexts")
                                    .font(.caption2.bold())
                                    .foregroundStyle(g2Green)
                                ForEach(summary.topPositiveWeights.prefix(3)) { item in
                                    Text("\(item.feature): \(String(format: "%+.2f", item.weight))")
                                        .font(.caption2.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                            Spacer()
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Top - Contexts")
                                    .font(.caption2.bold())
                                    .foregroundStyle(.orange)
                                ForEach(summary.topNegativeWeights.prefix(3)) { item in
                                    Text("\(item.feature): \(String(format: "%+.2f", item.weight))")
                                        .font(.caption2.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                    .padding(12)
                    .background(Color.white.opacity(0.05))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}
