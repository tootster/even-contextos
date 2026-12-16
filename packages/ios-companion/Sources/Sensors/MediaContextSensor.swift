import AVFoundation
import CryptoKit
import Foundation
import MediaPlayer
import ShazamKit

// MARK: - Spotify PKCE OAuth Helper (Custom URL Scheme, Zero client_secret, 5-User Premium Dev Mode)

public struct SpotifyTokens: Codable, Sendable, Equatable {
    public let accessToken: String
    public let refreshToken: String?
    public let expiresAtMs: Int64
    public let scope: String?
}

public struct SpotifyPKCEAuthHelper: Sendable {
    public let clientId: String
    public let redirectURI: String

    public init(
        clientId: String = "",
        redirectURI: String = "contextos-spotify://callback"
    ) {
        self.clientId = clientId
        self.redirectURI = redirectURI
    }

    public static func generateCodeVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 64)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return base64URLEncode(Data(bytes))
    }

    public static func codeChallenge(for verifier: String) -> String {
        let digest = SHA256.hash(data: Data(verifier.utf8))
        return base64URLEncode(Data(digest))
    }

    public func buildAuthorizeURL(codeVerifier: String, state: String = UUID().uuidString) -> URL? {
        guard !clientId.isEmpty else { return nil }
        var comps = URLComponents(string: "https://accounts.spotify.com/authorize")
        comps?.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "code_challenge", value: Self.codeChallenge(for: codeVerifier)),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "scope", value: "user-read-currently-playing user-read-playback-state user-modify-playback-state")
        ]
        return comps?.url
    }

    public func exchangeAuthorizationCode(_ code: String, codeVerifier: String) async throws -> SpotifyTokens {
        var req = URLRequest(url: URL(string: "https://accounts.spotify.com/api/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")

        var body = URLComponents()
        body.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "grant_type", value: "authorization_code"),
            URLQueryItem(name: "code", value: code),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "code_verifier", value: codeVerifier)
        ]
        req.httpBody = body.percentEncodedQuery?.data(using: .utf8)

        let (data, response) = try await URLSession.shared.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw URLError(.userAuthenticationRequired)
        }
        return try decodeTokenResponse(data)
    }

    public func refreshAccessToken(refreshToken: String) async throws -> SpotifyTokens {
        var req = URLRequest(url: URL(string: "https://accounts.spotify.com/api/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")

        var body = URLComponents()
        body.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "grant_type", value: "refresh_token"),
            URLQueryItem(name: "refresh_token", value: refreshToken)
        ]
        req.httpBody = body.percentEncodedQuery?.data(using: .utf8)

        let (data, response) = try await URLSession.shared.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw URLError(.userAuthenticationRequired)
        }
        return try decodeTokenResponse(data, fallbackRefreshToken: refreshToken)
    }

    private func decodeTokenResponse(_ data: Data, fallbackRefreshToken: String? = nil) throws -> SpotifyTokens {
        struct TokenWire: Decodable {
            let access_token: String
            let refresh_token: String?
            let expires_in: Int
            let scope: String?
        }
        let wire = try JSONDecoder().decode(TokenWire.self, from: data)
        return SpotifyTokens(
            accessToken: wire.access_token,
            refreshToken: wire.refresh_token ?? fallbackRefreshToken,
            expiresAtMs: ContextClock.nowMs() + Int64(wire.expires_in * 1000),
            scope: wire.scope
        )
    }

    private static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

// MARK: - ShazamKit G2 BLE 16kHz PCM -> 44.1kHz Float32 Mono Resampler & Matcher

public struct ShazamMatchResult: Sendable, Equatable {
    public let title: String
    public let artist: String
    public let shazamId: String?
    public let matchedAtMs: Int64
}

public final class G2AmbientShazamMatcher: NSObject, @unchecked Sendable {
    private let session = SHSession()
    private let inputFormat: AVAudioFormat
    private let outputFormat: AVAudioFormat
    private let converter: AVAudioConverter?
    private let queue = DispatchQueue(label: "com.contextos.shazam.resampler")
    private var onMatch: (@Sendable (ShazamMatchResult) -> Void)?
    private var onError: (@Sendable (String) -> Void)?

