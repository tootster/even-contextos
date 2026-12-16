import {
  computeInterruptibility,
  DualTokenBucket,
  FamilyCooldownTracker,
  selectAdaptiveTextColor,
  TIER_INTERRUPTIBILITY_GATES,
} from './attention/attentionEngine.js';
import {
  createDefaultBanditBank,
  DiscountedHybridBandit,
  extractFeatureVector,
  PolicyRuleStore,
} from './bandit/discountedHybridBandit.js';
import {
  DevicePresenceArbiter,
  MicHandoffController,
  resolveActiveMediaOwner,
} from './continuity/continuityLayer.js';
import { createStandardGates } from './fusion/hysteresis.js';
import { SituationHSMM } from './fusion/situationHsmm.js';
import { NextPlacePredictor } from './routine/nextPlacePredictor.js';
import { geodesicBearingRad, haversineMeters, OnlinePlaceClusterer } from './routine/placeClusterer.js';
import { SignalRegistry } from './signals/registry.js';
import {
  createInitialTriggerState,
  evaluateCalendarTriggers,
  evaluateFocusNudgeTrigger,
  evaluateMusicTrigger,
  evaluatePlaceArrivalTrigger,
  evaluateWalkNavTrigger,
  evaluateWeatherTrigger,
  filterValidCalendarEvents,
} from './triggers/contextTriggers.js';
import type {
  ActiveCardView,
  AltimeterPayload,
  AmbientSigPayload,
  AudioRoutePayload,
  CalendarEventItem,
  CalendarEventsPayload,
  CardAction,
  CardCandidate,
  CardFamily,
  ContinuityMessage,
  DayEpisode,
  DayMapSnapshot,
  DecisionTrace,
  FeedbackOutcome,
  FocusPayload,
  GlassesAudioRolePayload,
  GlassesForegroundPayload,
  GlassesImuPayload,
  GlassesStatusPayload,
  GpsPayload,
  HeadingPayload,
  HostPresencePayload,
  MediaNowPlayingPayload,
  MotionActivityPayload,
  PedometerPayload,
  PhoneScreenPayload,
  PlaceCluster,
  PolicyRule,
  PriorityTier,
  RingBiometricsPayload,
  SignalEnvelope,
  SituationState,
  VisitPayload,
  WeatherPayload,
  WorldState,
} from './types.js';
import { ALL_CARD_FAMILIES } from './types.js';

export type HardwareGestureInput = {
  type: 'CLICK' | 'DOUBLE_CLICK' | 'SCROLL_UP' | 'SCROLL_DOWN' | 'LONG_PRESS' | 'MENU_ITEM';
  source: 'ring' | 'glasses_r' | 'glasses_l' | 'studio';
  nowMs: number;
  menuItemId?: number;
  selectedIndex?: number;
};

export interface EngineCallbacks {
  onCardRender?: (card: ActiveCardView | null) => void;
  onCardAction?: (action: CardAction, card: ActiveCardView) => void;
  onMicHandoffControl?: (cmd: { openMic: boolean; status: ReturnType<MicHandoffController['getStatus']> }) => void;
  onContinuityOutbound?: (msg: ContinuityMessage) => void;
  onDecisionLogged?: (trace: DecisionTrace) => void;
}

export interface ContextEngineOptions {
  nowMs?: number;
  deterministicBandit?: boolean;
  callbacks?: EngineCallbacks;
}

export class ContextOSEngine {
  public readonly signals = new SignalRegistry();
  public readonly gates = createStandardGates();
  public readonly hsmm: SituationHSMM;
  public readonly places = new OnlinePlaceClusterer();
  public readonly predictor = new NextPlacePredictor();
  public readonly presenceArbiter = new DevicePresenceArbiter();
  public readonly micHandoff = new MicHandoffController();
  public readonly bucket: DualTokenBucket;
  public readonly cooldowns = new FamilyCooldownTracker();
  public readonly bandits: Record<CardFamily, DiscountedHybridBandit>;
  public readonly rules = new PolicyRuleStore();

  private readonly triggerState = createInitialTriggerState();
  private readonly callbacks: EngineCallbacks;
  private readonly deterministicBandit: boolean;

  private worldState: WorldState;
  private activeCard: ActiveCardView | null = null;
  private cardQueue: Array<{ candidate: CardCandidate; score: number; trace: DecisionTrace }> = [];
  private recentPresented: Array<{ ts: number; dismissed: boolean }> = [];
  private decisions: DecisionTrace[] = [];
  private episodes: DayEpisode[] = [];
  private allDayDigest: CalendarEventItem[] = [];

  // Anti-jitter / edge-case guards
  private lastCardClearedAtMs = 0;
  private reconnectSettleUntilMs = 0;
  private prevGlassesConnected = true;
  private elevatorHoldUntilMs = 0;
  private lastGoodGps: { lat: number; lon: number; tsMs: number } | null = null;
  private consecutiveGoodGpsCount = 0;
  private stayAnchor: { lat: number; lon: number } | null = null;
  private lastPlaceIdForTransition: string | null = null;
  private lastPlaceLeftAtMs = 0;
  private lastHeadingRad: number | null = null;
  private lastBreakpointAtMs = 0;
  private lastBreakpointStrength = 0;
  private lastWakeAtMs: number | null = null;
  private lastDailyDecayDayKey: string | null = null;
  private totalInteractions = 0;
  private installMs: number;
  private lastTickMs: number;
  private isHoliday = false;
  private prevLowBattAlerted15 = false;
  private prevLowBattAlerted5 = false;
  private lastDecisionSeq = 0;

  constructor(opts: ContextEngineOptions = {}) {
    const nowMs = opts.nowMs ?? Date.now();
    this.installMs = nowMs;
    this.lastTickMs = nowMs;
    this.callbacks = opts.callbacks ?? {};
    this.deterministicBandit = opts.deterministicBandit ?? false;
    this.hsmm = new SituationHSMM(nowMs);
    this.bucket = new DualTokenBucket(2.5, 0.5 / 60_000, 10.0, 10.0 / 3_600_000, nowMs);
    this.bandits = createDefaultBanditBank();
    this.worldState = this.createInitialWorldState(nowMs);
  }

  getWorldState(): WorldState {
    return this.worldState;
  }

  getActiveCard(): ActiveCardView | null {
    return this.activeCard;
  }

  getDecisions(): DecisionTrace[] {
    return this.decisions;
  }

  getEpisodes(): DayEpisode[] {
    return this.episodes;
  }

  getAllDayDigest(): CalendarEventItem[] {
    return this.allDayDigest;
  }

  // ---------- Layer 1: Signal & Continuity Ingestion ----------

  ingestSignal(env: SignalEnvelope<unknown>): { accepted: boolean; confidence: number } {
    const res = this.signals.ingest(env, env.receivedAtMs);
    if (!res.accepted) return res;

    // Immediate special handlers
    if (env.source === 'loc.visit') {
      const v = env.payload as VisitPayload;
      if (v.departureMs && v.departureMs > v.arrivalMs) {
        const cluster = this.places.ingestStay({
          lat: v.lat,
          lon: v.lon,
          horizontalAccuracyM: v.horizontalAccuracyM,
          startMs: v.arrivalMs,
          endMs: v.departureMs,
          radioHashes: v.radioHashes ?? [],
          hadWorkout: Boolean(v.hadWorkout),
          exitedToTransit: Boolean(v.exitedToTransit),
        });
        if (this.lastPlaceIdForTransition && this.lastPlaceIdForTransition !== cluster.id) {
          const fromCluster = this.places.clusters.find((c) => c.id === this.lastPlaceIdForTransition);
          this.predictor.recordTransition(
            this.lastPlaceIdForTransition,
            cluster.id,
            this.lastPlaceLeftAtMs || v.arrivalMs,
            this.lastHeadingRad,
            fromCluster,
            this.isHoliday,
          );
        }
        this.lastPlaceIdForTransition = cluster.id;
        this.lastPlaceLeftAtMs = v.departureMs;
      }
    } else if (env.source === 'host.presence') {
      this.presenceArbiter.ingestHostPresence(env.payload as HostPresencePayload, env.observedAtMs);
    } else if (env.source === 'motion.altimeter') {
      const alt = env.payload as AltimeterPayload;
      // EC-18: Elevator vertical transit -> hold place departure for 90s
      if (Math.abs(alt.deltaMeters8s) > 3.5) {
        this.elevatorHoldUntilMs = env.observedAtMs + 90_000;
      }
    } else if (env.source === 'glasses.status') {
      const gs = env.payload as GlassesStatusPayload;
      const connected = gs.connectType === 'connected';
      // EC-32: BLE reconnect 3s settle window + stale flush
      if (connected && !this.prevGlassesConnected) {
        this.reconnectSettleUntilMs = env.receivedAtMs + 3_000;
        this.signals.expireOlderThanTtl(env.receivedAtMs);
      }
      this.prevGlassesConnected = connected;
      if (gs.isWearing && this.hsmm.dominant === 'SLEEPING') {
        this.lastWakeAtMs = env.observedAtMs;
      }
    }

    return res;
  }

