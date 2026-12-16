import {
  ALL_CARD_FAMILIES,
  ContextOSEngine,
  buildFullDayScenario,
  seedLearnedRoutine,
} from '@contextos/core';
import type {
  ActiveCardView,
  CardAction,
  CardFamily,
  ContinuityMessage,
  DayMapSnapshot,
  DecisionTrace,
  HostPresencePayload,
  MicHandoffStatus,
  PolicyRule,
  ReplayStep,
  SituationState,
} from '@contextos/core';

export type PovScene = 'home' | 'street' | 'desk' | 'meeting' | 'cafe' | 'gym' | 'tokyo';

export interface SimToast {
  id: string;
  tsMs: number;
  kind: 'info' | 'action' | 'veto' | 'ec';
  title: string;
  detail: string;
}

export interface BeamformerFrame {
  id: number;
  role: 'self' | 'other' | 'unknown';
  accepted: boolean;
  label: string;
  tsMs: number;
}

export interface CommittedDictation {
  id: string;
  tsMs: number;
  hostName: string;
  text: string;
  acceptedSelfFrames: number;
  droppedOtherFrames: number;
  status: 'COMMITTED' | 'DRAFT_SAVED';
}

export interface HardwareSwitches {
  isWearing: boolean;
  isInCase: boolean;
  ringConnected: boolean;
  nativeG2AppActive: boolean;
  crossingStreet: boolean;
  coworkerTalking: boolean;
  carPlayDriving: boolean;
  phoneScreenActive: boolean;
  glassesBatteryPct: number;
}

export interface RelayState {
  url: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  lastMessage: string | null;
}

export interface SimulatorUIState {
  simNowMs: number;
  clockRunning: boolean;
  snapshot: DayMapSnapshot;
  micStatus: MicHandoffStatus;
  activeScene: PovScene;
  manualSceneOverride: PovScene | null;
  activeStepIndex: number;
  autoPlayingDay: boolean;
  switches: HardwareSwitches;
  contextMenuOpen: boolean;
  menuSelectedIdx: number;
  toasts: SimToast[];
  lastGestureNote: string | null;
  lastGestureAtMs: number;
  ringPulseAtMs: number;
  soundEnabled: boolean;
  beamformerFrames: BeamformerFrame[];
  macDraftBuffer: string;
  committedDictations: CommittedDictation[];
  relay: RelayState;
  banditWeightsByFamily: Record<CardFamily, number[]>;
  activeHosts: ReturnType<ContextOSEngine['presenceArbiter']['getHosts']>;
  activeMediaSourceMode: 'iphone_airpods' | 'mac_spotify' | 'homepod_unattended';
  multiHostSecondPcActive: boolean;
  macScreenLocked: boolean;
  navRouteLabel: string | null;
}

interface EnvState {
  lat: number;
  lon: number;
  accuracyM: number;
  speedMps: number;
  courseDeg?: number;
  headingDeg?: number;
  displacementM: number;
  wifiConnected: boolean;
  radioHashes: string[];
  walking: boolean;
  stationary: boolean;
  automotive: boolean;
  cadence: number;
  outputPort: 'earbuds' | 'car' | 'speaker' | 'airplay' | 'remote';
  focusName: string | null;
  isFocused: boolean;
  isOnPhoneCall: boolean;
  macPresence: HostPresencePayload | null;
  pcPresence: HostPresencePayload | null;
  mediaPlaying: boolean;
  mediaType: 'music' | 'podcast' | 'video' | 'unknown';
  mediaOwnerMode: 'iphone_airpods' | 'mac_spotify' | 'homepod_unattended';
  trackId: string | null;
  albumId: string | null;
  title: string | null;
  artist: string | null;
  durationSec: number;
  elapsedSec: number;
  weather: {
    tempC: number;
    condition: string;
    precipMmPerHr: number;
    precipNext15mMmPerHr: number;
    precipDeltaMmPerHr: number;
    rainStartsInMin: number | null;
  } | null;
}

const CURATED_TRACKS = [
  { id: 'trk_midnight', albumId: 'alb_hurry', title: 'Midnight City', artist: 'M83', durationSec: 243 },
  { id: 'trk_veridis', albumId: 'alb_discovery', title: 'Veridis Quo', artist: 'Daft Punk', durationSec: 345 },
  { id: 'trk_teardrop', albumId: 'alb_mezzanine', title: 'Teardrop', artist: 'Massive Attack', durationSec: 330 },
  { id: 'trk_breathe', albumId: 'alb_genetic', title: 'Breathe', artist: 'Telepopmusik', durationSec: 279 },
  { id: 'trk_intro_xx', albumId: 'alb_xx', title: 'Intro', artist: 'The xx', durationSec: 127 },
  { id: 'trk_resonance', albumId: 'alb_odyssey', title: 'Resonance', artist: 'HOME', durationSec: 212 },
  { id: 'trk_time_hans', albumId: 'alb_inception', title: 'Time', artist: 'Hans Zimmer', durationSec: 275 },
  { id: 'trk_nightcall', albumId: 'alb_outrun', title: 'Nightcall', artist: 'Kavinsky', durationSec: 258 },
];

const USER_SPEECH_CHUNKS = [
  'Ship the ContextOS G2 build',
  'with 3-second adaptive glance dwell',
  'and verify zero cross-context bandit bleed',
  'before Friday design review.',
];

const COWORKER_CHUNKS = [
  '[Coworker] Hey are we grabbing coffee?',
  '[Coworker] Wait check Slack #hardware',
  '[Coworker] Anyone seen the charger?',
];

export const BASE_MORNING_MS = new Date('2026-12-16T07:45:00').getTime();