    public override init() {
        // Even G2 BLE mic streams 16 kHz Int16 mono PCM; ShazamKit reliably requires 44.1 kHz Float32 mono
        self.inputFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
        self.outputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 44_100, channels: 1, interleaved: false)!
        self.converter = AVAudioConverter(from: inputFormat, to: outputFormat)
        super.init()
        self.session.delegate = self
    }

    public func setHandlers(
        onMatch: @escaping @Sendable (ShazamMatchResult) -> Void,
        onError: (@Sendable (String) -> Void)? = nil
    ) {
        queue.async {
            self.onMatch = onMatch
            self.onError = onError
        }
    }

    /// Feeds 16kHz Int16 mono PCM frames (from Even G2 BLE LC3 decoder) into AVAudioConverter -> 44.1kHz Float32 -> SHSession.
    /// Works while iPhone is locked in pocket because BLE PCM does NOT activate the iPhone internal microphone!
    public func ingestG2PCM16kHz(_ pcm16Data: Data) {
        queue.async { [weak self] in
            guard let self, let converter = self.converter else { return }
            let frameCount = AVAudioFrameCount(pcm16Data.count / MemoryLayout<Int16>.size)
            guard frameCount > 0,
                  let inputBuffer = AVAudioPCMBuffer(pcmFormat: self.inputFormat, frameCapacity: frameCount) else {
                return
            }
            inputBuffer.frameLength = frameCount
            pcm16Data.withUnsafeBytes { raw in
                if let src = raw.baseAddress, let dst = inputBuffer.int16ChannelData?[0] {
                    memcpy(dst, src, Int(frameCount) * MemoryLayout<Int16>.size)
                }
            }

            let ratio = self.outputFormat.sampleRate / self.inputFormat.sampleRate
            let outCapacity = AVAudioFrameCount(ceil(Double(frameCount) * ratio)) + 16
            guard let outputBuffer = AVAudioPCMBuffer(pcmFormat: self.outputFormat, frameCapacity: outCapacity) else {
                return
            }

            final class OneShotBox: @unchecked Sendable {
                var provided = false
                let buffer: AVAudioPCMBuffer
                init(_ buffer: AVAudioPCMBuffer) { self.buffer = buffer }
            }
            let box = OneShotBox(inputBuffer)
            var convertError: NSError?
            let status = converter.convert(to: outputBuffer, error: &convertError) { _, outStatus in
                if box.provided {
                    outStatus.pointee = .noDataNow
                    return nil
                }
                box.provided = true
                outStatus.pointee = .haveData
                return box.buffer
            }

            if status == .haveData || status == .inputRanDry, outputBuffer.frameLength > 0 {
                self.session.matchStreamingBuffer(outputBuffer, at: nil)
            } else if let convertError {
                self.onError?("AVAudioConverter error: \(convertError.localizedDescription)")
            }
        }
    }
}

extension G2AmbientShazamMatcher: SHSessionDelegate {
    public func session(_ session: SHSession, didFind match: SHMatch) {
        guard let item = match.mediaItems.first else { return }
        let res = ShazamMatchResult(
            title: item.title ?? "Unknown Track",
            artist: item.artist ?? "Unknown Artist",
            shazamId: item.shazamID,
            matchedAtMs: ContextClock.nowMs()
        )
        queue.async {
            self.onMatch?(res)
        }
    }

    public func session(_ session: SHSession, didNotFindMatchFor signature: SHSignature, error: (any Error)?) {
        if let err = error as NSError? {
            let msg: String
            if err.domain == "com.apple.ShazamKit" && err.code == 202 {
                msg = "ShazamKit Error 202: Global Shazam catalog requires Paid Apple Developer Program ($99/yr)."
            } else {
                msg = err.localizedDescription
            }
            queue.async {
                self.onError?(msg)
            }
        }
    }
}

// MARK: - Media Context Sensor (Apple Music Diff-Polling + AVAudioSession + Spotify + Shazam)

