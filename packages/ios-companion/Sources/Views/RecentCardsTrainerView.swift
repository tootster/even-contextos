import SwiftUI

public struct RecentCardsTrainerView: View {
    public var runtime: ContextOSRuntime

    private enum Filter: String, CaseIterable, Identifiable {
        case all = "All"
        case presented = "Presented"
        case suppressed = "Suppressed"
        var id: String { rawValue }
    }

    @State private var filter: Filter = .all
    private let g2Green = Color(red: 0.18, green: 0.90, blue: 0.55)

    public init(runtime: ContextOSRuntime) {
        self.runtime = runtime
    }

    private var filteredTraces: [DecisionTrace] {
        runtime.snapshot.decisions.filter { trace in
            switch filter {
            case .all: return true
            case .presented: return trace.decision == .presented
            case .suppressed: return trace.decision == .suppressed || trace.decision == .dropped
            }
        }
    }

    public var body: some View {
        NavigationStack {
            ZStack(alignment: .bottom) {
                VStack(spacing: 0) {
                    Picker("Filter", selection: $filter) {
                        ForEach(Filter.allCases) { f in
                            Text(f.rawValue).tag(f)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding()

                    if filteredTraces.isEmpty {
                        ContentUnavailableView(
                            "No Decision Traces Yet",
                            systemImage: "sparkles.rectangle.stack",
                            description: Text("Evaluate a card from the Today tab or wait for live context events to train your 24-dim personalized bandit.")
                        )
                    } else {
                        ScrollView {
                            LazyVStack(spacing: 12) {
                                ForEach(filteredTraces) { trace in
                                    traceCard(trace)
                                }
                            }
                            .padding(.horizontal)
                            .padding(.bottom, 84)
                        }
                    }
                }
                .background(Color.black)

                if let toast = runtime.undoToast {
                    HStack {
                        Text(toast.message)
                            .font(.subheadline.bold())
                            .foregroundStyle(.white)
                        Spacer()
                        Button("Undo") {
                            Task { await runtime.undoLastRating() }
                        }
                        .font(.subheadline.bold())
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(g2Green)
                        .foregroundStyle(.black)
                        .clipShape(Capsule())
                    }
                    .padding()
                    .background(Color(white: 0.16))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(g2Green.opacity(0.4), lineWidth: 1))
                    .padding()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.spring(duration: 0.25), value: runtime.undoToast)
            .navigationTitle("Recent Cards Trainer")
        }
    }

    private func traceCard(_ trace: DecisionTrace) -> some View {
        let isSuppressed = trace.decision != .presented
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(trace.family.displayName, systemImage: trace.family.sfSymbol)
                    .font(.caption.bold())
                    .foregroundStyle(isSuppressed ? .secondary : g2Green)
                Spacer()
                Text(trace.decision.rawValue)
                    .font(.caption2.monospaced().bold())
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(isSuppressed ? Color.orange.opacity(0.2) : g2Green.opacity(0.2))
                    .foregroundStyle(isSuppressed ? .orange : g2Green)
                    .clipShape(Capsule())
            }

            VStack(alignment: .leading, spacing: 3) {
                Text(trace.headline)
                    .font(.headline)
                Text(trace.detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }

            // Context Chip & Transparent Bandit Math
            HStack(spacing: 8) {
                Text("\(trace.situation.displayName) · \(trace.placeLabel ?? "Mobile")")
                Spacer()
                Text("I=\(String(format: "%.2f", trace.interruptibilityScore)) · S=\(String(format: "%.2f", trace.banditScore))/\(String(format: "%.2f", trace.threshold))")
            }
            .font(.caption2.monospacedDigit())
            .foregroundStyle(.secondary)

            Text("Reason: \(trace.reasonCode)")
                .font(.caption2.monospaced())
                .foregroundStyle(.secondary)

            Divider().overlay(Color.white.opacity(0.08))

            // Explicit 👍 / 👎 (with counterfactual boost on suppressed cards!) + 1-tap rule pinning
            HStack(spacing: 10) {
                Button {
                    Task { await runtime.submitTrainerRating(trace: trace, isHelpful: true) }
                } label: {
                    Label(isSuppressed ? "Wish I Saw (👍)" : "Helpful", systemImage: "hand.thumbsup.fill")
                        .font(.caption.bold())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(trace.explicitRating == .up ? g2Green : Color.white.opacity(0.08))
                        .foregroundStyle(trace.explicitRating == .up ? .black : .white)
                        .clipShape(Capsule())
                }

                Button {
                    Task { await runtime.submitTrainerRating(trace: trace, isHelpful: false) }
                } label: {
                    Label("Less", systemImage: "hand.thumbsdown.fill")
                        .font(.caption.bold())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(trace.explicitRating == .down ? Color.red : Color.white.opacity(0.08))
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                }

                Spacer()

                Button {
                    let rule = PolicyRule(
                        effect: isSuppressed ? .always : .never,
                        family: trace.family.rawValue,
                        situation: trace.situation.rawValue,
                        placeCategory: "ANY",
                        dayType: "ANY",
                        label: "\(isSuppressed ? "Always" : "Never") \(trace.family.displayName) in \(trace.situation.displayName)"
                    )
                    Task {
                        await runtime.engine.addPolicyRule(rule)
                        await runtime.refreshSnapshot()
                    }
                } label: {
                    Label(isSuppressed ? "Pin Always" : "Pin Never", systemImage: "pin.fill")
                        .font(.caption.bold())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(Color.blue.opacity(0.22))
                        .foregroundStyle(.cyan)
                        .clipShape(Capsule())
                }
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.07), lineWidth: 1))
    }
}
