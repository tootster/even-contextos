import type { MediaNowPlayingPayload, SignalEnvelope } from '@contextos/core';

export type SpotifyGateSource = 'audio' | 'shortcut' | 'mac' | 'manual';

export type SpotifyPollReason =
  | 'immediate'
  | 'boundary'
  | 'boundary_retry'
  | 'heartbeat'
  | 'post_command'
  | 'ad_recheck'
  | 'idle_recheck'
  | 'rate_limit_backoff';

export interface SpotifyTokenBundle {
  accessToken: string;
  refreshToken?: string;
  clientId?: string;
  expiresAtMs?: number;
}

export interface SpotifyPollerOptions {
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  deviceId?: string;
  crossfadeMs?: number;
  boundaryBufferMs?: number;
  minBoundaryMs?: number;
  fastRetryMs?: number;
  heartbeatMs?: number;
  postCommandRefreshMs?: number;
  idleRecheckMs?: number;
  maxBackoffMs?: number;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  onNowPlaying?: (payload: MediaNowPlayingPayload, envelope: SignalEnvelope<MediaNowPlayingPayload>) => void;
  onTokenRefreshed?: (tokens: SpotifyTokenBundle) => void;
  onRateLimited?: (info: { retryAfterMs: number; quotaExceeded: boolean; consecutive429s: number }) => void;
  onError?: (err: Error) => void;
}

export interface SpotifyCurrentlyPlayingResponse {
  timestamp?: number;
  progress_ms?: number | null;
  is_playing?: boolean;
  currently_playing_type?: 'track' | 'episode' | 'ad' | 'unknown';
  item?: {
    id?: string | null;
    name?: string | null;
    duration_ms?: number;
    type?: 'track' | 'episode';
    artists?: Array<{ name?: string }>;
    album?: { id?: string | null; name?: string | null; images?: Array<{ url?: string; width?: number; height?: number }> };
    show?: { id?: string | null; name?: string | null; images?: Array<{ url?: string; width?: number; height?: number }> };
  } | null;
  device?: {
    id?: string | null;
    name?: string | null;
    type?: string | null;
  } | null;
}

export interface SpotifyCommandResult {
  ok: boolean;
  status: number;
  action: 'play' | 'pause' | 'next' | 'previous';
  error?: string;
  retryAfterMs?: number;
}

export interface SpotifyPollerStatus {
  configured: boolean;
  running: boolean;
  gatedActive: boolean;
  activeGates: SpotifyGateSource[];
  pollCount: number;
  consecutive429s: number;
  quotaExceeded: boolean;
  backoffUntilMs: number | null;
  lastPollAtMs: number | null;
  lastScheduledDelayMs: number | null;
  lastScheduleReason: SpotifyPollReason | null;
  boundaryRetryPending: boolean;
  currentTrackId: string | null;
  isPlaying: boolean;
  mediaType: MediaNowPlayingPayload['mediaType'];
  interpolatedElapsedSec: number;
  durationSec: number;
}

const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';

/**
 * Spotify Web API PKCE Hybrid Adaptive Poller
 *
 * Implements a signal-gated Spotify PKCE Hybrid Adaptive Poller:
 *  - Signal-gated: 0 API calls/min when idle (no audio/shortcut/Mac gate active).
 *  - Local cursor interpolation between polls (0 extra calls for live elapsed progress).
 *  - Precision boundary wake: max(1200ms, (duration_ms - progress_ms) + 800ms - crossfadeMs).
 *  - 1 fast retry at +1500ms if boundary poll returns the previous track ID.
 *  - 18s skip-catching heartbeat ceiling while actively playing.
 *  - Handles 204 No Content, ads (`currently_playing_type === 'ad'`), podcasts (`additional_types=track,episode`),
 *    401 PKCE token refresh, and 429 `Retry-After` exponential backoff + `QUOTA_EXCEEDED` detection.
 *  - Spotify Connect playback commands: play / pause / next / previous (+600ms refresh).
 */
export class SpotifyAdaptivePoller {
  private accessToken: string | null;
  private refreshToken: string | null;
  private clientId: string | null;
  private tokenExpiresAtMs: number | null = null;