@MainActor
public final class MediaContextSensor {
    public typealias SignalSink = @Sendable (AnySignalEnvelope) async -> Void

    private let systemPlayer = MPMusicPlayerController.systemMusicPlayer
    public let shazamMatcher = G2AmbientShazamMatcher()
    public var spotifyHelper = SpotifyPKCEAuthHelper()

    private var signalSink: SignalSink?
    private var lastTrackKey: String?
    private var lastPlaybackPlaying: Bool = false
    private var lastUserControlAtMs: Int64 = 0
    private var observers: [NSObjectProtocol] = []
    private var pollTimer: Timer?

    public private(set) var lastKnownAudioRoute: AudioRoutePayload.OutputPort = .speaker
    public private(set) var lastKnownPortName: String = "iPhone Speaker"
    public private(set) var isOtherAudioPlaying: Bool = false
    public private(set) var lastShazamStatus: String = "Idle (Ready for 16kHz G2 BLE PCM)"

    public init() {}

    public func configure(signalSink: @escaping SignalSink) {
        self.signalSink = signalSink
        shazamMatcher.setHandlers(
            onMatch: { [weak self] match in
                let payload = MediaNowPlayingPayload(
                    sourceDeviceId: "ios-shazam",
                    sourceKind: .iphone,
                    isPlaying: true,
                    playbackRate: 1.0,
                    mediaType: .music,
                    trackId: match.shazamId ?? "\(match.artist)-\(match.title)",
                    title: match.title,
                    artist: match.artist,
                    durationSec: 0,
                    elapsedSec: 0,
                    provider: .shazam,
                    shazamScore: 0.92,
                    shazamSustainedSec: 6.0
                )
                let env = SignalEnvelope(source: .mediaNowPlaying, rawConfidence: 0.90, payload: payload).erased()
                Task { @MainActor [weak self] in
                    self?.lastShazamStatus = "Matched: \(match.title) — \(match.artist)"
                    await self?.signalSink?(env)
                }
            },
            onError: { [weak self] msg in
                Task { @MainActor [weak self] in
                    self?.lastShazamStatus = msg
                }
            }
        )
    }

    public func requestAppleMusicAuthorization() async -> MPMediaLibraryAuthorizationStatus {
        await withCheckedContinuation { cont in
            MPMediaLibrary.requestAuthorization { status in
                cont.resume(returning: status)
            }
        }
    }