function playHapticBeep(kind: 'tap' | 'dismiss' | 'alert' = 'tap'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (kind === 'tap') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.055);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
      osc.start();
      osc.stop(ctx.currentTime + 0.085);
    } else if (kind === 'dismiss') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.06);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
      osc.start();
      osc.stop(ctx.currentTime + 0.075);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
      osc.start();
      osc.stop(ctx.currentTime + 0.095);
    }
    setTimeout(() => {
      void ctx.close();
    }, 180);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export class StudioSimulatorController {
  public engine!: ContextOSEngine;
  public readonly scenarioSteps: ReplayStep[] = buildFullDayScenario(BASE_MORNING_MS);

  private listeners = new Set<() => void>();
  private simNowMs = BASE_MORNING_MS;
  private clockRunning = true;
  private realTimer: number | null = null;
  private autoPlayTimer: number | null = null;
  private scriptTimers: number[] = [];
  private sigSeq = 0;
  private trackCursor = 0;
  private frameSeq = 0;
  private lastHeartbeatMs = 0;

  private activeScene: PovScene = 'home';
  private manualSceneOverride: PovScene | null = null;
  private activeStepIndex = -1;
  private autoPlayingDay = false;
  private contextMenuOpen = false;
  private menuSelectedIdx = 0;
  private toasts: SimToast[] = [];
  private lastGestureNote: string | null = null;
  private lastGestureAtMs = 0;
  private ringPulseAtMs = 0;
  private soundEnabled = true;
  private beamformerFrames: BeamformerFrame[] = [];
  private macDraftBuffer = '';
  private committedDictations: CommittedDictation[] = [];
  private navRouteLabel: string | null = null;

  private ws: WebSocket | null = null;
  private relay: RelayState = {
    url: typeof window !== 'undefined' && window.location.hostname
      ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:8787/ws`
      : 'ws://localhost:8787/ws',
    status: 'disconnected',
    lastMessage: null,
  };

  private switches: HardwareSwitches = {
    isWearing: true,
    isInCase: false,
    ringConnected: true,
    nativeG2AppActive: false,
    crossingStreet: false,
    coworkerTalking: false,
    carPlayDriving: false,
    phoneScreenActive: false,
    glassesBatteryPct: 96,
  };

  private env!: EnvState;
  private cachedState: SimulatorUIState | null = null;

  constructor() {
    this.resetWorld(false);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  start(): void {
    if (this.realTimer !== null) return;
    this.realTimer = window.setInterval(() => {
      if (!this.clockRunning) return;
      this.stepRealtime(100);
    }, 100);
  }

  destroy(): void {
    if (this.realTimer !== null) {
      window.clearInterval(this.realTimer);
      this.realTimer = null;
    }
    this.stopAutoPlayDay();
    this.clearScriptTimers();
    this.disconnectRelay();
  }

  getState(): SimulatorUIState {
    if (this.cachedState) return this.cachedState;
    const snapshot = this.engine.getDayMapSnapshot(this.simNowMs);
    const banditWeightsByFamily = {} as Record<CardFamily, number[]>;
    for (const fam of ALL_CARD_FAMILIES) {
      banditWeightsByFamily[fam] = Array.from(this.engine.bandits[fam].getThetaEstimate());
    }
    this.cachedState = {
      simNowMs: this.simNowMs,
      clockRunning: this.clockRunning,
      snapshot,
      micStatus: this.engine.micHandoff.getStatus(),
      activeScene: this.manualSceneOverride ?? this.activeScene,
      manualSceneOverride: this.manualSceneOverride,
      activeStepIndex: this.activeStepIndex,
      autoPlayingDay: this.autoPlayingDay,
      switches: { ...this.switches },
      contextMenuOpen: this.contextMenuOpen,
      menuSelectedIdx: this.menuSelectedIdx,
      toasts: [...this.toasts],
      lastGestureNote: this.lastGestureNote,
      lastGestureAtMs: this.lastGestureAtMs,
      ringPulseAtMs: this.ringPulseAtMs,
      soundEnabled: this.soundEnabled,
      beamformerFrames: [...this.beamformerFrames],
      macDraftBuffer: this.macDraftBuffer,
      committedDictations: [...this.committedDictations],
      relay: { ...this.relay },
      banditWeightsByFamily,
      activeHosts: this.engine.presenceArbiter.getHosts(),
      activeMediaSourceMode: this.env.mediaOwnerMode,
      multiHostSecondPcActive: Boolean(this.env.pcPresence && !this.env.pcPresence.screenLocked),
      macScreenLocked: Boolean(this.env.macPresence?.screenLocked),
      navRouteLabel: this.navRouteLabel,
    };
    return this.cachedState;
  }

  private emit(): void {
    this.cachedState = null;
    for (const fn of this.listeners) fn();
  }

  private pushToast(kind: SimToast['kind'], title: string, detail: string): void {
    this.toasts = [
      { id: `t_${Date.now()}_${++this.sigSeq}`, tsMs: this.simNowMs, kind, title, detail },
      ...this.toasts,
    ].slice(0, 6);
  }

  private clearScriptTimers(): void {
    for (const id of this.scriptTimers) window.clearTimeout(id);
    this.scriptTimers = [];
  }

  // ---------- World Initialization & Reset ----------

  resetWorld(notify = true): void {
    this.stopAutoPlayDay();
    this.clearScriptTimers();
    this.simNowMs = BASE_MORNING_MS;
    this.lastHeartbeatMs = BASE_MORNING_MS;
    this.activeStepIndex = -1;
    this.activeScene = 'home';
    this.manualSceneOverride = null;
    this.contextMenuOpen = false;
    this.menuSelectedIdx = 0;
    this.beamformerFrames = [];
    this.macDraftBuffer = '';
    this.navRouteLabel = null;
    this.trackCursor = 0;

    this.switches = {
      isWearing: true,
      isInCase: false,
      ringConnected: true,
      nativeG2AppActive: false,
      crossingStreet: false,
      coworkerTalking: false,
      carPlayDriving: false,
      phoneScreenActive: false,
      glassesBatteryPct: 96,
    };

    this.env = {
      lat: 37.7749,
      lon: -122.4194,
      accuracyM: 10,
      speedMps: 0,
      displacementM: 0,
      wifiConnected: true,
      radioHashes: ['wifi_home_5g'],
      walking: false,
      stationary: true,
      automotive: false,
      cadence: 0,
      outputPort: 'earbuds',
      focusName: null,
      isFocused: false,
      isOnPhoneCall: false,
      macPresence: null,
      pcPresence: null,
      mediaPlaying: false,
      mediaType: 'unknown',
      mediaOwnerMode: 'iphone_airpods',
      trackId: null,
      albumId: null,
      title: null,
      artist: null,
      durationSec: 0,
      elapsedSec: 0,
      weather: {
        tempC: 17,
        condition: 'Partly Cloudy',
        precipMmPerHr: 0,
        precipNext15mMmPerHr: 0,
        precipDeltaMmPerHr: 0,
        rainStartsInMin: null,
      },
    };

    this.engine = new ContextOSEngine({
      nowMs: this.simNowMs,
      deterministicBandit: false,
      callbacks: {
        onCardAction: (action: CardAction, active: ActiveCardView) => {
          this.handleExecutedCardAction(action, active);
        },
        onMicHandoffControl: ({ openMic, status }) => {
          if (!openMic && status.lastError) {
            if (this.macDraftBuffer.trim().length > 0) {
              this.committedDictations = [
                {
                  id: `dic_${Date.now()}_${++this.sigSeq}`,
                  tsMs: this.simNowMs,
                  hostName: status.targetHostName ?? 'MacBook Pro',
                  text: this.macDraftBuffer.trim(),
                  acceptedSelfFrames: status.acceptedSelfFrames,
                  droppedOtherFrames: status.droppedOtherFrames,
                  status: 'DRAFT_SAVED' as const,
                },
                ...this.committedDictations,
              ].slice(0, 12);
            }
            this.pushToast(
              'veto',
              `BLE Mic Auto-Closed (${status.lastError})`,
              'EC-55: audioControl(false) invoked immediately; partial draft preserved.',
            );
          }
        },
        onContinuityOutbound: (msg: ContinuityMessage) => {
          this.forwardToRelay({ kind: 'continuity_outbound', payload: msg });
        },
        onDecisionLogged: (trace: DecisionTrace) => {
          this.forwardToRelay({ kind: 'decision', payload: trace });
        },
      },
    });

    seedLearnedRoutine(this.engine, this.simNowMs);

    // Warm up Morning at Home cleanly so lenses start 100% optically clear / SILENT
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.simNowMs += 2_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    this.toasts = [];
    this.pushToast(
      'info',
      'Even G2 Waveguide Ready · SILENT',
      '14-day routine seeded (Home, Studio HQ, Sightglass, Equinox). Lenses stay 100% clear until context warrants a 3s glance.',
    );
    if (notify) this.emit();
  }

  private handleExecutedCardAction(action: CardAction, _active: ActiveCardView): void {
    if (this.soundEnabled) playHapticBeep('tap');
    if (action.command === 'media_next') {
      this.pushToast('action', 'Ring Tap -> Next Track', `Routed to ${action.targetHostId ?? 'iPhone AirPods'}`);
      const tId = window.setTimeout(() => {
        this.injectNextTrackOnCurrentDevice(false);
      }, 650);
      this.scriptTimers.push(tId);
    } else if (action.command === 'media_play_pause') {
      this.env.mediaPlaying = !this.env.mediaPlaying;
      this.pushToast('action', this.env.mediaPlaying ? 'Playback Resumed' : 'Playback Paused', `Controlled via Even R1`);
    } else if (action.command === 'start_walk_nav') {
      const dest = (action.meta?.label as string | undefined) ?? 'Studio HQ';
      this.navRouteLabel = `Walking to ${dest} · Turn-by-turn armed`;
      this.pushToast('action', `Walk Nav Armed -> ${dest}`, '1-tap Ring confirmation logged (+1.0 bandit reward).');
    } else if (action.command === 'open_meeting_brief') {
      this.pushToast('action', 'Meeting Brief Expanded', 'Alex & Maya · Finalize R1 ring dwell + ANCS spec.');
    }
  }

  // ---------- Realtime Clock & Heartbeat ----------

  private stepRealtime(dtMs: number): void {
    this.simNowMs += dtMs;
    if (this.env.mediaPlaying && this.env.durationSec > 0) {
      this.env.elapsedSec = Math.min(this.env.durationSec, this.env.elapsedSec + dtMs / 1000);
    }
    if (this.simNowMs - this.lastHeartbeatMs >= 1_200) {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.lastHeartbeatMs = this.simNowMs;
    }
    this.engine.tick(this.simNowMs);
    this.emit();
  }

  toggleClockRunning(): void {
    this.clockRunning = !this.clockRunning;
    this.emit();
  }

  toggleSound(): void {
    this.soundEnabled = !this.soundEnabled;
    this.emit();
  }

  advanceTimeMs(deltaMs: number, label?: string): void {
    const steps = deltaMs > 60_000 ? 3 : 2;
    const stepDt = Math.round(deltaMs / steps);
    for (let i = 0; i < steps; i++) {
      this.simNowMs += stepDt;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    }
    if (label) this.pushToast('info', `Clock Advanced ${label}`, 'Signals refreshed & attention buckets refilled.');
    this.emit();
  }

  setManualScene(scene: PovScene | null): void {
    this.manualSceneOverride = scene;
    this.emit();
  }

  // ---------- Signal Injection Helpers ----------

  private sig(source: Parameters<ContextOSEngine['ingestSignal']>[0]['source'], payload: unknown, rawConfidence = 0.96, deviceId?: string): void {
    this.engine.ingestSignal({
      id: `sim_${source}_${this.simNowMs}_${++this.sigSeq}`,
      source,
      deviceId,
      observedAtMs: this.simNowMs,
      receivedAtMs: this.simNowMs,
      rawConfidence,
      payload,
    });
  }

  private emitEnvironmentHeartbeat(nowMs: number): void {
    this.simNowMs = nowMs;
    this.sig('glasses.status', {
      connectType: 'connected',
      isWearing: this.switches.isWearing,
      isInCase: this.switches.isInCase,
      isCharging: this.switches.isInCase,
      batteryLevel: this.switches.glassesBatteryPct,
      ringConnected: this.switches.ringConnected,
      ringBatteryLevel: this.switches.ringConnected ? 88 : null,
    }, 1.0);

    this.sig('glasses.foreground', {
      nativeG2AppActive: this.switches.nativeG2AppActive,
      reason: this.switches.nativeG2AppActive ? 'foreground_enter' : 'foreground_exit',
    }, 0.99);

    this.sig('glasses.imu', {
      x: 0.2,
      y: this.switches.crossingStreet ? 42 : 0.4,
      z: this.env.walking ? 1.2 : 0.05,
      yawReversals3s: this.switches.crossingStreet ? 3 : 0,
      angularVelocityDegPerSec: this.switches.crossingStreet ? 34 : 2.1,
      pitchVarianceDeg: 0.8,
    }, 0.95);

    if (this.switches.coworkerTalking) {
      this.sig('glasses.audio_role', {
        speakerRole: 'other',
        direction: 14,
        energyRms: 0.48,
      }, 0.93);
    }

    this.sig('loc.gps', {
      lat: this.env.lat,
      lon: this.env.lon,
      horizontalAccuracyM: this.env.accuracyM,
      speedMps: this.switches.carPlayDriving ? 14.5 : this.env.speedMps,
      courseDeg: this.env.courseDeg,
      nearIntersectionM: this.switches.crossingStreet ? 4 : 95,
    }, 0.95);

    if (this.env.headingDeg !== undefined && this.env.displacementM > 0) {
      this.sig('loc.heading', {
        headingDeg: this.env.headingDeg,
        displacementM: this.env.displacementM,
      }, 0.9);
    }

    this.sig('motion.activity', {
      stationary: !this.switches.carPlayDriving && this.env.stationary,
      walking: !this.switches.carPlayDriving && this.env.walking,
      running: false,
      cycling: false,
      automotive: this.switches.carPlayDriving || this.env.automotive,
    }, 0.94);

    this.sig('motion.pedometer', {
      cadenceStepsPerSec: this.switches.carPlayDriving ? 0 : this.env.cadence,
    }, 0.95);

    this.sig('net.ambient_sig', {
      wifiConnected: this.env.wifiConnected,
      radioHashes: this.env.radioHashes,
      carPlayConnected: this.switches.carPlayDriving,
    }, 0.95);

    this.sig('audio.route', {
      outputPort: this.switches.carPlayDriving
        ? 'car'
        : this.env.mediaOwnerMode === 'homepod_unattended'
          ? 'airplay'
          : this.env.outputPort,
      portName: this.switches.carPlayDriving
        ? 'CarPlay'
        : this.env.mediaOwnerMode === 'homepod_unattended'
          ? 'Living Room HomePod'
          : 'AirPods Pro',
      isOtherAudioPlaying: this.env.mediaPlaying,
    }, 0.98);

    this.sig('os.focus', {
      isFocused: this.env.isFocused,
      focusName: this.env.focusName,
      isOnPhoneCall: this.env.isOnPhoneCall,
    }, 0.98);

    this.sig('os.phone_screen', {
      isScreenActive: this.switches.phoneScreenActive,
    }, 0.98);

    if (this.env.weather) {
      this.sig('env.weather', this.env.weather, 0.94);
    }

    if (this.env.macPresence) {
      this.engine.ingestContinuityMessage(
        {
          type: 'PRESENCE_HEARTBEAT',
          hostId: this.env.macPresence.hostId,
          hostName: this.env.macPresence.hostName,
          os: this.env.macPresence.os,
          observedAtMs: nowMs,
          screenLocked: this.env.macPresence.screenLocked,
          hidIdleSec: this.env.macPresence.hidIdleSec,
          appCategory: this.env.macPresence.appCategory,
          frontmostApp: this.env.macPresence.frontmostApp,
          micInUse: this.env.macPresence.micInUse,
          camInUse: this.env.macPresence.camInUse,
          fullScreenMedia: this.env.macPresence.fullScreenMedia,
          proximityOk: this.env.macPresence.proximityOk,
        },
        nowMs,
      );
    }

    if (this.env.pcPresence) {
      this.engine.ingestContinuityMessage(
        {
          type: 'PRESENCE_HEARTBEAT',
          hostId: this.env.pcPresence.hostId,
          hostName: this.env.pcPresence.hostName,
          os: this.env.pcPresence.os,
          observedAtMs: nowMs,
          screenLocked: this.env.pcPresence.screenLocked,
          hidIdleSec: this.env.pcPresence.hidIdleSec,
          appCategory: this.env.pcPresence.appCategory,
          frontmostApp: this.env.pcPresence.frontmostApp,
          micInUse: this.env.pcPresence.micInUse,
          camInUse: this.env.pcPresence.camInUse,
          fullScreenMedia: this.env.pcPresence.fullScreenMedia,
          proximityOk: this.env.pcPresence.proximityOk,
        },
        nowMs,
      );
    }

    if (this.env.mediaPlaying && this.env.trackId) {
      if (this.env.mediaOwnerMode === 'mac_spotify') {
        this.engine.ingestContinuityMessage(
          {
            type: 'MEDIA_STATE',
            hostId: 'macbook_pro',
            observedAtMs: nowMs,
            isPlaying: true,
            mediaType: this.env.mediaType,
            trackId: this.env.trackId,
            albumId: this.env.albumId,
            title: this.env.title,
            artist: this.env.artist,
            durationSec: this.env.durationSec,
            elapsedSec: this.env.elapsedSec,
            earbudsConnectedHere: true,
            lastUserControlAtMs: nowMs - 3_000,
          },
          nowMs,
        );
      } else {
        this.sig('media.now_playing', {
          sourceDeviceId: this.env.mediaOwnerMode === 'homepod_unattended' ? 'homepod_lr' : 'iphone',
          sourceKind: this.env.mediaOwnerMode === 'homepod_unattended' ? 'external_speaker' : 'iphone',
          isPlaying: true,
          playbackRate: 1,
          mediaType: this.env.mediaType,
          trackId: this.env.trackId,
          albumId: this.env.albumId,
          title: this.env.title,
          artist: this.env.artist,
          durationSec: this.env.durationSec,
          elapsedSec: this.env.elapsedSec,
          provider: 'spotify',
          isUnattendedRemoteSpeaker: this.env.mediaOwnerMode === 'homepod_unattended',
          earbudsConnectedHere: this.env.mediaOwnerMode === 'iphone_airpods',
          lastUserControlAtMs: nowMs - 2_000,
        }, 0.96);
      }
    }
  }

  private settleGateDwell(dwellMs: number): void {
    const chunks = Math.max(2, Math.ceil(dwellMs / 8_000));
    const dt = Math.round(dwellMs / chunks);
    for (let i = 0; i < chunks; i++) {
      this.simNowMs += dt;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    }
  }

  private clearActiveForCleanTrigger(): void {
    if (this.engine.getActiveCard()) {
      this.simNowMs += 9_500;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    } else {
      this.simNowMs += 9_000;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    }
  }

  // ---------- Hardware & Safety Veto Switches ----------

  updateSwitch<K extends keyof HardwareSwitches>(key: K, value: HardwareSwitches[K]): void {
    this.switches = { ...this.switches, [key]: value };
    if (key === 'isWearing' && value === false) {
      this.contextMenuOpen = false;
    }

    // Immediate signal + settle hysteresis smoothly so user sees instant physical response
    if (key === 'crossingStreet') {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      this.simNowMs += value ? 1_000 : 4_000;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      this.pushToast(
        value ? 'veto' : 'info',
        value ? 'Crosswalk Safety Veto Engaged (EC-17)' : 'Crosswalk Cleared',
        value
          ? 'Head-scan yaw oscillation + intersection <12m: HUD silenced; P1 cards deferred in queue.'
          : 'Safe walking resumed; queued P1 cards release automatically.',
      );
    } else if (key === 'coworkerTalking') {
      if (!value) {
        // Expire audio_role and exit activeSpeech cleanly -> triggers Attelia breakpoint boost!
        this.simNowMs += 22_000;
        this.emitEnvironmentHeartbeat(this.simNowMs);
        this.engine.tick(this.simNowMs);
        this.pushToast('info', 'Conversation Ended -> Breakpoint Boost!', 'EC-27 exited; Attelia post-conversation breakpoint (I(t) boost) active.');
      } else {
        this.emitEnvironmentHeartbeat(this.simNowMs);
        this.engine.tick(this.simNowMs);
        this.simNowMs += 2_600;
        this.emitEnvironmentHeartbeat(this.simNowMs);
        this.engine.tick(this.simNowMs);
        this.pushToast('veto', 'Coworker Speech Detected (EC-27)', 'G2 4-mic speakerRole="other" -> IN_CONVERSATION locks HUD silent.');
      }
    } else if (key === 'carPlayDriving') {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      if (!value) {
        this.simNowMs += 32_000;
        this.emitEnvironmentHeartbeat(this.simNowMs);
        this.engine.tick(this.simNowMs);
        this.pushToast('info', 'CarPlay Disconnected', 'Driving safety lock released.');
      } else {
        this.pushToast('veto', 'CarPlay Driving Lock Active (EC-20)', 'DRIVING situation engaged; all non-safety ambient HUD cards suppressed.');
      }
    } else if (key === 'isWearing') {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      this.pushToast(
        value ? 'info' : 'veto',
        value ? 'Glasses Put On' : 'Glasses Taken Off (EC-30 / EC-55)',
        value ? 'Waveguide optical HUD armed.' : 'Immediate GLASSES_NOT_WORN hard veto; active HUD & BLE mic closed.',
      );
    } else if (key === 'nativeG2AppActive') {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      this.pushToast(
        value ? 'veto' : 'info',
        value ? 'Native G2 Teleprompt Active (EC-34)' : 'Returned from Native G2 App',
        value ? 'ContextOS yields waveguide immediately; zero contention with native G2 app.' : 'Ambient context layer restored.',
      );
    } else if (key === 'glassesBatteryPct') {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      const pct = value as number;
      if (pct <= 5) {
        this.pushToast('veto', `Critical Battery ${pct}% (EC-31)`, 'P0 battery alert fires; all other cards vetoed.');
      } else if (pct < 15) {
        this.pushToast('ec', `Power Saver ${pct}% (EC-31)`, 'P2 ambient cards paused; only P0/P1 critical cues permitted.');
      }
    } else {
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    }

    this.emit();
  }

  // ---------- Physical R1 Ring & G2 Temple Gestures ----------

  triggerHardwareGesture(
    type: 'CLICK' | 'DOUBLE_CLICK' | 'SCROLL_UP' | 'SCROLL_DOWN' | 'LONG_PRESS',
    source: 'ring' | 'glasses_r' = 'ring',
  ): void {
    this.ringPulseAtMs = Date.now();
    this.lastGestureAtMs = Date.now();

    if (type === 'LONG_PRESS') {
      this.contextMenuOpen = !this.contextMenuOpen;
      this.menuSelectedIdx = 0;
      this.lastGestureNote = this.contextMenuOpen ? 'Native G2 Context Menu Opened' : 'Context Menu Closed';
      if (this.soundEnabled) playHapticBeep('alert');
      this.emit();
      return;
    }

    // If Native G2 Contextual Menu is open, route scroll/click to it!
    if (this.contextMenuOpen) {
      if (type === 'SCROLL_UP') {
        this.menuSelectedIdx = (this.menuSelectedIdx + 3) % 4;
        this.emit();
        return;
      }
      if (type === 'SCROLL_DOWN') {
        this.menuSelectedIdx = (this.menuSelectedIdx + 1) % 4;
        this.emit();
        return;
      }
      if (type === 'DOUBLE_CLICK') {
        this.contextMenuOpen = false;
        this.lastGestureNote = 'Context Menu Dismissed';
        this.emit();
        return;
      }
      if (type === 'CLICK') {
        this.selectContextMenuItem(this.menuSelectedIdx + 1);
        return;
      }
    }

    const res = this.engine.handleHardwareGesture({
      type,
      source: this.switches.ringConnected ? source : 'glasses_r',
      nowMs: this.simNowMs,
    });

    this.lastGestureNote = res.note ?? (res.handled ? type : 'IGNORED');
    if (res.handled) {
      if (type === 'DOUBLE_CLICK' && this.soundEnabled) playHapticBeep('dismiss');
      if ((type === 'SCROLL_UP' || type === 'SCROLL_DOWN') && this.soundEnabled) playHapticBeep('alert');
      if (type === 'CLICK' && !res.actionExecuted && this.soundEnabled) playHapticBeep('tap');
    } else if (res.note === 'IGNORED_WHILE_SILENT') {
      this.pushToast('ec', 'EC-33: Ignored Pocket Press While SILENT', 'Lone ring taps are ignored when HUD is clear. Long-press (L) opens Menu.');
    } else if (res.note === 'IGNORED_300MS_ARRIVAL_GRACE') {
      this.pushToast('ec', 'EC-33: 300ms Arrival Grace Guard', 'Click ignored within 300ms of card render to prevent accidental dismissal.');
    }
    this.emit();
  }

  selectActiveCardIndex(selectedIndex: number): void {
    this.ringPulseAtMs = Date.now();
    const res = this.engine.handleHardwareGesture({
      type: 'CLICK',
      source: this.switches.ringConnected ? 'ring' : 'glasses_r',
      nowMs: this.simNowMs,
      selectedIndex,
    });
    this.lastGestureNote = res.note ?? `SELECT_${selectedIndex}`;
    if (res.handled && !res.actionExecuted && this.soundEnabled) {
      playHapticBeep('tap');
    }
    this.emit();
  }

  selectContextMenuItem(itemId: number): void {
    this.contextMenuOpen = false;
    if (itemId === 4) {
      this.startMicHandoffDemo(true);
      return;
    }
    const active = this.engine.getActiveCard();
    if (active) {
      const res = this.engine.handleHardwareGesture({
        type: 'MENU_ITEM',
        source: this.switches.ringConnected ? 'ring' : 'glasses_r',
        nowMs: this.simNowMs,
        menuItemId: itemId,
      });
      this.lastGestureNote = res.note ?? `MENU_ITEM_${itemId}`;
      if (this.soundEnabled) playHapticBeep('tap');
      this.pushToast('action', `G2 Menu Selected: #${itemId}`, res.note ?? 'Preference updated');
    } else {
      // Apply to most recent decision in trace if HUD is silent!
      const latest = this.engine.getDecisions()[0];
      if (latest) {
        if (itemId === 1) this.rateDecision(latest.decisionId, 'up');
        else if (itemId === 2) this.rateDecision(latest.decisionId, 'down');
        else if (itemId === 3) this.pinNeverRuleForDecision(latest.decisionId);
      } else {
        this.pushToast('info', 'No Recent Card to Rate', 'Trigger a card first, then Long-Press (L) to train.');
      }
    }
    this.emit();
  }

  // ---------- Full-Day Scenario Stepper ----------

  runScenarioStep(index: number): void {
    const step = this.scenarioSteps[index];
    if (!step) return;

    this.clearScriptTimers();
    this.activeStepIndex = index;
    this.activeScene = step.scene;
    this.manualSceneOverride = null;
    this.contextMenuOpen = false;

    const targetMs = BASE_MORNING_MS + step.offsetMin * 60_000;
    this.simNowMs = Math.max(this.simNowMs + 10_000, targetMs);

    // Sync local env state from scenario step so subsequent real-time heartbeats stay faithful!
    this.switches.coworkerTalking = false;
    this.switches.crossingStreet = false;
    this.switches.carPlayDriving = false;
    this.switches.nativeG2AppActive = false;
    this.switches.isWearing = true;
    this.switches.isInCase = false;

    for (const s of step.signals) {
      const p = s.payload as Record<string, unknown>;
      if (s.source === 'loc.gps') {
        this.env.lat = Number(p.lat);
        this.env.lon = Number(p.lon);
        this.env.accuracyM = Number(p.horizontalAccuracyM ?? 10);
        this.env.speedMps = Number(p.speedMps ?? 0);
        this.env.courseDeg = p.courseDeg !== undefined ? Number(p.courseDeg) : undefined;
      } else if (s.source === 'loc.heading') {
        this.env.headingDeg = Number(p.headingDeg);
        this.env.displacementM = Number(p.displacementM);
      } else if (s.source === 'net.ambient_sig') {
        this.env.wifiConnected = Boolean(p.wifiConnected);
        this.env.radioHashes = (p.radioHashes as string[]) ?? [];
      } else if (s.source === 'motion.activity') {
        this.env.walking = Boolean(p.walking);
        this.env.stationary = Boolean(p.stationary);
        this.env.automotive = Boolean(p.automotive);
      } else if (s.source === 'motion.pedometer') {
        this.env.cadence = Number(p.cadenceStepsPerSec ?? 0);
      } else if (s.source === 'media.now_playing') {
        this.env.mediaPlaying = Boolean(p.isPlaying);
        this.env.mediaType = (p.mediaType as EnvState['mediaType']) ?? 'music';
        this.env.mediaOwnerMode = 'iphone_airpods';
        this.env.trackId = (p.trackId as string) ?? null;
        this.env.albumId = (p.albumId as string) ?? null;
        this.env.title = (p.title as string) ?? null;
        this.env.artist = (p.artist as string) ?? null;
        this.env.durationSec = Number(p.durationSec ?? 220);
        this.env.elapsedSec = Number(p.elapsedSec ?? 2);
      } else if (s.source === 'env.weather') {
        this.env.weather = p as EnvState['weather'];
      } else if (s.source === 'os.focus') {
        this.env.isFocused = Boolean(p.isFocused);
        this.env.focusName = (p.focusName as string | null) ?? null;
        this.env.isOnPhoneCall = Boolean(p.isOnPhoneCall);
      } else if (s.source === 'glasses.audio_role' && p.speakerRole === 'other') {
        this.switches.coworkerTalking = true;
      }
    }

    // Clear Mac presence if walking away
    if (step.scene === 'street' || step.scene === 'home') {
      this.env.macPresence = null;
    }

    // Ingest step signals directly
    for (let i = 0; i < step.signals.length; i++) {
      const s = step.signals[i];
      this.engine.ingestSignal({
        ...s,
        id: `step_${step.id}_${i}_${this.simNowMs}`,
        observedAtMs: this.simNowMs,
        receivedAtMs: this.simNowMs,
      });
    }

    for (const cm of step.continuity ?? []) {
      if (cm.type === 'PRESENCE_HEARTBEAT') {
        this.env.macPresence = {
          hostId: cm.hostId,
          hostName: cm.hostName,
          os: cm.os,
          screenLocked: cm.screenLocked,
          hidIdleSec: cm.hidIdleSec,
          appCategory: cm.appCategory,
          frontmostApp: cm.frontmostApp,
          micInUse: cm.micInUse,
          camInUse: cm.camInUse,
          fullScreenMedia: cm.fullScreenMedia,
          proximityOk: cm.proximityOk ?? true,
        };
      }
      this.engine.ingestContinuityMessage({ ...cm, observedAtMs: this.simNowMs } as ContinuityMessage, this.simNowMs);
    }

    this.engine.tick(this.simNowMs);

    // Advance just enough for step-specific hysteresis gates (walk 45s, desk 5s, convo 2.5s) WITHOUT expiring freshly popped cards!
    if (step.id === 'step_walk_commute') {
      this.settleGateDwell(47_000);
    } else if (step.id === 'step_desk_mac') {
      this.settleGateDwell(6_500);
    } else if (step.id === 'step_coworker_convo') {
      this.settleGateDwell(2_800);
    }

    this.pushToast('info', `${step.timeLabel} · ${step.label}`, step.description);
    this.emit();
  }

  nextScenarioStep(): void {
    const next = (this.activeStepIndex + 1) % this.scenarioSteps.length;
    if (next === 0 && this.activeStepIndex === this.scenarioSteps.length - 1) {
      this.resetWorld(false);
    }
    this.runScenarioStep(next);
  }

  toggleAutoPlayDay(): void {
    if (this.autoPlayingDay) {
      this.stopAutoPlayDay();
      this.emit();
      return;
    }
    this.autoPlayingDay = true;
    this.nextScenarioStep();
    this.autoPlayTimer = window.setInterval(() => {
      if (this.activeStepIndex >= this.scenarioSteps.length - 1) {
        this.stopAutoPlayDay();
        this.emit();
        return;
      }
      this.runScenarioStep(this.activeStepIndex + 1);
    }, 5_500);
    this.emit();
  }

  private stopAutoPlayDay(): void {
    this.autoPlayingDay = false;
    if (this.autoPlayTimer !== null) {
      window.clearInterval(this.autoPlayTimer);
      this.autoPlayTimer = null;
    }
  }

  // ---------- 12 Instant Trigger Deck Actions ----------

  triggerNewSongWalk(): void {
    this.clearScriptTimers();
    this.ensureOutdoorCommuteContext();
    // Advance past 90s music family cooldown so demo button always triggers crisply
    this.simNowMs += 95_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.injectNextTrackOnCurrentDevice(false);
  }

  private injectNextTrackOnCurrentDevice(isRapidSkip: boolean): void {
    const track = CURATED_TRACKS[this.trackCursor % CURATED_TRACKS.length];
    this.trackCursor += 1;
    const uniqueTrackId = `${track.id}_${this.trackCursor}`;

    this.env.mediaPlaying = true;
    this.env.mediaType = 'music';
    this.env.trackId = uniqueTrackId;
    this.env.albumId = isRapidSkip ? `alb_skip_${this.trackCursor}` : track.albumId;
    this.env.title = track.title;
    this.env.artist = track.artist;
    this.env.durationSec = track.durationSec;
    this.env.elapsedSec = isRapidSkip ? 3 : 2;

    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    const active = this.engine.getActiveCard();
    if (active) {
      this.pushToast('action', `♪ ${track.title} — ${track.artist}`, active.card.inPlaceUpdate ? 'EC-01 Skip-Burst in-place upgrade (0 extra tokens!)' : '3s waveguide card rendered — press Space to Skip!');
    } else {
      const latest = this.engine.getDecisions()[0];
      this.pushToast('veto', `Music Suppressed (${latest?.reasonCode ?? 'GATED'})`, 'Check Bandit Trainer / Safety Vetoes for exact reason.');
    }
    this.emit();
  }

  triggerRapidSkipBurst(): void {
    this.clearScriptTimers();
    this.ensureOutdoorCommuteContext();
    this.simNowMs += 95_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    // Track 1
    this.injectNextTrackOnCurrentDevice(true);
    // Track 2 (+650ms real, +1.5s virtual -> quick skip #1)
    this.scriptTimers.push(
      window.setTimeout(() => {
        this.simNowMs += 1_500;
        this.injectNextTrackOnCurrentDevice(true);
      }, 650),
    );
    // Track 3 (+1350ms real, +1.5s virtual -> quick skip #2 -> EC-01 SKIP MODE in-place!)
    this.scriptTimers.push(
      window.setTimeout(() => {
        this.simNowMs += 1_500;
        this.injectNextTrackOnCurrentDevice(true);
        this.pushToast('ec', 'EC-01 Rapid Skip Burst Collapsed', '3 skips in <25s collapsed in-place into SKIP MODE without consuming extra attention tokens!');
        this.emit();
      }, 1_350),
    );
  }

  triggerPodcastIgnored(): void {
    this.clearScriptTimers();
    this.ensureOutdoorCommuteContext();
    this.clearActiveForCleanTrigger();

    this.env.mediaPlaying = true;
    this.env.mediaType = 'podcast';
    this.env.mediaOwnerMode = 'iphone_airpods';
    this.env.trackId = `pod_${++this.sigSeq}`;
    this.env.title = 'Acquired: NVIDIA Deep Dive';
    this.env.artist = 'Ben Gilbert & David Rosenthal';
    this.env.durationSec = 3600;
    this.env.elapsedSec = 12;

    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    this.pushToast('ec', 'EC-03 Podcast Ignored · Lenses Stay SILENT', 'mediaType="podcast" (>900s) hard-excluded from ambient HUD popups.');
    this.emit();
  }

  triggerStartCommuteWalk(): void {
    this.clearScriptTimers();
    // Reset anchor at Home, then walk 140m NE toward Studio HQ
    this.activeScene = 'street';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;
    this.env.macPresence = null;
    this.env.isFocused = false;
    this.env.focusName = null;
    this.env.lat = 37.7749;
    this.env.lon = -122.4194;
    this.env.wifiConnected = true;
    this.env.radioHashes = ['wifi_home_5g'];
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.displacementM = 0;

    // Advance to a clean morning commute window past 15m walk_nav dedupe
    const curD = new Date(this.simNowMs);
    if (curD.getHours() < 7 || curD.getHours() > 10) {
      const nextMorning = new Date(this.simNowMs);
      nextMorning.setDate(nextMorning.getDate() + 1);
      nextMorning.setHours(8, 22, 0, 0);
      // Ensure weekday
      while (nextMorning.getDay() === 0 || nextMorning.getDay() === 6) {
        nextMorning.setDate(nextMorning.getDate() + 1);
      }
      this.simNowMs = nextMorning.getTime();
    } else {
      this.simNowMs += 16 * 60_000;
    }
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    // Step out NE toward Studio HQ
    this.env.wifiConnected = false;
    this.env.radioHashes = [];
    this.env.lat = 37.7766;
    this.env.lon = -122.4176;
    this.env.speedMps = 1.44;
    this.env.courseDeg = 41;
    this.env.headingDeg = 41;
    this.env.displacementM = 145;
    this.env.walking = true;
    this.env.stationary = false;
    this.env.cadence = 1.88;

    this.settleGateDwell(48_000);

    const active = this.engine.getActiveCard();
    if (active) {
      this.pushToast('action', 'Commute Walk -> Next-Place Route Popped', 'Predicted Studio HQ via time-of-day prior + NE bearing alignment.');
    } else {
      this.pushToast('info', 'Commute Walk Active', 'OutdoorWalk gate confirmed (45s dwell). Check Next-Place posterior in Day Map.');
    }
    this.emit();
  }

  triggerIndoorKitchenPacing(): void {
    this.clearScriptTimers();
    this.activeScene = 'home';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;
    this.env.macPresence = null;

    // Ensure cleanly inside Home first
    this.env.lat = 37.7749;
    this.env.lon = -122.4194;
    this.env.wifiConnected = true;
    this.env.radioHashes = ['wifi_home_5g'];
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.displacementM = 0;
    this.simNowMs += 30_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    // Now pace 8 meters in the kitchen on Home Wi-Fi!
    this.env.lat = 37.77496;
    this.env.lon = -122.41936;
    this.env.walking = true;
    this.env.stationary = false;
    this.env.cadence = 1.45;
    this.env.speedMps = 0.6;
    this.env.displacementM = 8;
    this.settleGateDwell(50_000);

    this.pushToast(
      'ec',
      'EC-11 Indoor Kitchen Pacing Ignored',
      `Walked 8m on Home Wi-Fi (<65m outdoor threshold): outdoorWalkActive=${String(this.engine.getWorldState().motion.outdoorWalkActive)}, lenses stay SILENT.`,
    );
    this.emit();
  }

  triggerCrosswalkDefer(): void {
    this.clearScriptTimers();
    this.ensureOutdoorCommuteContext();
    this.clearActiveForCleanTrigger();

    // Step 1: Engage crosswalk scan
    this.switches.crossingStreet = true;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.simNowMs += 1_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    // Step 2: Inject P1 Timely Rain/Route card while crossing!
    this.engine.submitCandidate(
      {
        id: `card_crosswalk_p1_${this.simNowMs}`,
        dedupeKey: `crosswalk_demo_${this.simNowMs}`,
        family: 'commute_eta',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: this.simNowMs,
        expiresAtMs: this.simNowMs + 30_000,
        eyebrow: 'LEAVE FOR MEETING',
        headline: 'Design Sync in 11m',
        detail: '6m walk · Studio HQ',
        actions: [
          { id: 'nav', label: 'Start Nav', command: 'start_walk_nav', meta: { label: 'Studio HQ' } },
          { id: 'dismiss', label: 'Dismiss', command: 'dismiss' },
        ],
        triggerConfidence: 0.95,
        domainSignal: 0.92,
      },
      this.simNowMs,
    );

    this.pushToast(
      'veto',
      'EC-17 Crosswalk Deferral Active!',
      'P1 card queued (DEFERRED:SAFETY_CROSSWALK) while scanning street. Auto-releasing in 3.2s when safe...',
    );
    this.emit();

    // Auto-clear crosswalk after 3.2s so user watches the deferred card pop live!
    this.scriptTimers.push(
      window.setTimeout(() => {
        if (!this.switches.crossingStreet) return;
        this.switches.crossingStreet = false;
        this.simNowMs += 4_200;
        this.emitEnvironmentHeartbeat(this.simNowMs);
        this.engine.tick(this.simNowMs);
        this.pushToast('action', 'Crosswalk Cleared -> Deferred P1 Released!', 'Queued card presented safely after finishing crossing.');
        this.emit();
      }, 3_200),
    );
  }

  triggerExternalMeetingIn8m(): void {
    this.clearScriptTimers();
    this.activeScene = 'meeting';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;
    this.env.isFocused = false;
    this.env.focusName = null;
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.macPresence = null;
    this.env.pcPresence = null;

    // Advance past 20m meeting_prep cooldown & settle desk breakpoint cleanly
    this.simNowMs += 21 * 60_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.simNowMs += 20_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    const evId = `ev_ext_${++this.sigSeq}`;
    this.sig('calendar.events', {
      events: [
        {
          id: evId,
          title: 'G2 Optical Partner Review',
          startMs: this.simNowMs + 8 * 60_000,
          endMs: this.simNowMs + 38 * 60_000,
          isAllDay: false,
          status: 'confirmed',
          selfResponse: 'accepted',
          availability: 'busy',
          attendees: ['Alex', 'Maya', 'Kenji'],
          isExternal: true,
          conferenceUrl: 'https://meet.google.com/ctx-g2-spec',
          aiBrief: 'Alex & Maya · Finalize R1 ring dwell + ANCS spec',
        },
      ],
    }, 0.98);
    this.engine.tick(this.simNowMs);

    this.pushToast('action', 'External Sync in 8m Injected', 'Pre-cached Tier-1 1-line AI brief surfaced as P1_TIMELY_ACTION.');
    this.emit();
  }

  triggerHeavyRainOnset(): void {
    this.clearScriptTimers();
    this.ensureOutdoorCommuteContext();
    this.simNowMs += 46 * 60_000;
    this.env.weather = {
      tempC: 14,
      condition: 'Heavy Rain',
      precipMmPerHr: 0.3,
      precipNext15mMmPerHr: 4.1,
      precipDeltaMmPerHr: 3.8,
      rainStartsInMin: 4,
    };
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    this.pushToast('ec', 'EC-16 Heavy Rain Onset (4.1 mm/h)', 'Promoted outdoors from P2 -> P1_TIMELY_ACTION with max waveguide contrast (textColor=4).');
    this.emit();
  }

  triggerSitAtMacBook(): void {
    this.clearScriptTimers();
    this.activeScene = 'desk';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;

    this.env.lat = 37.7897;
    this.env.lon = -122.4014;
    this.env.speedMps = 0;
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.wifiConnected = true;
    this.env.radioHashes = ['wifi_office_corp'];
    this.env.isFocused = false;
    this.env.focusName = null;
    this.env.macPresence = {
      hostId: 'macbook_pro',
      hostName: 'MacBook Pro',
      os: 'macos',
      screenLocked: false,
      hidIdleSec: 2,
      appCategory: 'ide',
      frontmostApp: 'Cursor',
      micInUse: false,
      camInUse: false,
      fullScreenMedia: false,
      proximityOk: true,
      bleRssi: -48,
    };

    // Settle outdoorWalk exit (25s) and atDeskActive enter (5s) BEFORE starting Mac track
    this.env.mediaPlaying = false;
    this.settleGateDwell(28_000);

    // Now start MacBook Pro Spotify playback while seated in DEEP_WORK
    this.env.mediaOwnerMode = 'mac_spotify';
    this.env.mediaPlaying = true;
    this.env.mediaType = 'music';
    this.env.trackId = `mac_trk_${++this.sigSeq}`;
    this.env.title = 'Resonance';
    this.env.artist = 'HOME';
    this.env.durationSec = 212;
    this.env.elapsedSec = 4;
    this.simNowMs += 95_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    this.pushToast(
      'action',
      'Continuity: Seated at MacBook Pro',
      'Primary Surface -> DESKTOP_HOST (Cursor). MacBook Pro owns Spotify; music glance suppressed in DEEP_WORK.',
    );
    this.emit();
  }

  triggerAdHocZoomCall(): void {
    this.clearScriptTimers();
    this.activeScene = 'meeting';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.carPlayDriving = false;

    this.env.lat = 37.7897;
    this.env.lon = -122.4014;
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.wifiConnected = true;
    this.env.radioHashes = ['wifi_office_corp'];
    this.env.macPresence = {
      hostId: 'macbook_pro',
      hostName: 'MacBook Pro',
      os: 'macos',
      screenLocked: false,
      hidIdleSec: 12,
      appCategory: 'comms_call',
      frontmostApp: 'Zoom',
      micInUse: true,
      camInUse: true,
      fullScreenMedia: false,
      proximityOk: true,
      bleRssi: -46,
    };

    this.settleGateDwell(7_000);

    this.pushToast(
      'veto',
      'EC-51 Ad-Hoc Zoom Call Detected',
      'MacBook mic+cam active without calendar invite -> desktopCallActive=true -> IN_CONVERSATION locks HUD silent.',
    );
    this.emit();
  }

  triggerFlyToTokyo(): void {
    this.clearScriptTimers();
    this.activeScene = 'tokyo';
    this.manualSceneOverride = null;
    this.switches.crossingStreet = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;
    this.env.macPresence = null;
    this.env.isFocused = false;
    this.env.focusName = null;

    // Shibuya, Tokyo (>8,200 km from SF Home!)
    this.env.lat = 35.6595;
    this.env.lon = 139.7004;
    this.env.accuracyM = 11;
    this.env.speedMps = 1.1;
    this.env.wifiConnected = false;
    this.env.radioHashes = ['wifi_shibuya_5g'];
    this.env.walking = false;
    this.env.stationary = true;
    this.env.cadence = 0;
    this.env.weather = {
      tempC: 11,
      condition: 'Tokyo Neon Drizzle',
      precipMmPerHr: 0.2,
      precipNext15mMmPerHr: 0.4,
      precipDeltaMmPerHr: 0.2,
      rainStartsInMin: null,
    };

    // Jump 11 hours so GPS quarantine accepts flight (>42m/s guard bypassed cleanly)
    this.simNowMs += 11 * 3_600_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.simNowMs += 3_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);

    // Surface travel-mode new spot card
    this.engine.submitCandidate(
      {
        id: `card_tokyo_${this.simNowMs}`,
        dedupeKey: `tokyo_arrival_${this.simNowMs}`,
        family: 'place_arrival',
        tier: 'P2_AMBIENT_GLANCE',
        createdAtMs: this.simNowMs,
        expiresAtMs: this.simNowMs + 30_000,
        eyebrow: 'TRAVEL MODE · TOKYO',
        headline: 'Shibuya Crossing',
        detail: 'Home routine & decay frozen',
        actions: [{ id: 'dismiss', label: 'Explore', command: 'dismiss' }],
        triggerConfidence: 0.94,
        domainSignal: 0.95,
      },
      this.simNowMs,
    );

    this.pushToast(
      'ec',
      'EC-41 Travel Mode Engaged (Shibuya, Tokyo)',
      '>80km from Home: isTravelMode=true, home routine priors & 24h passive bandit decay frozen!',
    );
    this.emit();
  }

  private ensureOutdoorCommuteContext(): void {
    this.activeScene = 'street';
    this.manualSceneOverride = null;
    this.switches.isWearing = true;
    this.switches.isInCase = false;
    this.switches.nativeG2AppActive = false;
    this.switches.coworkerTalking = false;
    this.switches.carPlayDriving = false;
    this.switches.crossingStreet = false;
    this.switches.phoneScreenActive = false;
    this.env.macPresence = null;
    this.env.isFocused = false;
    this.env.focusName = null;
    this.env.isOnPhoneCall = false;
    this.env.mediaOwnerMode = 'iphone_airpods';
    this.env.outputPort = 'earbuds';

    this.env.lat = 37.7795;
    this.env.lon = -122.4142;
    this.env.accuracyM = 9;
    this.env.speedMps = 1.45;
    this.env.courseDeg = 42;
    this.env.headingDeg = 42;
    this.env.displacementM = 160;
    this.env.wifiConnected = false;
    this.env.radioHashes = [];
    this.env.walking = true;
    this.env.stationary = false;
    this.env.cadence = 1.88;

    if (!this.engine.getWorldState().motion.outdoorWalkActive) {
      this.settleGateDwell(47_000);
    }
  }

  // ---------- Continuity & G2 Mic Handoff Controls ----------

  setContinuityMediaMode(mode: 'iphone_airpods' | 'mac_spotify' | 'homepod_unattended'): void {
    this.env.mediaOwnerMode = mode;
    this.env.mediaPlaying = true;
    this.env.mediaType = 'music';
    this.env.trackId = `cont_trk_${mode}_${++this.sigSeq}`;
    this.env.title =
      mode === 'mac_spotify'
        ? 'Veridis Quo'
        : mode === 'homepod_unattended'
          ? 'Ambient Piano (Living Room)'
          : 'Midnight City';
    this.env.artist =
      mode === 'mac_spotify' ? 'Daft Punk' : mode === 'homepod_unattended' ? 'HomePod Remote' : 'M83';
    this.env.durationSec = 240;
    this.env.elapsedSec = 5;

    if (mode === 'mac_spotify' && !this.env.macPresence) {
      this.env.macPresence = {
        hostId: 'macbook_pro',
        hostName: 'MacBook Pro',
        os: 'macos',
        screenLocked: false,
        hidIdleSec: 4,
        appCategory: 'ide',
        frontmostApp: 'Cursor',
        micInUse: false,
        camInUse: false,
        fullScreenMedia: false,
        proximityOk: true,
      };
    }

    this.simNowMs += 2_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.pushToast(
      mode === 'homepod_unattended' ? 'ec' : 'info',
      mode === 'homepod_unattended'
        ? 'EC-07 Unattended HomePod Rejected'
        : `Media Owner -> ${mode === 'mac_spotify' ? 'MacBook Pro' : 'iPhone AirPods'}`,
      mode === 'homepod_unattended'
        ? 'Unattended external speaker gets -5.0 penalty -> ActiveMediaOwner = none.'
        : 'Ring tap media controls now route directly to active owner.',
    );
    this.emit();
  }

  toggleMacScreenLock(): void {
    if (!this.env.macPresence) {
      this.triggerSitAtMacBook();
      return;
    }
    const nextLocked = !this.env.macPresence.screenLocked;
    this.env.macPresence = { ...this.env.macPresence, screenLocked: nextLocked, micInUse: false, camInUse: false };
    this.settleGateDwell(nextLocked ? 17_000 : 6_000);
    this.pushToast(
      nextLocked ? 'ec' : 'info',
      nextLocked ? 'EC-50 Mac Screen Locked -> Desk Presence Collapsed' : 'Mac Unlocked -> AT_DESK Active',
      nextLocked ? 'Primary Attention Surface handed back to GLASSES_MOBILE.' : 'MacBook Pro regained DESKTOP_HOST attention.',
    );
    this.emit();
  }

  toggleSecondPcHost(): void {
    if (this.env.pcPresence && !this.env.pcPresence.screenLocked) {
      this.env.pcPresence = null;
      this.simNowMs += 65_000;
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
      this.pushToast('info', 'Windows Workstation Disconnected', 'MacBook Pro sole desktop host.');
    } else {
      this.env.pcPresence = {
        hostId: 'win_workstation',
        hostName: 'Windows RTX Studio',
        os: 'windows',
        screenLocked: false,
        hidIdleSec: 1,
        appCategory: 'terminal',
        frontmostApp: 'Windows Terminal',
        micInUse: false,
        camInUse: false,
        fullScreenMedia: false,
        proximityOk: true,
      };
      if (this.env.macPresence) {
        this.env.macPresence = { ...this.env.macPresence, hidIdleSec: 90 };
      }
      this.settleGateDwell(11_500);
      this.pushToast(
        'ec',
        'EC-53 Multi-Host Desk Hysteresis (10s Sticky)',
        'Windows RTX Studio active typing overtook idle MacBook Pro after 10s anti-flap hold.',
      );
    }
    this.emit();
  }

  startMicHandoffDemo(autoStreamScript = false): void {
    this.clearScriptTimers();
    if (!this.env.macPresence) {
      this.env.macPresence = {
        hostId: 'macbook_pro',
        hostName: 'MacBook Pro',
        os: 'macos',
        screenLocked: false,
        hidIdleSec: 4,
        appCategory: 'ide',
        frontmostApp: 'Cursor',
        micInUse: false,
        camInUse: false,
        fullScreenMedia: false,
        proximityOk: true,
      };
      this.emitEnvironmentHeartbeat(this.simNowMs);
      this.engine.tick(this.simNowMs);
    }

    const sessionId = `mic_${Date.now().toString(36)}`;
    const reply = this.engine.ingestContinuityMessage(
      {
        type: 'MIC_HANDOFF_REQ',
        sessionId,
        targetHostId: 'macbook_pro',
        initiator: 'studio',
        targetSink: 'focused_cursor',
        autoEndpointSilenceMs: 0, // Manual / scripted commit in studio so user can experiment freely
      },
      this.simNowMs,
    );

    if (reply?.type === 'MIC_HANDOFF_NACK') {
      this.pushToast('veto', `EC-54 Mic Handoff NACK: ${reply.reason}`, 'Pre-check rejected unsafe BLE mic activation.');
      this.emit();
      return;
    }

    this.beamformerFrames = [];
    this.macDraftBuffer = '';
    if (this.soundEnabled) playHapticBeep('alert');
    this.pushToast(
      'action',
      'G2 4-Mic -> MacBook Pro Armed (16kHz)',
      autoStreamScript
        ? 'Streaming user speech + filtering coworker chatter (EC-56)...'
        : 'Use the speech buttons below to test User vs Coworker EC-56 filtering or Glasses Removal EC-55!',
    );
    this.emit();

    if (autoStreamScript) {
      const steps: Array<{ delayMs: number; role: 'self' | 'other'; text?: string }> = [
        { delayMs: 450, role: 'self', text: USER_SPEECH_CHUNKS[0] },
        { delayMs: 1_100, role: 'other', text: COWORKER_CHUNKS[0] },
        { delayMs: 1_500, role: 'other', text: COWORKER_CHUNKS[1] },
        { delayMs: 2_000, role: 'self', text: USER_SPEECH_CHUNKS[1] },
        { delayMs: 2_700, role: 'other', text: COWORKER_CHUNKS[2] },
        { delayMs: 3_250, role: 'self', text: USER_SPEECH_CHUNKS[2] },
        { delayMs: 4_100, role: 'self', text: USER_SPEECH_CHUNKS[3] },
      ];
      for (const st of steps) {
        this.scriptTimers.push(
          window.setTimeout(() => {
            if (this.engine.micHandoff.getStatus().state === 'IDLE') return;
            if (st.role === 'self') this.injectMicUserSpeech(st.text);
            else this.injectMicCoworkerSpeech(st.text);
          }, st.delayMs),
        );
      }
    }
  }

  injectMicUserSpeech(customChunk?: string): void {
    const st = this.engine.micHandoff.getStatus();
    if (!st.sessionId || st.state === 'IDLE') {
      this.startMicHandoffDemo(false);
    }
    const cur = this.engine.micHandoff.getStatus();
    if (!cur.sessionId) return;

    const chunk = customChunk ?? USER_SPEECH_CHUNKS[cur.acceptedSelfFrames % USER_SPEECH_CHUNKS.length];
    this.engine.ingestContinuityMessage(
      {
        type: 'MIC_PCM_CHUNK',
        sessionId: cur.sessionId,
        seq: ++this.frameSeq,
        speakerRole: 'self',
        direction: 0,
        pcmBase64: 'U0VMRl9QQ00=',
      },
      this.simNowMs,
    );
    const nextText = this.macDraftBuffer ? `${this.macDraftBuffer} ${chunk}` : chunk;
    this.macDraftBuffer = nextText;
    this.engine.ingestContinuityMessage(
      {
        type: 'MIC_TRANSCRIPT_DELTA',
        sessionId: cur.sessionId,
        partialText: nextText,
        isFinal: false,
      },
      this.simNowMs,
    );
    this.beamformerFrames = [
      { id: this.frameSeq, role: 'self' as const, accepted: true, label: chunk, tsMs: this.simNowMs },
      ...this.beamformerFrames,
    ].slice(0, 18);
    this.emit();
  }

  injectMicCoworkerSpeech(customLabel?: string): void {
    const cur = this.engine.micHandoff.getStatus();
    if (!cur.sessionId || cur.state === 'IDLE') {
      this.pushToast('info', 'Start Dictation First', 'Click "Dictate via G2 Mic -> Mac" to test live EC-56 filtering.');
      this.emit();
      return;
    }
    const label = customLabel ?? COWORKER_CHUNKS[cur.droppedOtherFrames % COWORKER_CHUNKS.length];
    // Send 3 frames of coworker speech to demonstrate beamformer rejection + noisy room detection
    for (let i = 0; i < 3; i++) {
      this.engine.ingestContinuityMessage(
        {
          type: 'MIC_PCM_CHUNK',
          sessionId: cur.sessionId,
          seq: ++this.frameSeq,
          speakerRole: 'other',
          direction: 68,
          pcmBase64: 'T1RIRVJfUENN',
        },
        this.simNowMs,
      );
      this.beamformerFrames = [
        { id: this.frameSeq, role: 'other' as const, accepted: false, label: i === 0 ? label : '[Coworker frame dropped]', tsMs: this.simNowMs },
        ...this.beamformerFrames,
      ].slice(0, 18);
    }
    this.pushToast('ec', 'EC-56 Coworker Speech Dropped', 'speakerRole="other" filtered before ASR commit; Mac cursor stays clean.');
    this.emit();
  }

  commitMicHandoff(): void {
    const cur = this.engine.micHandoff.getStatus();
    if (!cur.sessionId) return;
    const text = this.macDraftBuffer.trim() || cur.partialTranscript.trim() || 'Quick note dictated via Even G2.';
    const accepted = cur.acceptedSelfFrames;
    const dropped = cur.droppedOtherFrames;
    const hostName = cur.targetHostName ?? 'MacBook Pro';

    this.engine.ingestContinuityMessage(
      {
        type: 'MIC_HANDOFF_COMMIT',
        sessionId: cur.sessionId,
        finalText: text,
      },
      this.simNowMs,
    );
    this.committedDictations = [
      {
        id: `dic_${Date.now()}_${++this.sigSeq}`,
        tsMs: this.simNowMs,
        hostName,
        text,
        acceptedSelfFrames: accepted,
        droppedOtherFrames: dropped,
        status: 'COMMITTED' as const,
      },
      ...this.committedDictations,
    ].slice(0, 12);
    this.macDraftBuffer = '';
    if (this.soundEnabled) playHapticBeep('tap');
    this.pushToast('action', `Committed to ${hostName} Cursor`, `Injected "${text.slice(0, 48)}${text.length > 48 ? '…' : ''}" (${dropped} coworker frames dropped).`);
    this.emit();
  }

  cancelMicHandoff(): void {
    const cur = this.engine.micHandoff.getStatus();
    if (!cur.sessionId) return;
    this.engine.ingestContinuityMessage(
      {
        type: 'MIC_HANDOFF_CANCEL',
        sessionId: cur.sessionId,
        reason: 'USER_CANCELED',
      },
      this.simNowMs,
    );
    this.macDraftBuffer = '';
    if (this.soundEnabled) playHapticBeep('dismiss');
    this.pushToast('info', 'Mic Handoff Canceled', 'G2 4-Mic closed cleanly.');
    this.emit();
  }

  // ---------- Bandit Trainer, Feedback, Rules & Episode Corrections ----------

  rateDecision(decisionId: string, rating: 'up' | 'down'): void {
    const trace = this.engine.getDecisions().find((d) => d.decisionId === decisionId);
    const res = this.engine.applyExplicitFeedback({
      decisionId,
      rating,
      nowMs: this.simNowMs,
      source: 'studio_ui',
    });
    if (res.updated && trace) {
      if (this.soundEnabled) playHapticBeep(rating === 'up' ? 'tap' : 'dismiss');
      const counterfactual = trace.decision === 'SUPPRESSED' && rating === 'up';
      this.pushToast(
        counterfactual ? 'ec' : 'action',
        counterfactual
          ? `EC-45 Counterfactual 👍 on Suppressed ${trace.family}`
          : `${rating === 'up' ? '👍 Boosted' : '👎 Penalized'} ${trace.family} in ${trace.situation}`,
        counterfactual
          ? 'Bandit recovered from suppressed near-miss without needing a popup!'
          : '24-dim D-LinUCB + Laplace Logistic TS updated in <0.1ms (context-isolated EC-48).',
      );
    }
    this.emit();
  }

  undoDecisionRating(decisionId: string): void {
    const res = this.engine.applyExplicitFeedback({
      decisionId,
      isUndo: true,
      nowMs: this.simNowMs,
      source: 'studio_ui',
    });
    if (res.updated) {
      this.pushToast('ec', 'EC-44 Reversible Feedback Undone', 'Bandit rebuilt cleanly from bounded ring buffer.');
    }
    this.emit();
  }

  pinNeverRuleForDecision(decisionId: string): void {
    const res = this.engine.applyExplicitFeedback({
      decisionId,
      rating: 'down',
      pinNeverInCurrentSituation: true,
      nowMs: this.simNowMs,
      source: 'studio_ui',
    });
    if (res.ruleCreated) {
      if (this.soundEnabled) playHapticBeep('dismiss');
      this.pushToast('action', 'Deterministic Policy Rule Pinned', res.ruleCreated.label);
    }
    this.emit();
  }

  addPolicyRule(rule: Omit<PolicyRule, 'id' | 'createdAtMs'>): void {
    const created = this.engine.rules.addRule({ ...rule, createdAtMs: this.simNowMs });
    this.pushToast('action', 'Policy Rule Added', created.label);
    this.emit();
  }

  togglePolicyRule(ruleId: string): void {
    const r = this.engine.rules.rules.find((x) => x.id === ruleId);
    if (r) r.enabled = !r.enabled;
    this.emit();
  }

  removePolicyRule(ruleId: string): void {
    this.engine.rules.removeRule(ruleId);
    this.pushToast('info', 'Policy Rule Removed', 'Bandit control restored for this context.');
    this.emit();
  }

  simulate24hDailyDecay(): void {
    const ws = this.engine.getWorldState();
    if (ws.isTravelMode) {
      this.pushToast(
        'ec',
        'EC-41 Travel Mode: 24h Decay Frozen!',
        'You are >80km from Home (Tokyo). Home bandit weights and routine priors remain safely protected.',
      );
      this.emit();
      return;
    }
    for (const fam of ALL_CARD_FAMILIES) {
      this.engine.bandits[fam].dailyPassiveDecay(0.95);
    }
    this.simNowMs += 24 * 3_600_000;
    this.emitEnvironmentHeartbeat(this.simNowMs);
    this.engine.tick(this.simNowMs);
    this.pushToast(
      'ec',
      'EC-45 04:00 Passive Decay Simulated (γ=0.95)',
      'All 8 family bandits gently drifted back toward cold-start priors to prevent suppression death spirals.',
    );
    this.emit();
  }

  correctEpisodeLabel(episodeId: string, newSituation: SituationState): void {
    if (this.engine.correctEpisodeLabel(episodeId, newSituation)) {
      this.pushToast('action', `Episode Relabeled -> ${newSituation}`, 'Routine time-of-day prior reinforced (+2.5x weight).');
      this.emit();
    }
  }

  // ---------- Optional Live Relay WebSocket Connector ----------

  toggleRelayConnection(customUrl?: string): void {
    const url = customUrl ?? this.relay.url;
    if (this.ws && (this.relay.status === 'connected' || this.relay.status === 'connecting')) {
      this.disconnectRelay();
      this.emit();
      return;
    }
    this.relay = { url, status: 'connecting', lastMessage: null };
    this.emit();

    try {
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        this.relay = { url, status: 'connected', lastMessage: 'Connected to @contextos/relay' };
        socket.send(JSON.stringify({ type: 'HELLO', client: 'studio-simulator', version: '1.0.0' }));
        this.pushToast('action', 'Relay Connected', `Live WebSocket active at ${url}`);
        this.emit();
      };

      socket.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
          this.relay = { ...this.relay, lastMessage: `RX ${String(parsed.type ?? 'msg')}` };
          if (parsed.type === 'PRESENCE_HEARTBEAT' || parsed.type === 'MEDIA_STATE' || String(parsed.type).startsWith('MIC_')) {
            this.engine.ingestContinuityMessage(parsed as unknown as ContinuityMessage, this.simNowMs);
            this.engine.tick(this.simNowMs);
          }
          this.emit();
        } catch {
          this.relay = { ...this.relay, lastMessage: 'RX raw frame' };
          this.emit();
        }
      };

      socket.onerror = () => {
        this.relay = { url, status: 'error', lastMessage: 'Relay offline (browser engine remains 100% live)' };
        this.pushToast('info', 'Local Relay Unavailable', `No server at ${url}. Studio runs 100% locally in-browser.`);
        this.emit();
      };

      socket.onclose = () => {
        this.ws = null;
        if (this.relay.status !== 'error') {
          this.relay = { ...this.relay, status: 'disconnected' };
        }
        this.emit();
      };
    } catch {
      this.relay = { url, status: 'error', lastMessage: 'Invalid WebSocket URL' };
      this.emit();
    }
  }

  private disconnectRelay(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.relay = { ...this.relay, status: 'disconnected' };
  }

  private forwardToRelay(data: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(data));
      } catch {
        // ignore
      }
    }
  }
}
