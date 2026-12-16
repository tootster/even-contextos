import type {
  ActiveMediaOwner,
  ContinuityMessage,
  HostPresencePayload,
  MediaNowPlayingPayload,
  MicHandoffState,
  PrimaryAttentionSurface,
} from '../types.js';

export interface HostRecord {
  hostId: string;
  hostName: string;
  os: 'macos' | 'windows' | 'linux';
  lastSeenMs: number;
  presence: HostPresencePayload;
  deskScore: number;
}

export interface MediaCandidate {
  deviceId: string;
  kind: 'iphone' | 'mac' | 'pc' | 'external_speaker';
  isPlaying: boolean;
  mediaType: MediaNowPlayingPayload['mediaType'];
  earbudsConnectedHere: boolean;
  isPrimaryAttentionSurface: boolean;
  inProximity: boolean;
  isUnattendedRemoteSpeaker: boolean;
  lastUserControlAtMs: number;
  controlEndpoint: string | null;
}

export function resolveActiveMediaOwner(
  candidates: MediaCandidate[],
  nowMs: number,
): ActiveMediaOwner {
  let best: { c: MediaCandidate; score: number } | null = null;
  for (const c of candidates) {
    if (!c.isPlaying) continue;
    const recency = Math.exp(-Math.max(0, (nowMs - c.lastUserControlAtMs) / 1000) / 180);
    const score =
      (c.earbudsConnectedHere ? 3.0 : 0) +
      (c.isPrimaryAttentionSurface ? 2.0 : 0) +
      1.5 * recency +
      (c.inProximity ? 1.0 : 0) -
      (c.isUnattendedRemoteSpeaker ? 5.0 : 0);
    if (score > 0 && (!best || score > best.score)) best = { c, score };
  }
  if (!best) {
    return { deviceId: null, kind: 'none', confidence: 0, controlEndpoint: null };
  }
  return {
    deviceId: best.c.deviceId,
    kind: best.c.kind,
    confidence: Math.min(1, best.score / 6.5),
    controlEndpoint: best.c.controlEndpoint,
  };
}

/**
 * Multi-Host Presence Arbiter (EC-50, EC-51, EC-52, EC-53)
 * Handles Mac + PC on same desk with 10s sticky hysteresis, full-screen reading keep-alive,
 * ad-hoc desktop Zoom/Slack calls, and clean Desk -> Walk handoff.
 */
export class DevicePresenceArbiter {
  private hosts = new Map<string, HostRecord>();
  private activeHostId: string | null = null;
  private activeHostLockedUntilMs = 0;

  ingestHostPresence(payload: HostPresencePayload, nowMs: number): void {
    const score = this.computeDeskScore(payload);
    this.hosts.set(payload.hostId, {
      hostId: payload.hostId,
      hostName: payload.hostName,
      os: payload.os,
      lastSeenMs: nowMs,
      presence: payload,
      deskScore: score,
    });
  }

  evaluate(params: {
    nowMs: number;
    outdoorWalkActive: boolean;
    phoneScreenActive: boolean;
    atDeskActive: boolean;
  }): {
    primarySurface: PrimaryAttentionSurface;
    activeHost: HostRecord | null;
    bestDeskScore: number;
    desktopCallActive: boolean;
    deskDepartureTriggered: boolean;
  } {
    const { nowMs, outdoorWalkActive, phoneScreenActive, atDeskActive } = params;

    // Expire stale hosts (> 60s)
    for (const [id, h] of this.hosts.entries()) {
      if (nowMs - h.lastSeenMs > 60_000) this.hosts.delete(id);
    }

    let best: HostRecord | null = null;
    for (const h of this.hosts.values()) {
      const score = this.computeDeskScore(h.presence, outdoorWalkActive);
      h.deskScore = score;
      if (!best || score > best.deskScore) best = h;
    }

    const prevHostId = this.activeHostId;

    // EC-53: Sticky 10s hysteresis when switching between two active hosts on the same desk
    if (best && best.deskScore >= 0.65) {
      const current = this.activeHostId ? this.hosts.get(this.activeHostId) : null;
      if (
        !current ||
        current.deskScore < 0.45 ||
        best.hostId === current.hostId ||
        (nowMs >= this.activeHostLockedUntilMs && best.deskScore > current.deskScore + 0.12)
      ) {
        if (best.hostId !== this.activeHostId) {
          this.activeHostId = best.hostId;
          this.activeHostLockedUntilMs = nowMs + 10_000;
        }
      }
    } else if (!best || best.deskScore < 0.30) {
      this.activeHostId = null;
    }

    const activeHost = this.activeHostId ? this.hosts.get(this.activeHostId) ?? null : null;
    const desktopCallActive = Boolean(
      activeHost &&
        !activeHost.presence.screenLocked &&
        (activeHost.presence.micInUse ||
          activeHost.presence.camInUse ||
          activeHost.presence.appCategory === 'comms_call'),
    );

    const deskDepartureTriggered = Boolean(prevHostId && !this.activeHostId);

    let primarySurface: PrimaryAttentionSurface = 'GLASSES_MOBILE';
    if (deskDepartureTriggered) {
      primarySurface = 'TRANSITIONING_HANDOFF';
    } else if (atDeskActive && activeHost && activeHost.deskScore >= 0.5) {
      primarySurface = 'DESKTOP_HOST';
    } else if (phoneScreenActive) {
      primarySurface = 'IPHONE';
    }

    return {
      primarySurface,
      activeHost,
      bestDeskScore: best?.deskScore ?? 0,
      desktopCallActive,
      deskDepartureTriggered,
    };
  }