  private readonly deviceId: string;
  private readonly crossfadeMs: number;
  private readonly boundaryBufferMs: number;
  private readonly minBoundaryMs: number;
  private readonly fastRetryMs: number;
  private readonly heartbeatMs: number;
  private readonly postCommandRefreshMs: number;
  private readonly idleRecheckMs: number;
  private readonly maxBackoffMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;

  private readonly onNowPlaying?: SpotifyPollerOptions['onNowPlaying'];
  private readonly onTokenRefreshed?: SpotifyPollerOptions['onTokenRefreshed'];
  private readonly onRateLimited?: SpotifyPollerOptions['onRateLimited'];
  private readonly onError?: SpotifyPollerOptions['onError'];

  private readonly gates = new Set<SpotifyGateSource>();
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;

  private pollCount = 0;
  private consecutive429s = 0;
  private quotaExceeded = false;
  private backoffUntilMs: number | null = null;
  private lastPollAtMs: number | null = null;
  private lastScheduledDelayMs: number | null = null;
  private lastScheduleReason: SpotifyPollReason | null = null;
  private pendingReason: SpotifyPollReason = 'immediate';

  private currentTrackId: string | null = null;
  private boundaryRetryPending = false;
  private lastUserControlAtMs = 0;

  private anchor: {
    isPlaying: boolean;
    mediaType: MediaNowPlayingPayload['mediaType'];
    progressMs: number;
    durationMs: number;
    anchoredAtMs: number;
    payload: MediaNowPlayingPayload | null;
  } = {
    isPlaying: false,
    mediaType: 'unknown',
    progressMs: 0,
    durationMs: 0,
    anchoredAtMs: 0,
    payload: null,
  };

  constructor(options: SpotifyPollerOptions = {}) {
    this.accessToken = options.accessToken ?? null;
    this.refreshToken = options.refreshToken ?? null;
    this.clientId = options.clientId ?? null;
    this.deviceId = options.deviceId ?? 'spotify-connect-relay';
    this.crossfadeMs = options.crossfadeMs ?? 0;
    this.boundaryBufferMs = options.boundaryBufferMs ?? 800;
    this.minBoundaryMs = options.minBoundaryMs ?? 1_200;
    this.fastRetryMs = options.fastRetryMs ?? 1_500;
    this.heartbeatMs = options.heartbeatMs ?? 18_000;
    this.postCommandRefreshMs = options.postCommandRefreshMs ?? 600;
    this.idleRecheckMs = options.idleRecheckMs ?? 60_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 300_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.onNowPlaying = options.onNowPlaying;
    this.onTokenRefreshed = options.onTokenRefreshed;
    this.onRateLimited = options.onRateLimited;
    this.onError = options.onError;
  }

  setTokens(bundle: Partial<SpotifyTokenBundle>): void {
    if (bundle.accessToken !== undefined) this.accessToken = bundle.accessToken;
    if (bundle.refreshToken !== undefined) this.refreshToken = bundle.refreshToken;
    if (bundle.clientId !== undefined) this.clientId = bundle.clientId;
    if (bundle.expiresAtMs !== undefined) this.tokenExpiresAtMs = bundle.expiresAtMs;
  }

  isConfigured(): boolean {
    return Boolean(this.accessToken || (this.refreshToken && this.clientId));
  }

  isGatedActive(): boolean {
    return this.gates.size > 0;
  }

  start(): void {
    this.running = true;
    if (this.isGatedActive() && this.isConfigured() && !this.timer && !this.inFlight) {
      this.scheduleNext(0, 'immediate');
    }
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
  }

  /**
   * Signal-gating controller: ensures 0 Spotify API calls while idle.
   * When any gate transitions from idle (0 active gates) -> active, triggers an immediate 0ms poll.
   */
  setSignalGate(source: SpotifyGateSource, active: boolean): boolean {
    const wasActive = this.gates.size > 0;
    if (active) {
      this.gates.add(source);
    } else {
      this.gates.delete(source);
    }
    const isNowActive = this.gates.size > 0;

    if (!isNowActive) {
      this.clearTimer();
      this.lastScheduledDelayMs = null;
      this.lastScheduleReason = null;
      return false;
    }

    if (this.running && this.isConfigured() && !wasActive && isNowActive) {
      this.triggerImmediatePoll('immediate');
    }
    return true;
  }

