import SwiftUI

public struct SettingsTransportView: View {
    @Bindable public var runtime: ContextOSRuntime

    @State private var showSovereignWarningSheet = false
    @State private var statusBanner: String?
    private let g2Green = Color(red: 0.18, green: 0.90, blue: 0.55)

    public init(runtime: ContextOSRuntime) {
        self.runtime = runtime
    }

    public var body: some View {
        NavigationStack {
            Form {
                Section("Glasses Transport Architecture") {
                    Picker("Transport Mode", selection: Binding(
                        get: { runtime.selectedTransportMode },
                        set: { newMode in
                            if newMode == .sovereignDirectBLE {
                                showSovereignWarningSheet = true
                            } else {
                                Task { await runtime.switchTransportMode(newMode) }
                            }
                        }
                    )) {
                        ForEach(TransportMode.allCases) { mode in
                            Text(mode.displayName).tag(mode)
                        }
                    }

                    if runtime.selectedTransportMode == .coexistenceRelayANCS {
                        Label("100% compatible with official Even Realities App (Conversate, Translate, Navigate, R1 → HealthKit).", systemImage: "checkmark.shield.fill")
                            .font(.caption)
                            .foregroundStyle(g2Green)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            Label("Sovereign Mode Active — Official Even App Must Be Disconnected", systemImage: "exclamationmark.triangle.fill")
                                .font(.caption.bold())
                                .foregroundStyle(.orange)
                            Text(G2BLEConstants.sovereignCoexistenceWarning)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                if runtime.selectedTransportMode == .coexistenceRelayANCS {
                    Section("Coexistence: Outbound Relay + <1s BLE ANCS") {
                        TextField("Relay Base URL (HTTPS)", text: $runtime.relayURLString)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("Bearer Token (Optional)", text: $runtime.relayAuthToken)
                        Toggle("Instant <1s Local ANCS Notifications", isOn: $runtime.ancsEnabled)

                        HStack {
                            Text("Relay Status")
                            Spacer()
                            Text(runtime.relayStatusText)
                                .font(.caption)
                                .foregroundStyle(runtime.relayConnected ? g2Green : .secondary)
                        }

                        Button("Connect Relay WebSocket") {
                            Task {
                                await runtime.configureRelayFromSettings()
                                await runtime.relayTransport.connect()
                            }
                        }

                        Button("Send Test ANCS Card (<1s to G2)") {
                            Task {
                                _ = await runtime.relayTransport.requestANCSNotificationPermission()
                                await runtime.triggerSampleContextCard(family: .meetingPrep)
                                statusBanner = "Posted local ANCS card + outbound Relay ingest."
                            }
                        }
                        .foregroundStyle(g2Green)
                    }
                } else {
                    Section("Sovereign CoreBluetooth Dual-Arm Telemetry") {
                        LabeledContent("Bluetooth State", value: runtime.sovereignStatus.bluetoothState)
                        LabeledContent("Left Arm (Audio 6402)", value: runtime.sovereignStatus.leftArmConnected ? "Connected" : "Scanning")
                        LabeledContent("Right Arm (Master 5401/5402)", value: runtime.sovereignStatus.rightArmConnected ? "Connected" : "Scanning")
                        LabeledContent("Even R1 Ring (BAE80001)", value: runtime.sovereignStatus.ringConnected ? "Connected" : "Idle")
                        LabeledContent("0xE0 4.5s Heartbeats", value: "\(runtime.sovereignStatus.heartbeatCount)")
                        LabeledContent("ImuReportPace=1000 Keepalive", value: runtime.sovereignStatus.imuKeepaliveActive ? "Active" : "Off")
                        Text(runtime.sovereignStatus.lastEventNote)
                            .font(.caption)
                            .foregroundStyle(.secondary)

                        Button("Disconnect Sovereign BLE", role: .destructive) {
                            Task { await runtime.switchTransportMode(.coexistenceRelayANCS) }
                        }
                    }
                }

                Section("iOS 26 Sensors & Permissions") {
                    Button("Start CoreLocation + CoreMotion Sensors") {
                        runtime.motionLocationSensor.requestPermissions()
                        runtime.motionLocationSensor.start()
                        runtime.mediaSensor.start()
                        statusBanner = "Started CoreLocation (Adaptive 3km↔Best), CoreMotion, Altimeter, & AudioRoute."
                    }

                    Button("Request EventKit Full Calendar Access") {
                        Task {
                            let res = await runtime.calendarSensor.requestAccess()
                            await runtime.syncCalendarAndPrecacheBriefs()
                            statusBanner = "EventKit Events: \(res.eventsGranted), Reminders: \(res.remindersGranted)"
                        }
                    }

                    Button("Authorize & Sync HealthKit (Even R1 Ring)") {
                        Task {
                            _ = await runtime.healthSensor.requestAuthorization()
                            await runtime.syncHealthKitR1IfUnlocked()
                            statusBanner = runtime.healthSyncStatus
                        }
                    }

                    LabeledContent("HealthKit R1 Sync", value: runtime.healthSyncStatus)
                    LabeledContent("ShazamKit 16k→44.1k", value: runtime.mediaSensor.lastShazamStatus)
                }

                Section("Spotify PKCE (Personal Dev Mode ≤5 Premium Users)") {
                    TextField("Spotify Client ID", text: $runtime.spotifyClientId)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    LabeledContent("Redirect URI", value: "contextos-spotify://callback")
                    if let url = runtime.buildSpotifyAuthURL() {
                        Link("Authorize Spotify via PKCE", destination: url)
                            .foregroundStyle(g2Green)
                    } else {
                        Text("Enter Client ID to build S256 PKCE URL (no localhost redirect).")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("Shortcuts Personal Automations (Headless AppIntents)") {
                    Text("All 6 ContextOS AppIntents use openAppWhenRun = false and run silently while iPhone is locked:")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text("• App Open/Close → ReportAppContextIntent (Spotify/YouTube)\n• Wi-Fi Join/Leave → ReportWifiPlaceIntent (zero entitlement!)\n• Focus On/Off → ReportFocusModeIntent\n• Watch Workout → ReportWorkoutIntent\n• Action Button → TriggerG2DictationIntent / RateLastCardIntent")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                }

                if let banner = statusBanner {
                    Section("Last Action") {
                        Text(banner)
                            .font(.caption)
                            .foregroundStyle(g2Green)
                    }
                }
            }
            .navigationTitle("Transport & Sensors")
            .alert("Enable Sovereign Direct BLE?", isPresented: $showSovereignWarningSheet) {
                Button("Keep Coexistence", role: .cancel) {}
                Button("Enable Sovereign BLE", role: .destructive) {
                    Task { await runtime.switchTransportMode(.sovereignDirectBLE) }
                }
            } message: {
                Text(G2BLEConstants.sovereignCoexistenceWarning)
            }
        }
    }
}