  getHosts(): HostRecord[] {
    return Array.from(this.hosts.values());
  }

  private computeDeskScore(p: HostPresencePayload, outdoorWalkActive = false): number {
    // EC-50: Screen lock or walking away immediately collapses desk presence
    if (p.screenLocked || outdoorWalkActive || !p.proximityOk) return 0;

    // EC-51: Active call keeps desk active even if keyboard idle
    if (p.micInUse || p.camInUse || p.appCategory === 'comms_call') return 0.98;

    // Active typing/mousing
    if (p.hidIdleSec <= 45) return 0.95;

    // EC-52: Reading / watching full-screen media keeps desk active up to 10 min
    if (p.fullScreenMedia && p.hidIdleSec <= 600) return 0.80;
    if (p.hidIdleSec <= 120) return 0.72;

    return 0.15;
  }
}

export interface MicHandoffPrecheckContext {
  glassesConnected: boolean;
  isWearingGlasses: boolean;
  isInCase: boolean;
  nativeG2AppActive: boolean;
  glassesBatteryPct: number;
  isOnPhoneCall: boolean;
  hostOnline: boolean;
}

export interface MicHandoffStatus {
  state: MicHandoffState;
  sessionId: string | null;
  targetHostId: string | null;
  targetHostName: string | null;
  startedAtMs: number | null;
  partialTranscript: string;
  acceptedSelfFrames: number;
  droppedOtherFrames: number;
  noisyWarning: boolean;
  lastError: string | null;
}

/**
 * Glasses -> PC/Mac Live Mic Transcription Handoff FSM (EC-54, EC-55, EC-56)
 * Guarantees `audioControl(false)` on EVERY non-IDLE exit path and filters coworker speech.
 */
export class MicHandoffController {
  private state: MicHandoffState = 'IDLE';
  private sessionId: string | null = null;
  private targetHostId: string | null = null;
  private targetHostName: string | null = null;
  private startedAtMs: number | null = null;
  private armedAtMs: number | null = null;
  private lastSpeechAtMs: number | null = null;
  private autoEndpointSilenceMs = 2_200;
  private partialTranscript = '';
  private acceptedSelfFrames = 0;
  private droppedOtherFrames = 0;
  private recentFrameRoles: Array<'self' | 'other' | 'unknown'> = [];
  private lastError: string | null = null;

  public readonly watchdogMaxMs = 90_000;
  public readonly armTimeoutMs = 2_500;