  triggerImmediatePoll(reason: SpotifyPollReason = 'immediate', delayMs = 0): void {
    if (!this.running || !this.isConfigured() || !this.isGatedActive()) return;
    const nowMs = this.nowFn();
    if (this.backoffUntilMs !== null && nowMs < this.backoffUntilMs) {
      this.scheduleNext(this.backoffUntilMs - nowMs, 'rate_limit_backoff');
      return;
    }
    this.scheduleNext(Math.max(0, delayMs), reason);
  }

  /** Local 1Hz-safe cursor interpolation with 0 network calls. */
  getInterpolatedPlayback(nowMs = this.nowFn()): {
    isPlaying: boolean;
    elapsedSec: number;
    durationSec: number;
    trackId: string | null;
    payload: MediaNowPlayingPayload | null;
  } {
    const durationSec = Math.round(this.anchor.durationMs / 1000);
    if (!this.anchor.isPlaying || this.anchor.anchoredAtMs <= 0) {
      return {
        isPlaying: this.anchor.isPlaying,
        elapsedSec: Math.round(this.anchor.progressMs / 1000),
        durationSec,
        trackId: this.currentTrackId,
        payload: this.anchor.payload,
      };
    }
    const deltaMs = Math.max(0, nowMs - this.anchor.anchoredAtMs);
    const interpolatedMs =
      this.anchor.durationMs > 0
        ? Math.min(this.anchor.durationMs, this.anchor.progressMs + deltaMs)
        : this.anchor.progressMs + deltaMs;
    return {
      isPlaying: true,
      elapsedSec: Math.round(interpolatedMs / 1000),
      durationSec,
      trackId: this.currentTrackId,
      payload: this.anchor.payload
        ? { ...this.anchor.payload, elapsedSec: Math.round(interpolatedMs / 1000) }
        : null,
    };
  }

  getStatus(): SpotifyPollerStatus {
    const interp = this.getInterpolatedPlayback();
    return {
      configured: this.isConfigured(),
      running: this.running,
      gatedActive: this.isGatedActive(),
      activeGates: Array.from(this.gates),
      pollCount: this.pollCount,
      consecutive429s: this.consecutive429s,
      quotaExceeded: this.quotaExceeded,
      backoffUntilMs: this.backoffUntilMs,
      lastPollAtMs: this.lastPollAtMs,
      lastScheduledDelayMs: this.lastScheduledDelayMs,
      lastScheduleReason: this.lastScheduleReason,
      boundaryRetryPending: this.boundaryRetryPending,
      currentTrackId: this.currentTrackId,
      isPlaying: this.anchor.isPlaying,
      mediaType: this.anchor.mediaType,
      interpolatedElapsedSec: interp.elapsedSec,
      durationSec: interp.durationSec,
    };
  }