    public func start() {
        // CRITICAL: Never activate a non-mixable .playback AVAudioSession — that interrupts Apple Music & Spotify!
        configureMixableAudioSession()
        systemPlayer.beginGeneratingPlaybackNotifications()

        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: .MPMusicPlayerControllerNowPlayingItemDidChange, object: systemPlayer, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.pollAppleMusicNowPlaying(forceEmit: true) }
        })
        observers.append(nc.addObserver(forName: .MPMusicPlayerControllerPlaybackStateDidChange, object: systemPlayer, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.pollAppleMusicNowPlaying(forceEmit: true) }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.pollAudioRouteAndOtherAudio() }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.silenceSecondaryAudioHintNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.pollAudioRouteAndOtherAudio() }
        })

        // Forensic workaround: iOS throttles MPMusicPlayerController notifications in BG; diff-poll directly on wake/tick
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.pollAudioRouteAndOtherAudio()
                self?.pollAppleMusicNowPlaying(forceEmit: false)
            }
        }

        pollAudioRouteAndOtherAudio()
        pollAppleMusicNowPlaying(forceEmit: true)
    }

    public func stop() {
        pollTimer?.invalidate()
        pollTimer = nil
        systemPlayer.endGeneratingPlaybackNotifications()
        for obs in observers { NotificationCenter.default.removeObserver(obs) }
        observers.removeAll()
    }

    /// Reads AVAudioSession currentRoute + isOtherAudioPlaying synchronously (<1ms, zero permissions).
    public func pollAudioRouteAndOtherAudio() {
        let session = AVAudioSession.sharedInstance()
        let otherPlaying = session.isOtherAudioPlaying || session.secondaryAudioShouldBeSilencedHint
        let outputs = session.currentRoute.outputs
        let primary = outputs.first

        let port: AudioRoutePayload.OutputPort
        if let p = primary {
            switch p.portType {
            case .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .headphones, .headsetMic:
                port = .earbuds
            case .carAudio:
                port = .car
            case .airPlay:
                port = .airplay
            default:
                port = .speaker
            }
            lastKnownPortName = p.portName
        } else {
            port = .speaker
            lastKnownPortName = "iPhone Speaker"
        }

        lastKnownAudioRoute = port
        isOtherAudioPlaying = otherPlaying

        let env = SignalEnvelope(
            source: .audioRoute,
            rawConfidence: 0.97,
            payload: AudioRoutePayload(outputPort: port, portName: lastKnownPortName, isOtherAudioPlaying: otherPlaying)
        ).erased()
        Task { await signalSink?(env) }
    }

    /// Direct diff-read of MPMusicPlayerController.systemMusicPlayer (Apple Music / Music.app only).
    public func pollAppleMusicNowPlaying(forceEmit: Bool = false) {
        let isPlaying = systemPlayer.playbackState == .playing
        let item = systemPlayer.nowPlayingItem
        let trackId = item.map { "\($0.persistentID)" }
        let title = item?.title
        let artist = item?.artist
        let albumId = item?.albumTitle
        let duration = item?.playbackDuration ?? 0
        let elapsed = max(0, systemPlayer.currentPlaybackTime.isFinite ? systemPlayer.currentPlaybackTime : 0)

        let key = "\(trackId ?? "none")|\(isPlaying)"
        guard forceEmit || key != lastTrackKey || isPlaying != lastPlaybackPlaying else { return }
        lastTrackKey = key
        lastPlaybackPlaying = isPlaying

        let payload = MediaNowPlayingPayload(
            sourceDeviceId: "ios-local",
            sourceKind: .iphone,
            isPlaying: isPlaying,
            playbackRate: isPlaying ? 1.0 : 0.0,
            mediaType: item != nil ? .music : .unknown,
            trackId: trackId,
            albumId: albumId,
            title: title,
            artist: artist,
            durationSec: duration,
            elapsedSec: elapsed,
            provider: .appleMusic,
            isUnattendedRemoteSpeaker: false,
            earbudsConnectedHere: lastKnownAudioRoute == .earbuds,
            lastUserControlAtMs: lastUserControlAtMs > 0 ? lastUserControlAtMs : nil
        )
        let env = SignalEnvelope(source: .mediaNowPlaying, rawConfidence: 0.95, payload: payload).erased()
        Task { await signalSink?(env) }
    }

    // MARK: - Safe Playback Controls (.mixWithOthers guaranteed)

    public func playAppleMusic() {
        configureMixableAudioSession()
        lastUserControlAtMs = ContextClock.nowMs()
        systemPlayer.play()
        pollAppleMusicNowPlaying(forceEmit: true)
    }

    public func pauseAppleMusic() {
        configureMixableAudioSession()
        lastUserControlAtMs = ContextClock.nowMs()
        systemPlayer.pause()
        pollAppleMusicNowPlaying(forceEmit: true)
    }

    public func toggleAppleMusicPlayPause() {
        if systemPlayer.playbackState == .playing {
            pauseAppleMusic()
        } else {
            playAppleMusic()
        }
    }

    public func skipToNextItem() {
        configureMixableAudioSession()
        lastUserControlAtMs = ContextClock.nowMs()
        systemPlayer.skipToNextItem()
        pollAppleMusicNowPlaying(forceEmit: true)
    }

    public func skipToPreviousItem() {
        configureMixableAudioSession()
        lastUserControlAtMs = ContextClock.nowMs()
        systemPlayer.skipToPreviousItem()
        pollAppleMusicNowPlaying(forceEmit: true)
    }

    private func configureMixableAudioSession() {
        // Forensic rule: NEVER use non-mixable .playback; use .ambient or .playback + .mixWithOthers
        try? AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
    }
}