  ingestContinuityMessage(msg: ContinuityMessage, nowMs = Date.now()): ContinuityMessage | null {
    if (msg.type === 'PRESENCE_HEARTBEAT') {
      this.ingestSignal({
        id: `host_pres_${msg.hostId}_${msg.observedAtMs}`,
        source: 'host.presence',
        deviceId: msg.hostId,
        observedAtMs: msg.observedAtMs,
        receivedAtMs: nowMs,
        rawConfidence: 0.96,
        payload: {
          hostId: msg.hostId,
          hostName: msg.hostName,
          os: msg.os,
          screenLocked: msg.screenLocked,
          hidIdleSec: msg.hidIdleSec,
          appCategory: msg.appCategory,
          frontmostApp: msg.frontmostApp,
          micInUse: msg.micInUse,
          camInUse: msg.camInUse,
          fullScreenMedia: msg.fullScreenMedia,
          proximityOk: msg.proximityOk ?? true,
          bleRssi: msg.bleRssi,
        } satisfies HostPresencePayload,
      });
      return null;
    }

    if (msg.type === 'MEDIA_STATE') {
      this.ingestSignal({
        id: `host_media_${msg.hostId}_${msg.observedAtMs}`,
        source: 'host.media',
        deviceId: msg.hostId,
        observedAtMs: msg.observedAtMs,
        receivedAtMs: nowMs,
        rawConfidence: 0.95,
        payload: {
          sourceDeviceId: msg.hostId,
          sourceKind: 'mac',
          isPlaying: msg.isPlaying,
          playbackRate: msg.isPlaying ? 1 : 0,
          mediaType: msg.mediaType,
          trackId: msg.trackId,
          albumId: msg.albumId,
          title: msg.title,
          artist: msg.artist,
          durationSec: msg.durationSec ?? 210,
          elapsedSec: msg.elapsedSec ?? 0,
          provider: 'mac_universal',
          sourceLabel: msg.sourceLabel ?? null,
          artworkUrl: msg.artworkUrl ?? null,
          earbudsConnectedHere: msg.earbudsConnectedHere,
          lastUserControlAtMs: msg.lastUserControlAtMs,
        } satisfies MediaNowPlayingPayload,
      });
      return null;
    }

    if (msg.type === 'MIC_HANDOFF_REQ') {
      const host = this.presenceArbiter.getHosts().find((h) => h.hostId === msg.targetHostId);
      const reply = this.micHandoff.requestHandoff(
        msg,
        {
          glassesConnected: this.worldState.hardware.glassesConnected,
          isWearingGlasses: this.worldState.hardware.isWearingGlasses,
          isInCase: this.worldState.hardware.isInCase,
          nativeG2AppActive: this.worldState.hardware.nativeG2AppActive,
          glassesBatteryPct: this.worldState.hardware.glassesBatteryPct,
          isOnPhoneCall: this.worldState.etiquetteAndSafety.isOnPhoneCall,
          hostOnline: Boolean(host) || msg.initiator === 'studio' || msg.initiator === 'desktop_button',
        },
        host?.hostName ?? msg.targetHostId,
        nowMs,
      );
      if (reply.type === 'MIC_HANDOFF_ACK') {
        // Clear any presented ambient card cleanly without bandit penalty (PREEMPTED)
        if (this.activeCard) {
          this.clearActiveCard(nowMs, 'PREEMPTED');
        }
        this.callbacks.onMicHandoffControl?.({ openMic: true, status: this.micHandoff.getStatus() });
      }
      this.callbacks.onContinuityOutbound?.(reply);
      this.syncMicHandoffIntoWorldState();
      return reply;
    }

    if (msg.type === 'MIC_PCM_CHUNK') {
      this.micHandoff.ingestAudioFrame(msg.speakerRole, nowMs);
      this.syncMicHandoffIntoWorldState();
      return null;
    }

    if (msg.type === 'MIC_TRANSCRIPT_DELTA') {
      this.micHandoff.ingestTranscriptDelta(msg.partialText, msg.isFinal, nowMs);
      this.syncMicHandoffIntoWorldState();
      return null;
    }

    if (msg.type === 'MIC_HANDOFF_COMMIT') {
      const res = this.micHandoff.commit(msg.finalText);
      this.callbacks.onMicHandoffControl?.({ openMic: false, status: this.micHandoff.getStatus() });
      this.syncMicHandoffIntoWorldState();
      return { type: 'MIC_HANDOFF_COMMIT', sessionId: msg.sessionId, finalText: res.finalText };
    }

    if (msg.type === 'MIC_HANDOFF_CANCEL') {
      this.micHandoff.abort(msg.reason ?? 'USER_CANCELED');
      this.callbacks.onMicHandoffControl?.({ openMic: false, status: this.micHandoff.getStatus() });
      this.syncMicHandoffIntoWorldState();
      return null;
    }

    return null;
  }

  // ---------- Main Deterministic Evaluation Tick ----------