  /** Execute one adaptive currently-playing poll cycle and schedule the next wake. */
  async pollOnce(reason: SpotifyPollReason = this.pendingReason): Promise<MediaNowPlayingPayload | null> {
    if (!this.isConfigured() || !this.isGatedActive()) {
      return null;
    }

    const nowMs = this.nowFn();
    if (this.backoffUntilMs !== null && nowMs < this.backoffUntilMs) {
      if (this.running) {
        this.scheduleNext(this.backoffUntilMs - nowMs, 'rate_limit_backoff');
      }
      return null;
    }

    this.inFlight = true;
    this.pollCount += 1;
    this.lastPollAtMs = nowMs;

    try {
      const res = await this.authedFetch(
        `${SPOTIFY_API_BASE}/me/player/currently-playing?additional_types=track,episode`,
        { method: 'GET' },
      );

      if (res.status === 429) {
        await this.handle429(res);
        return null;
      }

      if (res.status === 204) {
        this.resetBackoff();
        this.boundaryRetryPending = false;
        const payload = this.buildStoppedPayload(nowMs);
        this.anchor = {
          isPlaying: false,
          mediaType: 'unknown',
          progressMs: 0,
          durationMs: 0,
          anchoredAtMs: nowMs,
          payload,
        };
        this.currentTrackId = null;
        this.emitNowPlaying(payload, nowMs);
        if (this.running && this.isGatedActive()) {
          this.scheduleNext(this.idleRecheckMs, 'idle_recheck');
        }
        return payload;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`Spotify currently-playing HTTP ${res.status}: ${text.slice(0, 200)}`);
        this.onError?.(err);
        if (this.running && this.isGatedActive()) {
          this.scheduleNext(this.heartbeatMs, 'heartbeat');
        }
        return null;
      }

      this.resetBackoff();
      const body = (await res.json()) as SpotifyCurrentlyPlayingResponse;
      return this.processCurrentlyPlaying(body, reason, this.nowFn());
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      if (this.running && this.isGatedActive()) {
        this.scheduleNext(this.heartbeatMs, 'heartbeat');
      }
      return null;
    } finally {
      this.inFlight = false;
    }
  }

  // ---------- Spotify Connect Playback Commands ----------

  async play(targetSpotifyDeviceId?: string): Promise<SpotifyCommandResult> {
    return this.sendConnectCommand('play', 'PUT', '/me/player/play', targetSpotifyDeviceId);
  }

  async pause(targetSpotifyDeviceId?: string): Promise<SpotifyCommandResult> {
    return this.sendConnectCommand('pause', 'PUT', '/me/player/pause', targetSpotifyDeviceId);
  }

  async next(targetSpotifyDeviceId?: string): Promise<SpotifyCommandResult> {
    return this.sendConnectCommand('next', 'POST', '/me/player/next', targetSpotifyDeviceId);
  }

  async previous(targetSpotifyDeviceId?: string): Promise<SpotifyCommandResult> {
    return this.sendConnectCommand('previous', 'POST', '/me/player/previous', targetSpotifyDeviceId);
  }

  private async sendConnectCommand(
    action: SpotifyCommandResult['action'],
    method: 'PUT' | 'POST',
    path: string,
    targetSpotifyDeviceId?: string,
  ): Promise<SpotifyCommandResult> {
    if (!this.isConfigured()) {
      return { ok: false, status: 401, action, error: 'Spotify poller has no access token configured' };
    }
    const query = targetSpotifyDeviceId ? `?device_id=${encodeURIComponent(targetSpotifyDeviceId)}` : '';
    try {
      const res = await this.authedFetch(`${SPOTIFY_API_BASE}${path}${query}`, { method });
      if (res.status === 429) {
        const retryAfterMs = await this.handle429(res);
        return { ok: false, status: 429, action, error: 'Rate limited', retryAfterMs };
      }
      if (!res.ok && res.status !== 204) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          action,
          error: res.status === 403 ? 'Spotify Premium required for playback control' : text || `HTTP ${res.status}`,
        };
      }
      this.resetBackoff();
      this.lastUserControlAtMs = this.nowFn();
      this.boundaryRetryPending = false;
      if (this.running && this.isGatedActive()) {
        this.scheduleNext(this.postCommandRefreshMs, 'post_command');
      }
      return { ok: true, status: res.status, action };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        action,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // ---------- Core Adaptive Scheduling & Normalization ----------

  private processCurrentlyPlaying(
    data: SpotifyCurrentlyPlayingResponse,
    reason: SpotifyPollReason,
    nowMs: number,
  ): MediaNowPlayingPayload {
    const playingType = data.currently_playing_type ?? 'unknown';
    const isPlaying = Boolean(data.is_playing);
    const progressMs = Math.max(0, data.progress_ms ?? 0);
    const prevTrackId = this.currentTrackId;

    // Ad handling (`currently_playing_type === 'ad'` or `item === null`)
    if (playingType === 'ad' || !data.item) {
      this.boundaryRetryPending = false;
      this.currentTrackId = null;
      const payload: MediaNowPlayingPayload = {
        sourceDeviceId: data.device?.id ?? this.deviceId,
        sourceKind: this.inferSourceKind(data.device?.type),
        isPlaying,
        playbackRate: isPlaying ? 1 : 0,
        mediaType: 'unknown',
        trackId: null,
        albumId: null,
        title: playingType === 'ad' ? 'Advertisement' : null,
        artist: playingType === 'ad' ? 'Spotify' : null,
        durationSec: 0,
        elapsedSec: Math.round(progressMs / 1000),
        provider: 'spotify',
        lastUserControlAtMs: this.lastUserControlAtMs || nowMs,
      };
      this.anchor = {
        isPlaying,
        mediaType: 'unknown',
        progressMs,
        durationMs: 0,
        anchoredAtMs: nowMs,
        payload,
      };
      this.emitNowPlaying(payload, nowMs);
      if (this.running && this.isGatedActive()) {
        this.scheduleNext(playingType === 'ad' ? 15_000 : this.heartbeatMs, 'ad_recheck');
      }
      return payload;
    }

    const item = data.item;
    const isEpisode = playingType === 'episode' || item.type === 'episode';
    const durationMs = Math.max(0, item.duration_ms ?? 0);
    const trackId = item.id ?? null;
    const title = item.name ?? null;
    const artist = isEpisode
      ? (item.show?.name ?? 'Podcast')
      : (item.artists?.map((a) => a.name).filter(Boolean).join(', ') || null);
    const albumId = isEpisode ? (item.show?.id ?? null) : (item.album?.id ?? null);
    const mediaType: MediaNowPlayingPayload['mediaType'] = isEpisode ? 'podcast' : 'music';
    const images = isEpisode ? (item.show?.images ?? []) : (item.album?.images ?? []);
    const sortedImages = images
      .filter((img): img is { url: string; width?: number } => typeof img.url === 'string' && img.url.startsWith('https://'))
      .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    const artworkUrl =
      (sortedImages.find((i) => (i.width ?? 0) >= 120) ?? sortedImages[sortedImages.length - 1])?.url ?? null;

    const sourceKind = this.inferSourceKind(data.device?.type);
    const payload: MediaNowPlayingPayload = {
      sourceDeviceId: data.device?.id ?? this.deviceId,
      sourceKind,
      isPlaying,
      playbackRate: isPlaying ? 1 : 0,
      mediaType,
      trackId,
      albumId,
      title,
      artist,
      durationSec: Math.round(durationMs / 1000),
      elapsedSec: Math.round(progressMs / 1000),
      provider: 'spotify',
      sourceLabel: 'Spotify',
      artworkUrl,
      isUnattendedRemoteSpeaker: sourceKind === 'external_speaker',
      lastUserControlAtMs: this.lastUserControlAtMs || nowMs,
    };

    this.currentTrackId = trackId;
    this.anchor = {
      isPlaying,
      mediaType,
      progressMs,
      durationMs,
      anchoredAtMs: nowMs,
      payload,
    };
    this.emitNowPlaying(payload, nowMs);

    // Schedule next adaptive wake
    if (this.running && this.isGatedActive()) {
      if (!isPlaying) {
        this.boundaryRetryPending = false;
        this.scheduleNext(this.idleRecheckMs, 'idle_recheck');
      } else if (
        reason === 'boundary' &&
        trackId !== null &&
        trackId === prevTrackId &&
        !this.boundaryRetryPending
      ) {
        // Track cursor hasn't flipped server-side yet: perform exactly 1 fast retry at +1500ms!
        this.boundaryRetryPending = true;
        this.scheduleNext(this.fastRetryMs, 'boundary_retry');
      } else {
        this.boundaryRetryPending = false;
        const remainingMs = Math.max(0, durationMs - progressMs);
        const rawBoundaryWait = Math.max(
          this.minBoundaryMs,
          remainingMs + this.boundaryBufferMs - this.crossfadeMs,
        );
        if (durationMs > 0 && rawBoundaryWait <= this.heartbeatMs) {
          this.scheduleNext(rawBoundaryWait, 'boundary');
        } else {
          this.scheduleNext(this.heartbeatMs, 'heartbeat');
        }
      }
    }

    return payload;
  }

  private async authedFetch(url: string, init: RequestInit): Promise<Response> {
    if (!this.accessToken && this.refreshToken && this.clientId) {
      await this.refreshAccessToken();
    }

    const doReq = () =>
      this.fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init.headers ?? {}),
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
      });

    let res = await doReq();
    if (res.status === 401 && this.refreshToken && this.clientId) {
      const refreshed = await this.refreshAccessToken();
      if (refreshed) {
        res = await doReq();
      }
    }
    return res;
  }

  private async refreshAccessToken(): Promise<boolean> {
    if (!this.refreshToken || !this.clientId) return false;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
      client_id: this.clientId,
    });
    const res = await this.fetchImpl(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return false;
    this.accessToken = json.access_token;
    if (json.refresh_token) this.refreshToken = json.refresh_token;
    const expiresAtMs = this.nowFn() + (json.expires_in ?? 3600) * 1000;
    this.tokenExpiresAtMs = expiresAtMs;
    this.onTokenRefreshed?.({
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
      clientId: this.clientId,
      expiresAtMs,
    });
    return true;
  }

  private async handle429(res: Response): Promise<number> {
    this.consecutive429s += 1;
    const retryAfterHeader = res.headers.get('retry-after');
    const parsedSec = retryAfterHeader !== null ? Number(retryAfterHeader) : NaN;
    const baseMs = Number.isFinite(parsedSec) && parsedSec > 0 ? Math.round(parsedSec * 1000) : 2_000;

    let quotaExceeded = false;
    try {
      const body = (await res.json()) as { error?: { reason?: string } };
      if (body?.error?.reason === 'QUOTA_EXCEEDED') quotaExceeded = true;
    } catch {
      // Non-JSON 429 body is fine
    }
    this.quotaExceeded = quotaExceeded;

    const multiplier = Math.pow(2, this.consecutive429s - 1);
    const delayMs = Math.min(this.maxBackoffMs, Math.round(baseMs * multiplier));
    this.backoffUntilMs = this.nowFn() + delayMs;
    this.onRateLimited?.({
      retryAfterMs: delayMs,
      quotaExceeded,
      consecutive429s: this.consecutive429s,
    });

    if (this.running && this.isGatedActive()) {
      this.scheduleNext(delayMs, 'rate_limit_backoff');
    }
    return delayMs;
  }

  private resetBackoff(): void {
    this.consecutive429s = 0;
    this.quotaExceeded = false;
    this.backoffUntilMs = null;
  }

  private scheduleNext(delayMs: number, reason: SpotifyPollReason): void {
    this.clearTimer();
    const clampedDelay = Math.max(0, Math.round(delayMs));
    this.lastScheduledDelayMs = clampedDelay;
    this.lastScheduleReason = reason;
    this.pendingReason = reason;

    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pollOnce(reason);
    }, clampedDelay);
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emitNowPlaying(payload: MediaNowPlayingPayload, nowMs: number): void {
    const env: SignalEnvelope<MediaNowPlayingPayload> = {
      id: `spotify_${nowMs}_${this.pollCount}`,
      source: 'media.now_playing',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.96,
      deviceId: payload.sourceDeviceId,
      payload,
    };
    this.onNowPlaying?.(payload, env);
  }

  private buildStoppedPayload(nowMs: number): MediaNowPlayingPayload {
    return {
      sourceDeviceId: this.deviceId,
      sourceKind: 'iphone',
      isPlaying: false,
      playbackRate: 0,
      mediaType: 'unknown',
      trackId: null,
      albumId: null,
      title: null,
      artist: null,
      durationSec: 0,
      elapsedSec: 0,
      provider: 'spotify',
      lastUserControlAtMs: this.lastUserControlAtMs || nowMs,
    };
  }

  private inferSourceKind(deviceType?: string | null): MediaNowPlayingPayload['sourceKind'] {
    const t = (deviceType ?? '').toLowerCase();
    if (t === 'computer') return 'mac';
    if (t === 'speaker' || t === 'tv' || t === 'avr' || t === 'castvideo' || t === 'castaudio') {
      return 'external_speaker';
    }
    return 'iphone';
  }
}
