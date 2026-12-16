import SwiftUI

public struct ContinuityHandoffView: View {
    public var runtime: ContextOSRuntime

    @State private var simulatedMacActive: Bool = false
    private let g2Green = Color(red: 0.18, green: 0.90, blue: 0.55)

    public init(runtime: ContextOSRuntime) {
        self.runtime = runtime
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    surfaceArbiterCard
                    pairedHostsCard
                    activeMediaOwnerCard
                    g2DictationHandoffCard
                }
                .padding()
            }
            .background(Color.black)
            .navigationTitle("Continuity")
        }
    }

    private var surfaceArbiterCard: some View {
        let cont = runtime.snapshot.worldState.continuity
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Primary Attention Surface", systemImage: "macbook.and.iphone")
                    .font(.headline)
                Spacer()
                Text(cont.primarySurface.displayName)
                    .font(.caption.monospaced().bold())
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(g2Green.opacity(0.2))
                    .foregroundStyle(g2Green)
                    .clipShape(Capsule())
            }
            Text(cont.atDeskActive
                 ? "At Desk Active (\(cont.activeHostName ?? "Host")): mobile-only walk/place cards suppressed; R1 media & mic handoff routed to desktop."
                 : "Mobile Active: Even G2 & iPhone own proactive walk navigation, weather shifts, and media cards.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var pairedHostsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Paired Mac / PC Hosts")
                    .font(.headline)
                Spacer()
                Toggle("Simulate Desk Mac", isOn: $simulatedMacActive)
                    .labelsHidden()
                    .onChange(of: simulatedMacActive) { _, active in
                        Task { await runtime.toggleSimulatedMacDeskHost(active: active) }
                    }
            }
            Text("Toggle to test Desk ↔ Walk Continuity handoff via PRESENCE_HEARTBEAT when no desktop daemon is on LAN.")
                .font(.caption2)
                .foregroundStyle(.secondary)

            if runtime.pairedHosts.isEmpty {
                Text("No desktop hosts heard yet. Pair ContextOS Desktop over Bonjour (_contextos._tcp) or Relay WebSocket.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 6)
            } else {
                ForEach(runtime.pairedHosts) { host in
                    HStack {
                        Image(systemName: host.os == .macos ? "laptopcomputer" : "desktopcomputer")
                            .font(.title3)
                            .foregroundStyle(host.screenLocked ? .secondary : g2Green)
                            .frame(width: 28)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(host.name)
                                    .font(.subheadline.bold())
                                Text(host.screenLocked ? "Locked" : "Active")
                                    .font(.caption2)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(host.screenLocked ? Color.white.opacity(0.1) : g2Green.opacity(0.2))
                                    .foregroundStyle(host.screenLocked ? .secondary : g2Green)
                                    .clipShape(Capsule())
                            }
                            Text("\(host.frontmostApp) · HID idle \(Int(host.hidIdleSec))s · RSSI \(host.bleRssi.map { "\($0) dBm" } ?? "LAN")")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        if host.micInUse || host.camInUse {
                            Image(systemName: "video.fill")
                                .foregroundStyle(.orange)
                        }
                    }
                    .padding(10)
                    .background(Color.white.opacity(0.05))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var activeMediaOwnerCard: some View {
        let owner = runtime.snapshot.worldState.continuity.activeMediaOwner
        let media = runtime.snapshot.worldState.media
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Active Media Owner", systemImage: "hifispeaker.and.appletv.fill")
                    .font(.headline)
                Spacer()
                Text(owner.kind.rawValue.uppercased())
                    .font(.caption2.monospaced().bold())
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color.cyan.opacity(0.2))
                    .foregroundStyle(.cyan)
                    .clipShape(Capsule())
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(media.title ?? "Nothing Playing (Apple Music / Mac Bridge)")
                    .font(.subheadline.bold())
                Text("\(media.artist ?? runtime.mediaSensor.lastKnownPortName) · Route: \(media.outputRoute.rawValue)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 16) {
                Button {
                    Task { await runtime.sendMediaCommand(.previous) }
                } label: {
                    Image(systemName: "backward.fill")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }

                Button {
                    Task { await runtime.sendMediaCommand(.playPause) }
                } label: {
                    Image(systemName: media.isPlaying ? "pause.fill" : "play.fill")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(g2Green)
                        .foregroundStyle(.black)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }

                Button {
                    Task { await runtime.sendMediaCommand(.next) }
                } label: {
                    Image(systemName: "forward.fill")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
            }
            .foregroundStyle(.white)
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var g2DictationHandoffCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("G2 Mic Dictation Handoff", systemImage: "waveform.circle.fill")
                    .font(.headline)
                Spacer()
                Text(runtime.dictationState.rawValue)
                    .font(.caption2.monospaced())
                    .foregroundStyle(g2Green)
            }

            Button {
                Task { _ = await runtime.startG2DictationHandoff() }
            } label: {
                Label("Dictate via G2 Mic", systemImage: "mic.badge.plus")
                    .font(.subheadline.bold())
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(g2Green)
                    .foregroundStyle(.black)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }

            if !runtime.activeTranscript.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("RAW 16KHZ TRANSCRIPT")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                    Text(runtime.activeTranscript)
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    if !runtime.cleanedTranscript.isEmpty {
                        Text("CLEANED (TIER-1 / TIER-0)")
                            .font(.caption2.monospaced())
                            .foregroundStyle(g2Green)
                            .padding(.top, 4)
                        Text(runtime.cleanedTranscript)
                            .font(.subheadline.bold())
                            .foregroundStyle(.white)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white.opacity(0.05))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
        }
        .padding()
        .background(Color(white: 0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}