  requestHandoff(
    req: Extract<ContinuityMessage, { type: 'MIC_HANDOFF_REQ' }>,
    precheck: MicHandoffPrecheckContext,
    hostName: string | null,
    nowMs: number,
  ): Extract<ContinuityMessage, { type: 'MIC_HANDOFF_ACK' | 'MIC_HANDOFF_NACK' }> {
    // EC-54: Strict hardware/etiquette pre-checks
    if (this.state !== 'IDLE') {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'ALREADY_ACTIVE' };
    }
    if (precheck.isInCase) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'GLASSES_IN_CASE' };
    }
    if (!precheck.isWearingGlasses || !precheck.glassesConnected) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'GLASSES_NOT_WORN' };
    }
    if (precheck.nativeG2AppActive) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'NATIVE_G2_APP_BUSY' };
    }
    if (precheck.glassesBatteryPct < 10) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'LOW_BATTERY' };
    }
    if (precheck.isOnPhoneCall) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'CALL_ACTIVE' };
    }
    if (!precheck.hostOnline) {
      return { type: 'MIC_HANDOFF_NACK', sessionId: req.sessionId, reason: 'HOST_OFFLINE' };
    }

    this.state = 'ARMING_BLE_MIC';
    this.sessionId = req.sessionId;
    this.targetHostId = req.targetHostId;
    this.targetHostName = hostName ?? req.targetHostId;
    this.startedAtMs = nowMs;
    this.armedAtMs = nowMs;
    this.lastSpeechAtMs = nowMs;
    this.autoEndpointSilenceMs = req.autoEndpointSilenceMs;
    this.partialTranscript = '';
    this.acceptedSelfFrames = 0;
    this.droppedOtherFrames = 0;
    this.recentFrameRoles = [];
    this.lastError = null;

    return {
      type: 'MIC_HANDOFF_ACK',
      sessionId: req.sessionId,
      mode: 'lan_pcm_stream',
      sampleRateHz: 16000,
    };
  }

  /** EC-56: Filters coworker speech frames (`speakerRole === 'other'`) before ASR commit. */
  ingestAudioFrame(
    speakerRole: 'self' | 'other' | 'unknown',
    nowMs: number,
  ): { forwardToAsr: boolean; noisyWarning: boolean } {
    if (this.state !== 'ARMING_BLE_MIC' && this.state !== 'STREAMING_TRANSCRIPTION') {
      return { forwardToAsr: false, noisyWarning: false };
    }
    if (this.state === 'ARMING_BLE_MIC') {
      this.state = 'STREAMING_TRANSCRIPTION';
    }

    this.recentFrameRoles.push(speakerRole);
    if (this.recentFrameRoles.length > 30) this.recentFrameRoles.shift();

    if (speakerRole === 'other') {
      this.droppedOtherFrames += 1;
      return { forwardToAsr: false, noisyWarning: this.isNoisy() };
    }

    this.acceptedSelfFrames += 1;
    if (speakerRole === 'self') this.lastSpeechAtMs = nowMs;
    return { forwardToAsr: true, noisyWarning: this.isNoisy() };
  }

  ingestTranscriptDelta(text: string, isFinal: boolean, nowMs: number): void {
    if (this.state === 'STREAMING_TRANSCRIPTION' || this.state === 'FINALIZING') {
      this.partialTranscript = text;
      this.lastSpeechAtMs = nowMs;
      if (isFinal) this.state = 'FINALIZING';
    }
  }

  tick(
    nowMs: number,
    safety: { glassesConnected: boolean; isWearingGlasses: boolean; isOnPhoneCall: boolean },
  ): { mustCloseMic: boolean; event: 'NONE' | 'AUTO_FINALIZE' | 'WATCHDOG_ABORT' | 'SAFETY_ABORT' } {
    if (this.state === 'IDLE') return { mustCloseMic: false, event: 'NONE' };

    // EC-55: Mid-sentence BLE disconnect / glasses removed / incoming call -> immediate abort + mic off
    if (!safety.glassesConnected || !safety.isWearingGlasses || safety.isOnPhoneCall) {
      this.abort('INTERRUPTED_BY_HARDWARE_OR_CALL');
      return { mustCloseMic: true, event: 'SAFETY_ABORT' };
    }

    if (this.state === 'ARMING_BLE_MIC' && this.armedAtMs !== null && nowMs - this.armedAtMs > this.armTimeoutMs) {
      this.abort('AUDIO_ARM_TIMEOUT');
      return { mustCloseMic: true, event: 'WATCHDOG_ABORT' };
    }

    if (this.startedAtMs !== null && nowMs - this.startedAtMs >= this.watchdogMaxMs) {
      this.abort('BATTERY_WATCHDOG_90S');
      return { mustCloseMic: true, event: 'WATCHDOG_ABORT' };
    }

    if (
      this.state === 'STREAMING_TRANSCRIPTION' &&
      this.autoEndpointSilenceMs > 0 &&
      this.lastSpeechAtMs !== null &&
      this.partialTranscript.trim().length > 0 &&
      nowMs - this.lastSpeechAtMs >= this.autoEndpointSilenceMs
    ) {
      this.state = 'FINALIZING';
      return { mustCloseMic: true, event: 'AUTO_FINALIZE' };
    }

    return { mustCloseMic: false, event: 'NONE' };
  }

  commit(finalText?: string): { finalText: string; mustCloseMic: true } {
    const text = (finalText ?? this.partialTranscript).trim();
    this.state = 'COMMITTED';
    this.resetToIdle();
    return { finalText: text, mustCloseMic: true };
  }

  abort(reason: string): { partialDraftSaved: string; mustCloseMic: true } {
    const draft = this.partialTranscript.trim();
    this.lastError = reason;
    this.state = 'ABORTED';
    this.resetToIdle();
    return { partialDraftSaved: draft, mustCloseMic: true };
  }

  private resetToIdle(): void {
    this.state = 'IDLE';
    this.sessionId = null;
    this.startedAtMs = null;
    this.armedAtMs = null;
    this.lastSpeechAtMs = null;
  }

  private isNoisy(): boolean {
    if (this.recentFrameRoles.length < 10) return false;
    const nonSelf = this.recentFrameRoles.filter((r) => r !== 'self').length;
    return nonSelf / this.recentFrameRoles.length > 0.6;
  }

  getStatus(): MicHandoffStatus {
    return {
      state: this.state,
      sessionId: this.sessionId,
      targetHostId: this.targetHostId,
      targetHostName: this.targetHostName,
      startedAtMs: this.startedAtMs,
      partialTranscript: this.partialTranscript,
      acceptedSelfFrames: this.acceptedSelfFrames,
      droppedOtherFrames: this.droppedOtherFrames,
      noisyWarning: this.isNoisy(),
      lastError: this.lastError,
    };
  }
}