  tick(nowMs: number): WorldState {
    const dtMs = Math.max(0, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;

    // Daily 04:00 passive bandit decay (EC-45) — frozen when traveling (EC-41)
    this.maybeRunDailyDecay(nowMs);

    // Cold-start 70% attention budget guard (EC-40)
    const isColdStart = this.totalInteractions < 20 && nowMs - this.installMs < 3 * 86_400_000;
    this.bucket.setColdStartMode(isColdStart);

    // 1. Pull fresh signals
    const glassesStatus = this.signals.get<GlassesStatusPayload>('glasses.status', nowMs)?.envelope.payload;
    const glassesFg = this.signals.get<GlassesForegroundPayload>('glasses.foreground', nowMs)?.envelope.payload;
    const imu = this.signals.get<GlassesImuPayload>('glasses.imu', nowMs)?.envelope.payload;
    const audioRole = this.signals.get<GlassesAudioRolePayload>('glasses.audio_role', nowMs);
    const ringBio = this.signals.get<RingBiometricsPayload>('ring.biometrics', nowMs)?.envelope.payload;
    const gpsSig = this.signals.get<GpsPayload>('loc.gps', nowMs);
    const headingSig = this.signals.get<HeadingPayload>('loc.heading', nowMs)?.envelope.payload;
    const motionSig = this.signals.get<MotionActivityPayload>('motion.activity', nowMs);
    const pedometer = this.signals.get<PedometerPayload>('motion.pedometer', nowMs)?.envelope.payload;
    const audioRoute = this.signals.get<AudioRoutePayload>('audio.route', nowMs)?.envelope.payload;
    const phoneMediaSig = this.signals.get<MediaNowPlayingPayload>('media.now_playing', nowMs)?.envelope.payload;
    const hostMediaSigs = this.signals.getAllForSource<MediaNowPlayingPayload>('host.media', nowMs).map((x) => x.envelope.payload);
    const calPayload = this.signals.get<CalendarEventsPayload>('calendar.events', nowMs)?.envelope.payload;
    const focus = this.signals.get<FocusPayload>('os.focus', nowMs)?.envelope.payload;
    const phoneScreen = this.signals.get<PhoneScreenPayload>('os.phone_screen', nowMs)?.envelope.payload;
    const ambientSig = this.signals.get<AmbientSigPayload>('net.ambient_sig', nowMs)?.envelope.payload;
    const weather = this.signals.get<WeatherPayload>('env.weather', nowMs)?.envelope.payload;

    if (calPayload?.isHoliday !== undefined) this.isHoliday = calPayload.isHoliday;

    // 2. GPS Fix Quarantine Gate (EC-15: subway exit teleport protection)
    let cleanGps: GpsPayload | null = null;
    if (gpsSig) {
      const g = gpsSig.envelope.payload;
      const ageMs = nowMs - gpsSig.envelope.observedAtMs;
      let impliedSpeedMps = 0;
      if (this.lastGoodGps && nowMs > this.lastGoodGps.tsMs) {
        const d = haversineMeters(this.lastGoodGps.lat, this.lastGoodGps.lon, g.lat, g.lon);
        impliedSpeedMps = d / Math.max(0.5, (nowMs - this.lastGoodGps.tsMs) / 1000);
      }
      const gpsSuspicious = g.horizontalAccuracyM > 50 || ageMs > 15_000 || impliedSpeedMps > 42;
      if (gpsSuspicious) {
        this.consecutiveGoodGpsCount = 0;
      } else {
        this.consecutiveGoodGpsCount += 1;
        if (this.consecutiveGoodGpsCount >= 2 || this.lastGoodGps === null || g.horizontalAccuracyM <= 25) {
          cleanGps = g;
          this.lastGoodGps = { lat: g.lat, lon: g.lon, tsMs: nowMs };
        }
      }
    }

    // Match current place & travel mode (EC-41)
    const radioHashes = ambientSig?.radioHashes ?? [];
    const currentPlace = cleanGps
      ? this.places.matchCurrentLocation(cleanGps.lat, cleanGps.lon, cleanGps.horizontalAccuracyM, radioHashes)
      : null;

    if (currentPlace && !this.stayAnchor) {
      this.stayAnchor = { lat: currentPlace.lat, lon: currentPlace.lon };
    } else if (cleanGps && !this.stayAnchor) {
      this.stayAnchor = { lat: cleanGps.lat, lon: cleanGps.lon };
    }
    const walkedDistM = cleanGps && this.stayAnchor
      ? haversineMeters(this.stayAnchor.lat, this.stayAnchor.lon, cleanGps.lat, cleanGps.lon)
      : headingSig?.displacementM ?? 0;

    const homeCluster = this.places.getHomeCluster();
    const isTravelMode = Boolean(
      cleanGps && homeCluster && haversineMeters(cleanGps.lat, cleanGps.lon, homeCluster.lat, homeCluster.lon) > 80_000,
    );

    if (headingSig && headingSig.displacementM >= 35) {
      this.lastHeadingRad = (headingSig.headingDeg * Math.PI) / 180;
    } else if (cleanGps?.courseDeg !== undefined && walkedDistM >= 35) {
      this.lastHeadingRad = (cleanGps.courseDeg * Math.PI) / 180;
    }

    // 3. Layer 2: Asymmetric Hysteresis Gates
    const cadence = pedometer?.cadenceStepsPerSec ?? 0;
    const speedMps = cleanGps?.speedMps ?? 0;
    const walkingScore =
      (motionSig?.envelope.payload.walking ? motionSig.confidence : 0) *
      (cadence >= 1.0 && cadence <= 2.6 ? 1.0 : cadence > 0 ? 0.5 : 0.85) *
      (walkedDistM >= 65 || (!currentPlace && (cleanGps?.horizontalAccuracyM ?? 99) < 40) ? 1.0 : 0.2);
    const walkGate = this.gates.outdoorWalk.update(walkingScore, nowMs);

    // EC-18: Elevator vertical transit holds PLACE_DEPARTED for 90s
    const departedRaw = nowMs < this.elevatorHoldUntilMs
      ? 0.0
      : !currentPlace && walkedDistM > 60 && !(ambientSig?.wifiConnected ?? false)
        ? 0.9
        : currentPlace
          ? 0.0
          : 0.4;
    const departGate = this.gates.placeDeparted.update(departedRaw, nowMs);
    if (departGate.justEntered && this.worldState.place.currentPlaceId) {
      this.lastPlaceIdForTransition = this.worldState.place.currentPlaceId;
      this.lastPlaceLeftAtMs = nowMs;
      this.registerBreakpoint(nowMs, 0.72);
    }

    const earbudsScore = audioRoute && audioRoute.outputPort === 'earbuds' ? 1.0 : 0.0;
    const earbudsGate = this.gates.earbudsWorn.update(earbudsScore, nowMs);

    const speechScore =
      focus?.isOnPhoneCall
        ? 1.0
        : audioRole && audioRole.envelope.payload.speakerRole === 'other'
          ? 0.95
          : audioRole && audioRole.envelope.payload.speakerRole === 'self'
            ? 0.68
            : 0.0;
    const speechGate = this.gates.activeSpeech.update(speechScore, nowMs);
    if (speechGate.justExited) this.registerBreakpoint(nowMs, 1.0); // Attelia post-conversation breakpoint!

    // EC-17: Crossing street safety detector (IMU yaw oscillation or intersection proximity)
    const crossScore =
      walkGate.active &&
      ((imu?.yawReversals3s ?? 0) >= 2 || (cleanGps?.nearIntersectionM ?? 999) < 12)
        ? 0.95
        : 0.0;
    const crossGate = this.gates.crossingStreet.update(crossScore, nowMs);

    const headStableScore =
      imu && (imu.angularVelocityDegPerSec ?? 0) < 8 && (imu.pitchVarianceDeg ?? 0) < 3 ? 0.9 : 0.4;
    const headStableGate = this.gates.headStableReading.update(headStableScore, nowMs);

    // EC-20: Driving safety lock (with optional explicit 1-tap Passenger Mode override)
    const passengerOverrideActive = Boolean(
      focus?.passengerOverrideUntilMs && nowMs < focus.passengerOverrideUntilMs,
    );
    const carConnected = Boolean(ambientSig?.carPlayConnected || audioRoute?.outputPort === 'car');
    const drivingRaw = passengerOverrideActive
      ? 0.0
      : carConnected
        ? 0.98
        : motionSig?.envelope.payload.automotive && speedMps > 4.5 && !(cleanGps?.isTransitCorridor)
          ? 0.90
          : 0.0;
    if (carConnected && !this.gates.drivingLock.isActive()) {
      // CarPlay enters faster (3s vs 15s)
      this.gates.drivingLock.forceState(true, nowMs);
    }
    const drivingGate = this.gates.drivingLock.update(drivingRaw, nowMs);

    // Continuity: Desktop Presence & Call Gates (EC-50..EC-53)
    const prelimPresence = this.presenceArbiter.evaluate({
      nowMs,
      outdoorWalkActive: walkGate.active,
      phoneScreenActive: Boolean(phoneScreen?.isScreenActive),
      atDeskActive: this.gates.atDeskActive.isActive(),
    });
    const deskGate = this.gates.atDeskActive.update(prelimPresence.bestDeskScore, nowMs);
    const deskCallGate = this.gates.desktopCallActive.update(prelimPresence.desktopCallActive ? 0.95 : 0.0, nowMs);
    if (deskGate.justExited || deskCallGate.justExited) {
      this.registerBreakpoint(nowMs, 0.9);
    }

    // Resolve Active Media Owner across iPhone + Mac/PC + External Speakers (EC-07, EC-49)
    const mediaCandidates = [];
    if (phoneMediaSig) {
      mediaCandidates.push({
        deviceId: phoneMediaSig.sourceDeviceId,
        kind: phoneMediaSig.sourceKind,
        isPlaying: phoneMediaSig.isPlaying,
        mediaType: phoneMediaSig.mediaType,
        earbudsConnectedHere: phoneMediaSig.earbudsConnectedHere ?? earbudsGate.active,
        isPrimaryAttentionSurface: prelimPresence.primarySurface !== 'DESKTOP_HOST',
        inProximity: true,
        isUnattendedRemoteSpeaker: Boolean(
          phoneMediaSig.isUnattendedRemoteSpeaker || audioRoute?.outputPort === 'airplay' || audioRoute?.outputPort === 'remote',
        ),
        lastUserControlAtMs: phoneMediaSig.lastUserControlAtMs ?? nowMs,
        controlEndpoint: 'ios://system-media',
      });
    }
    for (const hm of hostMediaSigs) {
      const hostRec = this.presenceArbiter.getHosts().find((h) => h.hostId === hm.sourceDeviceId);
      const inProx = Boolean(hostRec && hostRec.deskScore > 0.3 && !walkGate.active);
      mediaCandidates.push({
        deviceId: hm.sourceDeviceId,
        kind: hm.sourceKind,
        isPlaying: hm.isPlaying,
        mediaType: hm.mediaType,
        earbudsConnectedHere: Boolean(hm.earbudsConnectedHere),
        isPrimaryAttentionSurface: prelimPresence.activeHost?.hostId === hm.sourceDeviceId && deskGate.active,
        inProximity: inProx,
        isUnattendedRemoteSpeaker: !inProx && !hm.earbudsConnectedHere,
        lastUserControlAtMs: hm.lastUserControlAtMs ?? nowMs,
        controlEndpoint: `continuity://${hm.sourceDeviceId}`,
      });
    }
    const activeMediaOwner = resolveActiveMediaOwner(mediaCandidates, nowMs);
    const activeMediaPayload: MediaNowPlayingPayload | null =
      activeMediaOwner.deviceId === phoneMediaSig?.sourceDeviceId
        ? phoneMediaSig ?? null
        : hostMediaSigs.find((m) => m.sourceDeviceId === activeMediaOwner.deviceId) ?? phoneMediaSig ?? null;

    const mediaStableRaw =
      activeMediaPayload &&
      activeMediaPayload.isPlaying &&
      activeMediaPayload.mediaType === 'music' &&
      activeMediaPayload.durationSec >= 45 &&
      activeMediaOwner.kind !== 'none'
        ? 0.92
        : 0.0;
    const mediaStableGate = this.gates.mediaStreamStable.update(mediaStableRaw, nowMs);

    // 4. Calendar filtering (EC-21, EC-22, EC-29)
    const calParsed = filterValidCalendarEvents(calPayload?.events ?? []);
    this.allDayDigest = calParsed.allDayDigest;
    const activeMeeting = calParsed.meetings.find((m) => nowMs >= m.startMs && nowMs <= m.endMs) ?? null;
    const inActiveFocusBlock = calParsed.focusBlocks.some((b) => nowMs >= b.startMs && nowMs <= b.endMs);
    const nextMeeting = calParsed.meetings
      .filter((m) => m.startMs > nowMs)
      .sort((a, b) => a.startMs - b.startMs)[0] ?? null;

    if (this.worldState.calendar.inActiveMeeting && !activeMeeting) {
      this.registerBreakpoint(nowMs, 1.0); // Meeting ended breakpoint!
    }

    // 5. Next-Place Prediction
    const originCluster =
      currentPlace ??
      (this.lastPlaceIdForTransition
        ? this.places.clusters.find((c) => c.id === this.lastPlaceIdForTransition) ?? null
        : null);

    let calendarDestPlaceId: string | null = null;
    if (nextMeeting?.lat !== undefined && nextMeeting.lon !== undefined && nextMeeting.startMs - nowMs <= 60 * 60_000) {
      const matched = this.places.matchCurrentLocation(nextMeeting.lat, nextMeeting.lon, 50, []);
      calendarDestPlaceId = matched?.id ?? null;
    }

    const predictedNextPlaces = originCluster
      ? this.predictor.predict({
          fromCluster: originCluster,
          candidates: this.places.clusters,
          nowMs,
          walkedDistanceM: walkedDistM,
          headingRad: this.lastHeadingRad,
          calendarDestPlaceId,
          isHoliday: this.isHoliday,
          freezeDecay: isTravelMode,
          walkSpeedMps: speedMps > 0.7 ? speedMps : 1.35,
        })
      : [];

    // 6. Layer 3: 14-State Latent Situation HSMM
    const routinePrior = this.predictor.routinePrior(
      currentPlace?.id ?? null,
      nowMs,
      this.isHoliday,
      isTravelMode,
    );
    const isWearing = glassesStatus ? glassesStatus.isWearing : this.worldState.hardware.isWearingGlasses;
    const isInCase = glassesStatus ? glassesStatus.isInCase : this.worldState.hardware.isInCase;
    const isCharging = glassesStatus ? glassesStatus.isCharging : false;
    const glassesConnected = glassesStatus
      ? glassesStatus.connectType === 'connected'
      : this.worldState.hardware.glassesConnected;
    const glassesBatteryPct = glassesStatus?.batteryLevel ?? this.worldState.hardware.glassesBatteryPct;
    const hrRatio = ringBio?.heartRateBpm && ringBio.hrMaxBpm ? ringBio.heartRateBpm / ringBio.hrMaxBpm : null;

    const hsmmOut = this.hsmm.update({
      nowMs,
      placeCategory: currentPlace?.category ?? 'UNKNOWN',
      isWearingGlasses: isWearing,
      isInCase,
      isCharging,
      outdoorWalkActive: walkGate.active,
      walkDwellMs: this.gates.outdoorWalk.dwellMs(nowMs),
      cadenceStepsPerSec: cadence,
      speedMps,
      drivingLockActive: drivingGate.active,
      isTransitCorridor: Boolean(cleanGps?.isTransitCorridor),
      activeSpeech: speechGate.active,
      isOnPhoneCall: Boolean(focus?.isOnPhoneCall),
      inActiveMeeting: Boolean(activeMeeting),
      inActiveFocusBlock,
      atDeskActive: deskGate.active,
      desktopCallActive: deskCallGate.active,
      focusModeName: focus?.focusName ?? null,
      mediaPlayingMusic: Boolean(activeMediaPayload?.isPlaying && activeMediaPayload.mediaType === 'music'),
      heartRateRatio: hrRatio,
      sleepStageAsleep: Boolean(ringBio?.sleepStage && ringBio.sleepStage !== 'awake' && ringBio.sleepStage !== 'unknown'),
      minutesSinceWake: this.lastWakeAtMs !== null ? (nowMs - this.lastWakeAtMs) / 60_000 : null,
      isSocialVenuePoi: Boolean(cleanGps?.isSocialVenuePoi),
      isTravelMode,
      topNextPlaceProb: predictedNextPlaces[0]?.probability ?? 0,
      topNextPlaceCategory: predictedNextPlaces[0]?.category ?? null,
      bearingAlignment: predictedNextPlaces[0]?.bearingAlignment ?? 0,
      routinePrior,
    });

    if (hsmmOut.switchedFrom) {
      this.closeOrStartEpisode(hsmmOut.dominant, currentPlace, hsmmOut.confidence, nowMs);
      this.predictor.recordSituationObservation(currentPlace?.id ?? null, hsmmOut.dominant, nowMs, 0.4, this.isHoliday);
    } else if (this.episodes.length === 0) {
      this.closeOrStartEpisode(hsmmOut.dominant, currentPlace, hsmmOut.confidence, nowMs);
    } else {
      this.episodes[this.episodes.length - 1].endMs = nowMs;
    }

    // Mic Handoff Watchdog & Safety Abort (EC-55)
    const handoffTick = this.micHandoff.tick(nowMs, {
      glassesConnected,
      isWearingGlasses: isWearing,
      isOnPhoneCall: Boolean(focus?.isOnPhoneCall),
    });
    if (handoffTick.mustCloseMic) {
      this.callbacks.onMicHandoffControl?.({ openMic: false, status: this.micHandoff.getStatus() });
    }

    const breakpointDecay = Math.exp(-Math.max(0, nowMs - this.lastBreakpointAtMs) / 25_000);
    const breakpointScore = nowMs - this.lastBreakpointAtMs <= 25_000 ? this.lastBreakpointStrength * breakpointDecay : 0;

    const headState: WorldState['hardware']['headState'] =
      (imu?.angularVelocityDegPerSec ?? 0) > 25
        ? 'RAPID_TURN'
        : walkGate.active
          ? 'WALKING_GAIT'
          : headStableGate.active
            ? 'STILL'
            : 'STILL';

    const handoffStatus = this.micHandoff.getStatus();

    const nextWs: WorldState = {
      timestampMs: nowMs,
      dominantSituation: hsmmOut.dominant,
      situationBelief: hsmmOut.belief,
      situationConfidence: hsmmOut.confidence,
      situationDwellMs: this.hsmm.dwellMs(nowMs),
      isTravelMode,
      place: {
        currentPlaceId: currentPlace?.id ?? null,
        currentPlaceCategory: currentPlace?.category ?? 'UNKNOWN',
        currentPlaceLabel: currentPlace?.label ?? null,
        placeDwellMs: currentPlace ? Math.max(0, nowMs - currentPlace.lastVisitedMs) : 0,
        visitCount: currentPlace?.visitCount ?? 0,
        walkedDistanceFromAnchorM: Math.round(walkedDistM),
        predictedNextPlaces: predictedNextPlaces.slice(0, 3),
      },
      hardware: {
        glassesConnected,
        ringConnected: glassesStatus?.ringConnected ?? this.worldState.hardware.ringConnected,
        isWearingGlasses: isWearing,
        isInCase,
        glassesBatteryPct,
        ringBatteryPct: glassesStatus?.ringBatteryLevel ?? this.worldState.hardware.ringBatteryPct,
        nativeG2AppActive: glassesFg?.nativeG2AppActive ?? this.worldState.hardware.nativeG2AppActive,
        headState,
      },
      etiquetteAndSafety: {
        isSpeakingOrInConversation: speechGate.active,
        isOnPhoneCall: Boolean(focus?.isOnPhoneCall),
        isCrossingStreet: crossGate.active,
        isDrivingSafetyLock: drivingGate.active,
        isPhoneScreenActive: Boolean(phoneScreen?.isScreenActive),
        isFocusModeActive: Boolean(focus?.isFocused),
        focusModeName: focus?.focusName ?? null,
        isCinemaMode: Boolean(cleanGps?.isCinemaPoi),
      },
      media: {
        isPlaying: Boolean(activeMediaPayload?.isPlaying),
        mediaType: activeMediaPayload?.mediaType ?? 'unknown',
        outputRoute:
          audioRoute?.outputPort === 'airplay' || audioRoute?.outputPort === 'remote'
            ? 'external_airplay_or_remote'
            : audioRoute?.outputPort ?? (earbudsGate.active ? 'earbuds' : 'speaker'),
        earbudsWorn: earbudsGate.active,
        trackId: activeMediaPayload?.trackId ?? null,
        title: activeMediaPayload?.title ?? null,
        artist: activeMediaPayload?.artist ?? null,
        albumId: activeMediaPayload?.albumId ?? null,
        durationSec: activeMediaPayload?.durationSec ?? 0,
        elapsedSec: activeMediaPayload?.elapsedSec ?? 0,
        recentSkipCount60s: this.triggerState.recentSkipTimestampsMs.length,
        sourceLabel: activeMediaPayload?.sourceLabel ?? null,
        artworkUrl: activeMediaPayload?.artworkUrl ?? null,
      },
      calendar: {
        inActiveMeeting: Boolean(activeMeeting),
        activeMeetingTitle: activeMeeting?.title ?? null,
        activeMeetingIsExternal: Boolean(activeMeeting?.isExternal),
        nextMeetingId: nextMeeting?.id ?? null,
        nextMeetingTitle: nextMeeting?.title ?? null,
        nextMeetingStartsInSec: nextMeeting ? Math.round((nextMeeting.startMs - nowMs) / 1000) : null,
        nextMeetingIsInPerson: Boolean(nextMeeting && nextMeeting.lat !== undefined),
        nextMeetingEtaDeltaSec: null,
        nextMeetingBrief: nextMeeting?.aiBrief ?? null,
      },
      continuity: {
        primarySurface: prelimPresence.primarySurface,
        activeHostId: prelimPresence.activeHost?.hostId ?? null,
        activeHostName: prelimPresence.activeHost?.hostName ?? null,
        atDeskActive: deskGate.active,
        desktopCallActive: deskCallGate.active,
        desktopAppCategory: prelimPresence.activeHost?.presence.appCategory ?? null,
        activeMediaOwner,
        micHandoffState: handoffStatus.state,
        micHandoffSessionId: handoffStatus.sessionId,
        micHandoffTargetHostId: handoffStatus.targetHostId,
      },
      weather: {
        tempC: weather?.tempC ?? this.worldState.weather.tempC,
        condition: weather?.condition ?? this.worldState.weather.condition,
        precipNext15mMmPerHr: weather?.precipNext15mMmPerHr ?? 0,
        precipDeltaMmPerHr: weather?.precipDeltaMmPerHr ?? 0,
        rainStartsInMin: weather?.rainStartsInMin ?? null,
      },
      motion: {
        cadenceStepsPerSec: cadence,
        outdoorWalkActive: walkGate.active,
        speedMps,
      },
      routineAnomalyScore: this.predictor.computeRoutineAnomaly(
        currentPlace?.id ?? null,
        hsmmOut.dominant,
        nowMs,
        this.isHoliday,
      ),
      breakpointScore,
      interruptibilityScore: 0,
      hardVetoReason: null,
    };

    // 7. Layer 4: Continuous Interruptibility I(t)
    const inter = computeInterruptibility(nextWs, this.recentPresented, nowMs);
    nextWs.interruptibilityScore = inter.score;
    nextWs.hardVetoReason = inter.hardVetoReason;
    this.worldState = nextWs;

    // 8. Update active card lifecycle (examination tracking, fade-out, expiry, hard-veto clear)
    this.updateActiveCardLifecycle(nowMs, dtMs, headStableGate.active);

    // 9. Low-battery P1 / P0 safety cards (EC-31)
    const candidates: CardCandidate[] = [];
    if (glassesBatteryPct <= 5 && !this.prevLowBattAlerted5 && isWearing) {
      this.prevLowBattAlerted5 = true;
      candidates.push({
        id: `card_batt_5_${nowMs}`,
        dedupeKey: 'battery_5',
        family: 'focus_nudge',
        tier: 'P0_SAFETY_URGENT',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 15_000,
        eyebrow: 'CRITICAL BATTERY',
        headline: `Glasses at ${glassesBatteryPct}%`,
        detail: 'Place in case soon',
        actions: [{ id: 'dismiss', label: 'OK', command: 'dismiss' }],
        triggerConfidence: 1.0,
        domainSignal: 1.0,
      });
    } else if (glassesBatteryPct <= 15 && glassesBatteryPct > 5 && !this.prevLowBattAlerted15 && isWearing) {
      this.prevLowBattAlerted15 = true;
      candidates.push({
        id: `card_batt_15_${nowMs}`,
        dedupeKey: 'battery_15',
        family: 'focus_nudge',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 25_000,
        eyebrow: 'LOW BATTERY',
        headline: `G2 at ${glassesBatteryPct}% · Power Saver`,
        detail: 'Ambient cards paused',
        actions: [{ id: 'dismiss', label: 'OK', command: 'dismiss' }],
        triggerConfidence: 1.0,
        domainSignal: 0.9,
      });
    }

    // 10. Generate context triggers (skip during reconnect 3s settle window EC-32)
    if (nowMs >= this.reconnectSettleUntilMs) {
      if (activeMediaPayload) {
        const musicRes = evaluateMusicTrigger({
          media: activeMediaPayload,
          ws: nextWs,
          state: this.triggerState,
          nowMs,
          mediaStableActive: mediaStableGate.active,
        });
        if (musicRes.candidate) candidates.push(musicRes.candidate);
      }

      const walkCard = evaluateWalkNavTrigger({ ws: nextWs, state: this.triggerState, nowMs });
      if (walkCard) candidates.push(walkCard);

      const calCards = evaluateCalendarTriggers({
        meetings: calParsed.meetings,
        ws: nextWs,
        state: this.triggerState,
        nowMs,
        currentLatLon: cleanGps ? { lat: cleanGps.lat, lon: cleanGps.lon } : this.lastGoodGps,
      });
      candidates.push(...calCards);

      const weatherCard = evaluateWeatherTrigger({ ws: nextWs, state: this.triggerState, nowMs });
      if (weatherCard) candidates.push(weatherCard);

      const arrivalCard = evaluatePlaceArrivalTrigger({ ws: nextWs, state: this.triggerState, nowMs });
      if (arrivalCard) candidates.push(arrivalCard);

      const focusCard = evaluateFocusNudgeTrigger({ ws: nextWs, state: this.triggerState, nowMs });
      if (focusCard) candidates.push(focusCard);
    }

    // 11. Evaluate each candidate through Policy + Bandit + Attention Engine
    for (const c of candidates) {
      this.submitCandidate(c, nowMs);
    }

    // 12. Drain queue if slot is free and inter-card 8s silent gap satisfied
    this.drainQueue(nowMs);

    return this.worldState;
  }

  /** Directly inject a custom CardCandidate (e.g., voice_ambient or external trigger). */
  submitCandidate(card: CardCandidate, nowMs = this.worldState.timestampMs): DecisionTrace {
    const decisionId = `dec_${nowMs.toString(36)}_${++this.lastDecisionSeq}`;
    const ws = this.worldState;
    const bucketSnap = this.bucket.snapshot(nowMs);
    const bandit = this.bandits[card.family];

    const x = extractFeatureVector({
      ws,
      card,
      nowMs,
      shortBucketRatio: bucketSnap.shortRatio,
      minsSinceLastFamilyCard: this.cooldowns.minutesSinceLast(card.family, nowMs),
      familyRecentEma: bandit.recentRewardEma,
      isHoliday: this.isHoliday,
    });

    const localPenalty = this.cooldowns.localSuppressionPenalty(card.family, nowMs);
    const banditOut = bandit.score(x, localPenalty, this.deterministicBandit);

    const makeTrace = (
      decision: DecisionTrace['decision'],
      reasonCode: string,
    ): DecisionTrace => {
      const trace: DecisionTrace = {
        decisionId,
        timestampMs: nowMs,
        family: card.family,
        tier: card.tier,
        eyebrow: card.eyebrow,
        headline: card.headline,
        detail: card.detail,
        situation: ws.dominantSituation,
        placeLabel: ws.place.currentPlaceLabel,
        interruptibilityScore: Number(ws.interruptibilityScore.toFixed(3)),
        banditScore: Number(banditOut.finalScore.toFixed(3)),
        ucbMean: Number(banditOut.ucbMean.toFixed(3)),
        ucbBonus: Number(banditOut.ucbBonus.toFixed(3)),
        tsProb: Number(banditOut.tsProb.toFixed(3)),
        threshold: Number(bandit.threshold.toFixed(3)),
        decision,
        reasonCode,
        featureVector: Array.from(x),
      };
      this.decisions.unshift(trace);
      if (this.decisions.length > 250) this.decisions.pop();
      this.callbacks.onDecisionLogged?.(trace);
      return trace;
    };

    // P3 Dashboard never pops HUD
    if (card.tier === 'P3_PASSIVE_DASHBOARD') {
      return makeTrace('DROPPED', 'PASSIVE_DASHBOARD_ONLY');
    }

    // Hard Policy Rules (evaluated deterministically BEFORE bandit!)
    const ruleHit = this.rules.evaluate(card.family, ws, nowMs, this.isHoliday);
    if (ruleHit?.effect === 'NEVER' && card.tier !== 'P0_SAFETY_URGENT') {
      return makeTrace('SUPPRESSED', `RULE:${ruleHit.rule.id}`);
    }

    // Hard hardware / safety vetoes
    if (ws.hardVetoReason) {
      // EC-17: Crosswalk safety deferral keeps P1/P0 in queue for up to 10s
      if (ws.hardVetoReason === 'CROSSING_STREET' && (card.tier === 'P1_TIMELY_ACTION' || card.tier === 'P0_SAFETY_URGENT')) {
        const trace = makeTrace('QUEUED', 'DEFERRED:SAFETY_CROSSWALK');
        this.enqueueCard(card, banditOut.finalScore, trace);
        return trace;
      }
      if (card.tier === 'P0_SAFETY_URGENT' && ws.hardVetoReason === 'CRITICAL_BATTERY') {
        // Allow critical battery P0 alert when wearing glasses!
      } else {
        return makeTrace('SUPPRESSED', `HARD_VETO:${ws.hardVetoReason}`);
      }
    }

    // EC-31: Low battery <15% suppresses P2 ambient cards
    if (ws.hardware.glassesBatteryPct < 15 && card.tier === 'P2_AMBIENT_GLANCE') {
      return makeTrace('SUPPRESSED', 'POWER_SAVER_LOW_BATTERY');
    }

    // Per-family cooldown & consecutive-dismiss backoff (bypassed by P0 or ALWAYS rule)
    if (card.tier !== 'P0_SAFETY_URGENT' && ruleHit?.effect !== 'ALWAYS') {
      const cdReason = this.cooldowns.checkBlocked(card.family, nowMs, Boolean(card.inPlaceUpdate));
      if (cdReason) {
        return makeTrace('SUPPRESSED', cdReason);
      }
    }

    // Interruptibility gate (relaxed at breakpoints for P1; bypassed by active in-place skip-burst!)
    const baseGate = TIER_INTERRUPTIBILITY_GATES[card.tier];
    const effectiveGate =
      card.tier === 'P1_TIMELY_ACTION' && ws.breakpointScore >= 0.4 ? 0.30 : baseGate;

    if (
      card.tier !== 'P0_SAFETY_URGENT' &&
      ruleHit?.effect !== 'ALWAYS' &&
      !card.inPlaceUpdate &&
      ws.interruptibilityScore < effectiveGate
    ) {
      if (card.tier === 'P1_TIMELY_ACTION') {
        // Hold P1 in queue waiting for breakpoint / end of conversation
        const trace = makeTrace('QUEUED', `DEFERRED:LOW_INTERRUPTIBILITY_${ws.dominantSituation}`);
        this.enqueueCard(card, banditOut.finalScore, trace);
        return trace;
      }
      return makeTrace('SUPPRESSED', `LOW_INTERRUPTIBILITY:${ws.dominantSituation}`);
    }

    // Contextual Bandit Decision (bypassed only by P0 or ALWAYS rule)
    if (card.tier !== 'P0_SAFETY_URGENT' && ruleHit?.effect !== 'ALWAYS' && !banditOut.show) {
      return makeTrace('SUPPRESSED', 'BANDIT_BELOW_THRESHOLD');
    }

    // Dual-window Token Bucket (skip-burst in-place update does not consume extra tokens EC-01)
    if (!card.inPlaceUpdate && !this.bucket.canAfford(card.tier, nowMs)) {
      if (card.tier === 'P1_TIMELY_ACTION') {
        const trace = makeTrace('QUEUED', 'DEFERRED:TOKEN_BUDGET');
        this.enqueueCard(card, banditOut.finalScore, trace);
        return trace;
      }
      return makeTrace('SUPPRESSED', 'TOKEN_BUDGET_EMPTY');
    }

    // EC-01 In-place skip-burst upgrade on currently visible music card!
    if (card.inPlaceUpdate && this.activeCard && this.activeCard.card.family === 'music') {
      const trace = makeTrace('PRESENTED', 'SKIP_BURST_IN_PLACE');
      this.activeCard = {
        ...this.activeCard,
        card,
        expiresAtMs: nowMs + 4_500,
        textColor: selectAdaptiveTextColor(ws, false),
        ackMessage: undefined,
      };
      this.callbacks.onCardRender?.(this.activeCard);
      return trace;
    }

    // P0 Preemption over P1/P2
    if (card.tier === 'P0_SAFETY_URGENT' && this.activeCard && this.activeCard.card.tier !== 'P0_SAFETY_URGENT') {
      this.clearActiveCard(nowMs, 'PREEMPTED');
    }

    // Single-slot arbiter + 8s silent inter-card gap (EC-35)
    // Active skip-burst mode (`inPlaceUpdate`) bypasses the 8s gap so rapid track skipping stays responsive!
    const gapSatisfied =
      nowMs - this.lastCardClearedAtMs >= 8_000 ||
      card.tier === 'P0_SAFETY_URGENT' ||
      Boolean(card.inPlaceUpdate);
    if (this.activeCard || !gapSatisfied) {
      const trace = makeTrace('QUEUED', this.activeCard ? 'QUEUED:SLOT_BUSY' : 'QUEUED:INTER_CARD_GAP');
      this.enqueueCard(card, banditOut.finalScore, trace);
      return trace;
    }

    const trace = makeTrace('PRESENTED', ruleHit?.effect === 'ALWAYS' ? `RULE:${ruleHit.rule.id}` : 'PASSED_ALL_GATES');
    this.presentCard(card, trace, nowMs);
    return trace;
  }

  // ---------- Hardware Gesture & Feedback Handling ----------

  handleHardwareGesture(input: HardwareGestureInput): {
    handled: boolean;
    actionExecuted?: CardAction;
    note?: string;
  } {
    const { type, nowMs } = input;

    // EC-33: Ignore lone ring clicks/scrolls when HUD is SILENT (prevents accidental pocket presses)
    if (!this.activeCard) {
      if (type === 'LONG_PRESS') {
        return { handled: true, note: 'SUMMON_DASHBOARD_OR_MENU' };
      }
      return { handled: false, note: 'IGNORED_WHILE_SILENT' };
    }

    const active = this.activeCard;
    const elapsedMs = nowMs - active.presentedAtMs;

    // EC-33: 300ms post-render click-on-arrival grace guard!
    if (type === 'CLICK' && elapsedMs < 300) {
      return { handled: false, note: 'IGNORED_300MS_ARRIVAL_GRACE' };
    }

    if (type === 'SCROLL_UP' || type === 'SCROLL_DOWN') {
      // Deliberate scroll extends dwell by +5s and reveals inline action/rating controls
      active.state = 'EXTENDED';
      active.showInlineRating = true;
      active.expiresAtMs = Math.max(active.expiresAtMs, nowMs + 5_500);
      const totalItems = active.card.actions.length + 3; // + [Good, Less, Mute]
      const delta = type === 'SCROLL_DOWN' ? 1 : -1;
      active.selectedActionIndex =
        input.selectedIndex !== undefined
          ? Math.max(0, Math.min(totalItems - 1, input.selectedIndex))
          : (active.selectedActionIndex + delta + totalItems) % totalItems;
      this.callbacks.onCardRender?.(active);
      return { handled: true, note: 'EXTENDED_AND_SCROLLED' };
    }

    if (type === 'DOUBLE_CLICK') {
      // < 1.2s = Instant Annoyance Dismiss (-0.8); >= 1.2s = Read-and-Clear (-0.2)
      const outcome: FeedbackOutcome = elapsedMs < 1_200 ? 'INSTANT_DISMISS' : 'LATE_CLEAR';
      this.clearActiveCard(nowMs, outcome, elapsedMs);
      return { handled: true, note: outcome };
    }

    if (type === 'MENU_ITEM' && input.menuItemId !== undefined) {
      if (input.menuItemId === 1) {
        this.applyExplicitFeedback({ decisionId: active.decisionId, rating: 'up', nowMs, source: 'glasses_ring' });
        this.showAckAndClear(active, 'Noted +', nowMs);
        return { handled: true, note: 'MENU_THUMBS_UP' };
      }
      if (input.menuItemId === 2) {
        this.applyExplicitFeedback({ decisionId: active.decisionId, rating: 'down', nowMs, source: 'glasses_ring' });
        this.showAckAndClear(active, 'Less like this', nowMs);
        return { handled: true, note: 'MENU_THUMBS_DOWN' };
      }
      if (input.menuItemId === 3) {
        this.applyExplicitFeedback({
          decisionId: active.decisionId,
          rating: 'down',
          pinNeverInCurrentSituation: true,
          nowMs,
          source: 'glasses_ring',
        });
        this.showAckAndClear(active, `Muted in ${this.worldState.dominantSituation}`, nowMs);
        return { handled: true, note: 'MENU_MUTE_CONTEXT' };
      }
      return { handled: false };
    }

    if (type === 'CLICK') {
      const idx = input.selectedIndex ?? active.selectedActionIndex;
      const actionCount = active.card.actions.length;

      // Inline rating rail slots (revealed on scroll)
      if (active.showInlineRating && idx >= actionCount) {
        const ratingSlot = idx - actionCount;
        if (ratingSlot === 0) {
          this.applyExplicitFeedback({ decisionId: active.decisionId, rating: 'up', nowMs, source: 'glasses_ring' });
          this.showAckAndClear(active, 'Noted +', nowMs);
          return { handled: true, note: 'INLINE_THUMBS_UP' };
        }
        if (ratingSlot === 1) {
          this.applyExplicitFeedback({ decisionId: active.decisionId, rating: 'down', nowMs, source: 'glasses_ring' });
          this.showAckAndClear(active, 'Less like this', nowMs);
          return { handled: true, note: 'INLINE_THUMBS_DOWN' };
        }
        this.applyExplicitFeedback({
          decisionId: active.decisionId,
          rating: 'down',
          pinNeverInCurrentSituation: true,
          nowMs,
          source: 'glasses_ring',
        });
        this.showAckAndClear(active, 'Rule pinned', nowMs);
        return { handled: true, note: 'INLINE_MUTE_CONTEXT' };
      }

      const action = active.card.actions[idx] ?? active.card.actions[0];
      if (!action || action.command === 'dismiss') {
        const outcome: FeedbackOutcome = elapsedMs < 1_200 ? 'INSTANT_DISMISS' : 'LATE_CLEAR';
        this.clearActiveCard(nowMs, outcome, elapsedMs);
        return { handled: true, actionExecuted: action, note: outcome };
      }

      // Execute primary CTA! ("Oh, fuck yeah, there it is. Beep.")
      this.callbacks.onCardAction?.(action, active);

      // Route media control to active desktop host if Continuity owns playback (EC-49)
      if (
        action.targetHostId &&
        (action.command === 'media_next' || action.command === 'media_prev' || action.command === 'media_play_pause')
      ) {
        const cmdMap = {
          media_next: 'next',
          media_prev: 'previous',
          media_play_pause: 'play_pause',
        } as const;
        this.callbacks.onContinuityOutbound?.({
          type: 'MEDIA_CONTROL_CMD',
          targetHostId: action.targetHostId,
          action: cmdMap[action.command],
          requestId: `cmd_${nowMs}`,
        });
      }

      this.recordOutcomeForDecision(active.decisionId, active.card.family, active.featureVector, 'ACTION_TAKEN', nowMs, elapsedMs, active.dwellDurationMs);
      this.cooldowns.recordActionOrPositive(active.card.family);
      this.showAckAndClear(active, `✓ ${action.label}`, nowMs);
      return { handled: true, actionExecuted: action, note: 'ACTION_TAKEN' };
    }

    return { handled: false };
  }

  /**
   * Explicit per-person training (👍 / 👎 / Counterfactual 👍 on SUPPRESSED / 5s Undo / 1-tap Rule Pinning).
   * Handles EC-44 (reversible undo), EC-45 (counterfactual recovery), EC-47 (delayed replacement, zero double-count).
   */
  applyExplicitFeedback(params: {
    decisionId: string;
    rating?: 'up' | 'down' | null;
    isUndo?: boolean;
    pinNeverInCurrentSituation?: boolean;
    nowMs?: number;
    source?: 'glasses_ring' | 'ios_timeline' | 'studio_ui';
  }): { updated: boolean; ruleCreated?: PolicyRule } {
    const nowMs = params.nowMs ?? this.worldState.timestampMs;
    const trace = this.decisions.find((d) => d.decisionId === params.decisionId);
    if (!trace) return { updated: false };

    const bandit = this.bandits[trace.family];

    if (params.isUndo) {
      bandit.undoDecision(trace.decisionId);
      this.cooldowns.clearExplicitThumbsDown(trace.family);
      trace.explicitRating = null;
      trace.outcome = undefined;
      return { updated: true };
    }

    let ruleCreated: PolicyRule | undefined;
    if (params.pinNeverInCurrentSituation) {
      ruleCreated = this.rules.addRule({
        effect: 'NEVER',
        family: trace.family,
        situation: trace.situation,
        label: `Never show ${trace.family} during ${trace.situation}`,
        enabled: true,
        createdAtMs: nowMs,
      });
    }

    if (params.rating === 'up') {
      const outcome: FeedbackOutcome =
        trace.outcome === 'ACTION_TAKEN' ? 'ACTION_AND_THUMBS_UP' : 'EXPLICIT_THUMBS_UP';
      this.recordOutcomeForDecision(trace.decisionId, trace.family, trace.featureVector, outcome, nowMs);
      this.cooldowns.recordActionOrPositive(trace.family);
      trace.explicitRating = 'up';
      return { updated: true, ruleCreated };
    }

    if (params.rating === 'down') {
      this.recordOutcomeForDecision(trace.decisionId, trace.family, trace.featureVector, 'EXPLICIT_THUMBS_DOWN', nowMs);
      this.cooldowns.recordExplicitThumbsDown(trace.family, nowMs);
      trace.explicitRating = 'down';
      return { updated: true, ruleCreated };
    }

    return { updated: false, ruleCreated };
  }

  /** Allow user to re-label an episode in the Day Timeline Map (EC-12). */
  correctEpisodeLabel(episodeId: string, newSituation: SituationState): boolean {
    const ep = this.episodes.find((e) => e.id === episodeId);
    if (!ep) return false;
    ep.situation = newSituation;
    ep.userCorrected = true;
    this.predictor.recordSituationObservation(ep.placeId, newSituation, ep.startMs, 2.5, this.isHoliday);
    return true;
  }

  getDayMapSnapshot(nowMs = this.worldState.timestampMs): DayMapSnapshot {
    const bSnap = this.bucket.snapshot(nowMs);
    const banditSummaries = {} as DayMapSnapshot['banditSummaries'];
    for (const fam of ALL_CARD_FAMILIES) {
      banditSummaries[fam] = this.bandits[fam].getSummary();
    }
    const hourAgo = nowMs - 3_600_000;
    return {
      generatedAtMs: nowMs,
      worldState: this.worldState,
      activeCard: this.activeCard,
      episodes: this.episodes.slice(-40),
      decisions: this.decisions.slice(0, 60),
      places: this.places.clusters,
      rules: this.rules.rules,
      attentionBudget: {
        shortTokens: bSnap.shortTokens,
        shortCap: bSnap.shortCap,
        longTokens: bSnap.longTokens,
        longCap: bSnap.longCap,
        cardsPresentedLastHour: this.recentPresented.filter((p) => p.ts >= hourAgo).length,
      },
      banditSummaries,
    };
  }

  /** Atomic state persistence for iOS Jetsam recovery (EC-36). */
  serializeState() {
    return {
      version: 1,
      installMs: this.installMs,
      totalInteractions: this.totalInteractions,
      places: this.places.clusters,
      predictor: this.predictor.serialize(),
      rules: this.rules.rules,
      bandits: Object.fromEntries(
        ALL_CARD_FAMILIES.map((f) => [f, this.bandits[f].serialize()]),
      ),
      episodes: this.episodes.slice(-50),
      decisions: this.decisions.slice(0, 100),
    };
  }

  hydrateState(raw: ReturnType<ContextOSEngine['serializeState']>, nowMs = Date.now()): void {
    this.installMs = raw.installMs;
    this.totalInteractions = raw.totalInteractions;
    this.places.clusters = raw.places;
    this.predictor.hydrate(raw.predictor);
    this.rules.rules = raw.rules;
    for (const f of ALL_CARD_FAMILIES) {
      if (raw.bandits[f]) this.bandits[f].hydrate(raw.bandits[f]);
    }
    this.episodes = raw.episodes ?? [];
    this.decisions = raw.decisions ?? [];
    // EC-36: Expire stale sensor signals on warm restart
    this.signals.expireOlderThanTtl(nowMs);
  }

  // ---------- Internal Lifecycle Helpers ----------

  private presentCard(card: CardCandidate, trace: DecisionTrace, nowMs: number): void {
    const bandit = this.bandits[card.family];
    const wordCount = `${card.headline} ${card.detail}`.trim().split(/\s+/).length;
    const dwellMs = bandit.computeDwellMs(wordCount, this.worldState.motion.outdoorWalkActive);
    const isUrgent = card.tier === 'P0_SAFETY_URGENT' || (card.family === 'weather_shift' && card.tier === 'P1_TIMELY_ACTION');

    // EC-39: Adaptive input hint for Ring vs Temple when R1 is disconnected
    const primaryLabel = card.actions[0]?.label ?? 'OK';
    const inputHint = this.worldState.hardware.ringConnected
      ? `Ring tap: ${primaryLabel}`
      : `Temple tap: ${primaryLabel}`;

    this.activeCard = {
      decisionId: trace.decisionId,
      card,
      state: 'PRESENTED',
      presentedAtMs: nowMs,
      dwellDurationMs: dwellMs,
      expiresAtMs: nowMs + dwellMs,
      textColor: selectAdaptiveTextColor(this.worldState, isUrgent),
      inputHint,
      showInlineRating: false,
      selectedActionIndex: 0,
      headExaminedMs: 0,
      featureVector: trace.featureVector,
    };

    if (!card.inPlaceUpdate) {
      this.bucket.consume(card.tier, nowMs);
    }
    this.cooldowns.recordPresented(card.family, nowMs);
    this.recentPresented.push({ ts: nowMs, dismissed: false });
    if (this.recentPresented.length > 60) this.recentPresented.shift();
    this.callbacks.onCardRender?.(this.activeCard);
  }

  private showAckAndClear(active: ActiveCardView, msg: string, nowMs: number): void {
    active.state = 'ACTED';
    active.ackMessage = msg;
    active.expiresAtMs = nowMs + 450;
    this.callbacks.onCardRender?.(active);
  }

  private updateActiveCardLifecycle(nowMs: number, dtMs: number, headStable: boolean): void {
    if (!this.activeCard) return;
    const active = this.activeCard;

    // Immediate hard-veto clear (e.g. glasses removed EC-30 or native G2 app opened EC-34)
    if (
      this.worldState.hardVetoReason === 'GLASSES_NOT_WORN' ||
      this.worldState.hardVetoReason === 'NATIVE_G2_APP_ACTIVE' ||
      this.worldState.hardVetoReason === 'GLASSES_DISCONNECTED'
    ) {
      this.clearActiveCard(nowMs, 'PASSIVE_UNEXAMINED');
      return;
    }

    if (headStable && !this.worldState.etiquetteAndSafety.isPhoneScreenActive) {
      active.headExaminedMs += dtMs;
    }

    if (active.state === 'ACTED' || active.state === 'FEEDBACK_GIVEN') {
      if (nowMs >= active.expiresAtMs) {
        this.activeCard = null;
        this.lastCardClearedAtMs = nowMs;
        this.callbacks.onCardRender?.(null);
      }
      return;
    }

    if (active.state === 'FADING') {
      if (nowMs >= active.expiresAtMs) {
        const examined = active.headExaminedMs >= 600;
        this.clearActiveCard(nowMs, examined ? 'PASSIVE_EXAMINED' : 'PASSIVE_UNEXAMINED');
      }
      return;
    }

    if (nowMs >= active.expiresAtMs + 300) {
      // Card expired long ago (e.g., after sleep/tick jump) — clear directly to SILENT
      const examined = active.headExaminedMs >= 600;
      this.clearActiveCard(nowMs, examined ? 'PASSIVE_EXAMINED' : 'PASSIVE_UNEXAMINED');
      return;
    }

    if (nowMs >= active.expiresAtMs) {
      // Smooth 300ms fade-out (textColor -> 2 -> clear)
      active.state = 'FADING';
      active.textColor = 2;
      active.expiresAtMs = nowMs + 300;
      this.callbacks.onCardRender?.(active);
    }
  }

  private clearActiveCard(nowMs: number, outcome: FeedbackOutcome, reactionTimeMs?: number): void {
    const active = this.activeCard;
    if (!active) return;

    const wasDismissed = outcome === 'INSTANT_DISMISS';
    if (wasDismissed && this.recentPresented.length > 0) {
      this.recentPresented[this.recentPresented.length - 1].dismissed = true;
      this.cooldowns.recordDismiss(active.card.family, nowMs);
    }

    this.recordOutcomeForDecision(
      active.decisionId,
      active.card.family,
      active.featureVector,
      outcome,
      nowMs,
      reactionTimeMs,
      active.dwellDurationMs,
    );

    this.activeCard = null;
    this.lastCardClearedAtMs = nowMs;
    this.callbacks.onCardRender?.(null);
  }

  private recordOutcomeForDecision(
    decisionId: string,
    family: CardFamily,
    featureVector: number[],
    outcome: FeedbackOutcome,
    nowMs: number,
    reactionTimeMs?: number,
    dwellDurationMs?: number,
  ): void {
    const updated = this.bandits[family].observeOutcome({
      decisionId,
      timestampMs: nowMs,
      x: featureVector,
      outcome,
      reactionTimeMs,
      dwellDurationMs,
    });
    if (updated) this.totalInteractions += 1;
    const trace = this.decisions.find((d) => d.decisionId === decisionId);
    if (trace) trace.outcome = outcome;
  }

  private enqueueCard(candidate: CardCandidate, score: number, trace: DecisionTrace): void {
    this.cardQueue = this.cardQueue.filter((q) => q.candidate.dedupeKey !== candidate.dedupeKey);
    this.cardQueue.push({ candidate, score, trace });
    const tierOrder: Record<PriorityTier, number> = {
      P0_SAFETY_URGENT: 0,
      P1_TIMELY_ACTION: 1,
      P2_AMBIENT_GLANCE: 2,
      P3_PASSIVE_DASHBOARD: 3,
    };
    this.cardQueue.sort((a, b) => {
      const td = tierOrder[a.candidate.tier] - tierOrder[b.candidate.tier];
      return td !== 0 ? td : b.score - a.score;
    });
    if (this.cardQueue.length > 3) this.cardQueue.length = 3;
  }

  private drainQueue(nowMs: number): void {
    this.cardQueue = this.cardQueue.filter((q) => q.candidate.expiresAtMs > nowMs);
    if (this.cardQueue.length === 0 || this.activeCard) return;

    const top = this.cardQueue[0];
    const gapSatisfied = nowMs - this.lastCardClearedAtMs >= 8_000 || top.candidate.tier === 'P0_SAFETY_URGENT';
    if (!gapSatisfied) return;
    if (this.worldState.hardVetoReason) return;

    const baseGate = TIER_INTERRUPTIBILITY_GATES[top.candidate.tier];
    const effGate = top.candidate.tier === 'P1_TIMELY_ACTION' && this.worldState.breakpointScore >= 0.4 ? 0.30 : baseGate;
    if (top.candidate.tier !== 'P0_SAFETY_URGENT' && this.worldState.interruptibilityScore < effGate) return;
    if (!this.bucket.canAfford(top.candidate.tier, nowMs)) return;

    this.cardQueue.shift();
    top.trace.decision = 'PRESENTED';
    top.trace.reasonCode = 'DEQUEUED_AND_PRESENTED';
    this.presentCard(top.candidate, top.trace, nowMs);
  }

  private registerBreakpoint(nowMs: number, strength: number): void {
    this.lastBreakpointAtMs = nowMs;
    this.lastBreakpointStrength = Math.max(0, Math.min(1, strength));
  }

  private closeOrStartEpisode(
    situation: SituationState,
    place: PlaceCluster | null,
    confidence: number,
    nowMs: number,
  ): void {
    const prev = this.episodes[this.episodes.length - 1];
    if (prev && prev.situation === situation && prev.placeId === (place?.id ?? null)) {
      prev.endMs = nowMs;
      return;
    }
    if (prev) prev.endMs = nowMs;
    this.episodes.push({
      id: `ep_${nowMs.toString(36)}_${this.episodes.length}`,
      situation,
      placeId: place?.id ?? null,
      placeLabel: place?.label ?? null,
      startMs: nowMs,
      endMs: nowMs,
      confidence: Number(confidence.toFixed(2)),
    });
    if (this.episodes.length > 100) this.episodes.shift();
  }

  private maybeRunDailyDecay(nowMs: number): void {
    const d = new Date(nowMs);
    if (d.getHours() < 4) return;
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (key === this.lastDailyDecayDayKey) return;
    this.lastDailyDecayDayKey = key;
    if (this.worldState.isTravelMode) return; // EC-41 freeze decay while traveling!
    for (const fam of ALL_CARD_FAMILIES) {
      this.bandits[fam].dailyPassiveDecay(0.97);
    }
  }

  private syncMicHandoffIntoWorldState(): void {
    const st = this.micHandoff.getStatus();
    this.worldState.continuity.micHandoffState = st.state;
    this.worldState.continuity.micHandoffSessionId = st.sessionId;
    this.worldState.continuity.micHandoffTargetHostId = st.targetHostId;
  }

  private createInitialWorldState(nowMs: number): WorldState {
    return {
      timestampMs: nowMs,
      dominantSituation: 'TRANSITIONING',
      situationBelief: this.hsmm.getBelief(),
      situationConfidence: 0.4,
      situationDwellMs: 0,
      isTravelMode: false,
      place: {
        currentPlaceId: null,
        currentPlaceCategory: 'UNKNOWN',
        currentPlaceLabel: null,
        placeDwellMs: 0,
        visitCount: 0,
        walkedDistanceFromAnchorM: 0,
        predictedNextPlaces: [],
      },
      hardware: {
        glassesConnected: true,
        ringConnected: true,
        isWearingGlasses: true,
        isInCase: false,
        glassesBatteryPct: 92,
        ringBatteryPct: 88,
        nativeG2AppActive: false,
        headState: 'STILL',
      },
      etiquetteAndSafety: {
        isSpeakingOrInConversation: false,
        isOnPhoneCall: false,
        isCrossingStreet: false,
        isDrivingSafetyLock: false,
        isPhoneScreenActive: false,
        isFocusModeActive: false,
        focusModeName: null,
        isCinemaMode: false,
      },
      media: {
        isPlaying: false,
        mediaType: 'unknown',
        outputRoute: 'earbuds',
        earbudsWorn: false,
        trackId: null,
        title: null,
        artist: null,
        albumId: null,
        durationSec: 0,
        elapsedSec: 0,
        recentSkipCount60s: 0,
      },
      calendar: {
        inActiveMeeting: false,
        activeMeetingTitle: null,
        activeMeetingIsExternal: false,
        nextMeetingId: null,
        nextMeetingTitle: null,
        nextMeetingStartsInSec: null,
        nextMeetingIsInPerson: false,
        nextMeetingEtaDeltaSec: null,
        nextMeetingBrief: null,
      },
      continuity: {
        primarySurface: 'GLASSES_MOBILE',
        activeHostId: null,
        activeHostName: null,
        atDeskActive: false,
        desktopCallActive: false,
        desktopAppCategory: null,
        activeMediaOwner: { deviceId: null, kind: 'none', confidence: 0, controlEndpoint: null },
        micHandoffState: 'IDLE',
        micHandoffSessionId: null,
        micHandoffTargetHostId: null,
      },
      weather: {
        tempC: null,
        condition: null,
        precipNext15mMmPerHr: 0,
        precipDeltaMmPerHr: 0,
        rainStartsInMin: null,
      },
      motion: {
        cadenceStepsPerSec: 0,
        outdoorWalkActive: false,
        speedMps: 0,
      },
      routineAnomalyScore: 0.2,
      breakpointScore: 0,
      interruptibilityScore: 0.75,
      hardVetoReason: null,
    };
  }
}
