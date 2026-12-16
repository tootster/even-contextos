// @contextos/core — Canonical Wire, Signal, WorldState, Bandit, Card & Continuity Types
// Shared identically by Even Hub Plugin, Relay Server, Desktop Agent, Studio Simulator, and iOS 26 Companion.

export type SignalSource =
  | 'glasses.status'
  | 'glasses.foreground'
  | 'glasses.imu'
  | 'glasses.audio_role'
  | 'ring.input'
  | 'ring.biometrics'
  | 'loc.gps'
  | 'loc.visit'
  | 'loc.heading'
  | 'motion.activity'
  | 'motion.pedometer'
  | 'motion.altimeter'
  | 'audio.route'
  | 'media.now_playing'
  | 'calendar.events'
  | 'os.focus'
  | 'os.phone_screen'
  | 'net.ambient_sig'
  | 'env.weather'
  | 'host.presence'
  | 'host.media';

export interface SignalSpec {
  baseReliability: number; // rho_s in (0, 1]
  decayTauMs: number;      // exponential half-life tau_s
  ttlMs: number;           // hard expiry
}

export interface SignalEnvelope<T = Record<string, unknown>> {
  readonly id: string;
  readonly source: SignalSource;
  readonly observedAtMs: number;
  readonly receivedAtMs: number;
  readonly rawConfidence: number; // [0, 1]
  readonly deviceId?: string;
  readonly payload: T;
}

// ---------- Typed Signal Payloads ----------

export interface GlassesStatusPayload {
  connectType: 'none' | 'connecting' | 'connected' | 'disconnected' | 'connectionFailed';
  isWearing: boolean;
  isInCase: boolean;
  isCharging: boolean;
  batteryLevel: number; // 0..100
  ringConnected?: boolean;
  ringBatteryLevel?: number | null;
}

export interface GlassesForegroundPayload {
  nativeG2AppActive: boolean;
  reason?: 'foreground_enter' | 'foreground_exit' | 'system_exit' | 'abnormal_exit';
}

export interface GlassesImuPayload {
  x: number; // pitch deg/s or accel proxy
  y: number; // yaw deg/s
  z: number; // roll/vertical gait
  yawReversals3s?: number;
  angularVelocityDegPerSec?: number;
  pitchVarianceDeg?: number;
}

export interface GlassesAudioRolePayload {
  speakerRole: 'self' | 'other' | 'unknown';
  direction: number | null;
  energyRms?: number;
}

export interface RingBiometricsPayload {
  heartRateBpm?: number;
  hrMaxBpm?: number;
  hrvMs?: number;
  sleepStage?: 'awake' | 'rem' | 'core' | 'deep' | 'unknown';
  stepsToday?: number;
  readinessScore?: number;
}

export interface GpsPayload {
  lat: number;
  lon: number;
  horizontalAccuracyM: number;
  speedMps?: number;
  courseDeg?: number;
  nearIntersectionM?: number;
  isCinemaPoi?: boolean;
  isSocialVenuePoi?: boolean;
  isTransitCorridor?: boolean;
}

export interface VisitPayload {
  lat: number;
  lon: number;
  horizontalAccuracyM: number;
  arrivalMs: number;
  departureMs?: number;
  radioHashes?: string[];
  hadWorkout?: boolean;
  exitedToTransit?: boolean;
}

export interface HeadingPayload {
  headingDeg: number; // 0..360 true north
  displacementM: number;
}

export interface MotionActivityPayload {
  stationary: boolean;
  walking: boolean;
  running: boolean;
  cycling: boolean;
  automotive: boolean;
  unknown?: boolean;
}

export interface PedometerPayload {
  cadenceStepsPerSec: number;
  stepsDelta?: number;
  distanceM?: number;
  floorsAscended?: number;
  floorsDescended?: number;
}

export interface AltimeterPayload {
  relativeAltitudeM: number;
  deltaMeters8s: number;
}

export interface AudioRoutePayload {
  outputPort: 'earbuds' | 'car' | 'speaker' | 'airplay' | 'remote';
  portName?: string;
  isOtherAudioPlaying?: boolean;
}

export interface MediaNowPlayingPayload {
  sourceDeviceId: string;
  sourceKind: 'iphone' | 'mac' | 'pc' | 'external_speaker';
  isPlaying: boolean;
  playbackRate: number;
  mediaType: 'music' | 'podcast' | 'video' | 'unknown';
  trackId: string | null;
  albumId?: string | null;
  title: string | null;
  artist: string | null;
  durationSec: number;
  elapsedSec: number;
  provider?: 'apple_music' | 'spotify' | 'mac_universal' | 'shazam' | 'other';
  sourceLabel?: string | null;
  artworkUrl?: string | null;
  isUnattendedRemoteSpeaker?: boolean;
  earbudsConnectedHere?: boolean;
  lastUserControlAtMs?: number;
  shazamScore?: number;
  shazamSustainedSec?: number;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  isAllDay: boolean;
  status: 'confirmed' | 'tentative' | 'canceled';
  selfResponse: 'accepted' | 'declined' | 'tentative' | 'pending';
  availability: 'busy' | 'free' | 'tentative';
  attendees: string[];
  isExternal: boolean;
  isOrganizedByUser?: boolean;
  isRecurring?: boolean;
  locationText?: string;
  lat?: number;
  lon?: number;
  conferenceUrl?: string;
  aiBrief?: string; // Pre-cached Tier-1 FoundationModels 1-line summary
}

export interface CalendarEventsPayload {
  events: CalendarEventItem[];
  isHoliday?: boolean;
}

export interface FocusPayload {
  isFocused: boolean;
  focusName: string | null; // e.g., 'Work', 'Sleep', 'Driving', 'Personal'
  isOnPhoneCall: boolean;
  passengerOverrideUntilMs?: number | null;
}

export interface PhoneScreenPayload {
  isScreenActive: boolean;
  foregroundApp?: string;
}

export interface AmbientSigPayload {
  wifiConnected: boolean;
  radioHashes: string[]; // Salted SHA-256 of SSID/BSSID or BT fingerprints
  carPlayConnected?: boolean;
}

export interface WeatherPayload {
  tempC: number;
  condition: string;
  precipMmPerHr: number;
  precipNext15mMmPerHr: number;
  precipDeltaMmPerHr: number;
  rainStartsInMin?: number | null;
}

export interface HostPresencePayload {
  hostId: string;
  hostName: string;
  os: 'macos' | 'windows' | 'linux';
  screenLocked: boolean;
  hidIdleSec: number;
  appCategory: 'ide' | 'terminal' | 'browser' | 'comms_call' | 'media' | 'other';
  frontmostApp?: string;
  micInUse: boolean;
  camInUse: boolean;
  fullScreenMedia: boolean;
  proximityOk: boolean;
  bleRssi?: number;
}

// ---------- Situations, Places, WorldState ----------

export type SituationState =
  | 'SLEEPING'
  | 'MORNING_ROUTINE'
  | 'COMMUTING_WALK'
  | 'COMMUTING_TRANSIT'
  | 'DRIVING'
  | 'DEEP_WORK'
  | 'IN_MEETING'
  | 'IN_CONVERSATION'
  | 'ERRAND_WALK'
  | 'WORKOUT'
  | 'RELAXING_HOME'
  | 'SOCIAL_OUTING'
  | 'TRAVELING_NEW_CITY'
  | 'TRANSITIONING';

export const ALL_SITUATIONS: readonly SituationState[] = [
  'SLEEPING',
  'MORNING_ROUTINE',
  'COMMUTING_WALK',
  'COMMUTING_TRANSIT',
  'DRIVING',
  'DEEP_WORK',
  'IN_MEETING',
  'IN_CONVERSATION',
  'ERRAND_WALK',
  'WORKOUT',
  'RELAXING_HOME',
  'SOCIAL_OUTING',
  'TRAVELING_NEW_CITY',
  'TRANSITIONING',
] as const;

export type PlaceCategory =
  | 'HOME'
  | 'WORK'
  | 'GYM'
  | 'CAFE'
  | 'TRANSIT_HUB'
  | 'FREQUENT_SPOT'
  | 'CUSTOM';

export type DayType = 'WEEKDAY' | 'WEEKEND';

export interface PlaceCluster {
  id: string;
  label: string;
  category: PlaceCategory;
  userPinned: boolean;
  status: 'CANDIDATE' | 'CONFIRMED' | 'ARCHIVED';
  lat: number;
  lon: number;
  precisionWeightSum: number;
  radiusM: number;
  radioSignatures: Record<string, number>;
  visitCount: number;
  decayedVisitWeight: number;
  totalDwellSec: number;
  overnightDwellSec: number;
  workdayDwellSec: number;
  workoutVisits: number;
  postTransitExits: number;
  lastVisitedMs: number;
  exitBearings: Record<string, { sinSum: number; cosSum: number; weight: number }>;
}

export interface PredictedNextPlace {
  placeId: string;
  label: string;
  category: PlaceCategory;
  probability: number;
  etaSeconds: number | null;
  distanceM: number;
  bearingAlignment: number; // cos(theta - mu) in [-1, 1]
}

export type PrimaryAttentionSurface =
  | 'DESKTOP_HOST'
  | 'IPHONE'
  | 'GLASSES_MOBILE'
  | 'TRANSITIONING_HANDOFF';

export type MicHandoffState =
  | 'IDLE'
  | 'REQUESTED'
  | 'ARMING_BLE_MIC'
  | 'STREAMING_TRANSCRIPTION'
  | 'FINALIZING'
  | 'COMMITTED'
  | 'ABORTED';

export interface ActiveMediaOwner {
  deviceId: string | null;
  kind: 'iphone' | 'mac' | 'pc' | 'external_speaker' | 'none';
  confidence: number;
  controlEndpoint: string | null;
}

export interface WorldState {
  timestampMs: number;
  dominantSituation: SituationState;
  situationBelief: Record<SituationState, number>;
  situationConfidence: number;
  situationDwellMs: number;
  isTravelMode: boolean;

  place: {
    currentPlaceId: string | null;
    currentPlaceCategory: PlaceCategory | 'UNKNOWN';
    currentPlaceLabel: string | null;
    placeDwellMs: number;
    visitCount: number;
    walkedDistanceFromAnchorM: number;
    predictedNextPlaces: PredictedNextPlace[];
  };

  hardware: {
    glassesConnected: boolean;
    ringConnected: boolean;
    isWearingGlasses: boolean;
    isInCase: boolean;
    glassesBatteryPct: number;
    ringBatteryPct: number | null;
    nativeG2AppActive: boolean;
    headState: 'STILL' | 'GLANCE_UP' | 'WALKING_GAIT' | 'RAPID_TURN';
  };

  etiquetteAndSafety: {
    isSpeakingOrInConversation: boolean;
    isOnPhoneCall: boolean;
    isCrossingStreet: boolean;
    isDrivingSafetyLock: boolean;
    isPhoneScreenActive: boolean;
    isFocusModeActive: boolean;
    focusModeName: string | null;
    isCinemaMode: boolean;
  };

  media: {
    isPlaying: boolean;
    mediaType: 'music' | 'podcast' | 'video' | 'unknown';
    outputRoute: 'earbuds' | 'car' | 'speaker' | 'external_airplay_or_remote';
    earbudsWorn: boolean;
    trackId: string | null;
    title: string | null;
    artist: string | null;
    albumId: string | null;
    durationSec: number;
    elapsedSec: number;
    recentSkipCount60s: number;
    sourceLabel?: string | null;
    artworkUrl?: string | null;
  };

  calendar: {
    inActiveMeeting: boolean;
    activeMeetingTitle: string | null;
    activeMeetingIsExternal: boolean;
    nextMeetingId: string | null;
    nextMeetingTitle: string | null;
    nextMeetingStartsInSec: number | null;
    nextMeetingIsInPerson: boolean;
    nextMeetingEtaDeltaSec: number | null;
    nextMeetingBrief: string | null;
  };

  continuity: {
    primarySurface: PrimaryAttentionSurface;
    activeHostId: string | null;
    activeHostName: string | null;
    atDeskActive: boolean;
    desktopCallActive: boolean;
    desktopAppCategory: HostPresencePayload['appCategory'] | null;
    activeMediaOwner: ActiveMediaOwner;
    micHandoffState: MicHandoffState;
    micHandoffSessionId: string | null;
    micHandoffTargetHostId: string | null;
  };

  weather: {
    tempC: number | null;
    condition: string | null;
    precipNext15mMmPerHr: number;
    precipDeltaMmPerHr: number;
    rainStartsInMin: number | null;
  };

  motion: {
    cadenceStepsPerSec: number;
    outdoorWalkActive: boolean;
    speedMps: number;
  };

  routineAnomalyScore: number; // [0, 1]
  breakpointScore: number;     // [0, 1]
  interruptibilityScore: number; // [0, 1]
  hardVetoReason: string | null;
}

// ---------- Cards, Actions, Feedback, Rules & Traces ----------

export type PriorityTier =
  | 'P0_SAFETY_URGENT'
  | 'P1_TIMELY_ACTION'
  | 'P2_AMBIENT_GLANCE'
  | 'P3_PASSIVE_DASHBOARD';

export type CardFamily =
  | 'music'
  | 'walk_nav'
  | 'meeting_prep'
  | 'weather_shift'
  | 'place_arrival'
  | 'commute_eta'
  | 'focus_nudge'
  | 'voice_ambient';

export const ALL_CARD_FAMILIES: readonly CardFamily[] = [
  'music',
  'walk_nav',
  'meeting_prep',
  'weather_shift',
  'place_arrival',
  'commute_eta',
  'focus_nudge',
  'voice_ambient',
] as const;

export interface CardAction {
  id: string;
  label: string; // <= 20 chars, LVGL-safe ASCII/symbols
  command:
    | 'media_next'
    | 'media_prev'
    | 'media_play_pause'
    | 'start_walk_nav'
    | 'open_meeting_brief'
    | 'start_mic_handoff'
    | 'stop_mic_handoff'
    | 'snooze_family'
    | 'thumbs_up'
    | 'thumbs_down'
    | 'mute_context'
    | 'dismiss';
  targetHostId?: string | null;
  meta?: Record<string, unknown>;
}

export interface CardCandidate {
  id: string;
  dedupeKey: string;
  family: CardFamily;
  tier: PriorityTier;
  createdAtMs: number;
  expiresAtMs: number;
  eyebrow: string;        // e.g. "NOW PLAYING · WALK"
  headline: string;       // e.g. "Midnight City"
  detail: string;         // e.g. "M83 · 3:59"
  actions: CardAction[];  // index 0 is primary single-tap action!
  triggerConfidence: number; // [0, 1]
  domainSignal: number;      // x[23] salient feature [0, 1]
  inPlaceUpdate?: boolean;   // e.g. skip-burst collapse without consuming extra token
  meta?: Record<string, unknown>;
}

export type CardPresentationState =
  | 'SILENT'
  | 'PRESENTED'
  | 'EXTENDED'
  | 'ACTED'
  | 'FEEDBACK_GIVEN'
  | 'FADING';

export interface ActiveCardView {
  decisionId: string;
  card: CardCandidate;
  state: CardPresentationState;
  presentedAtMs: number;
  dwellDurationMs: number;
  expiresAtMs: number;
  textColor: 0 | 1 | 2 | 3 | 4;
  inputHint: string; // "Ring tap" vs "Temple tap"
  showInlineRating: boolean;
  selectedActionIndex: number;
  ackMessage?: string;
  headExaminedMs: number;
  featureVector: number[];
}

export type FeedbackOutcome =
  | 'ACTION_TAKEN'
  | 'EXPLICIT_THUMBS_UP'
  | 'EXPLICIT_THUMBS_DOWN'
  | 'ACTION_AND_THUMBS_UP'
  | 'PASSIVE_EXAMINED'
  | 'PASSIVE_UNEXAMINED'
  | 'LATE_CLEAR'
  | 'INSTANT_DISMISS'
  | 'PREEMPTED';

export interface FeedbackEvent {
  decisionId: string;
  family: CardFamily;
  outcome: FeedbackOutcome;
  timestampMs: number;
  source: 'glasses_ring' | 'glasses_temple' | 'ios_timeline' | 'studio_ui' | 'system_timer';
  reactionTimeMs?: number;
  isUndo?: boolean;
}

export interface PolicyRule {
  id: string;
  createdAtMs: number;
  effect: 'NEVER' | 'ALWAYS';
  family: CardFamily | 'ALL';
  situation?: SituationState | 'ANY';
  placeCategory?: PlaceCategory | 'ANY';
  dayType?: DayType | 'ANY';
  focusModeName?: string | null;
  label: string;
  enabled: boolean;
}

export interface DecisionTrace {
  decisionId: string;
  timestampMs: number;
  family: CardFamily;
  tier: PriorityTier;
  eyebrow: string;
  headline: string;
  detail: string;
  situation: SituationState;
  placeLabel: string | null;
  interruptibilityScore: number;
  banditScore: number;
  ucbMean: number;
  ucbBonus: number;
  tsProb: number;
  threshold: number;
  decision: 'PRESENTED' | 'QUEUED' | 'SUPPRESSED' | 'DROPPED';
  reasonCode: string;
  outcome?: FeedbackOutcome;
  explicitRating?: 'up' | 'down' | null;
  featureVector: number[];
}

export interface DayEpisode {
  id: string;
  situation: SituationState;
  placeId: string | null;
  placeLabel: string | null;
  startMs: number;
  endMs: number;
  confidence: number;
  userCorrected?: boolean;
}

export interface DayMapSnapshot {
  generatedAtMs: number;
  worldState: WorldState;
  activeCard: ActiveCardView | null;
  episodes: DayEpisode[];
  decisions: DecisionTrace[];
  places: PlaceCluster[];
  rules: PolicyRule[];
  attentionBudget: {
    shortTokens: number;
    shortCap: number;
    longTokens: number;
    longCap: number;
    cardsPresentedLastHour: number;
  };
  banditSummaries: Record<
    CardFamily,
    {
      threshold: number;
      dwellOffsetSec: number;
      interactions: number;
      dismissRateEma: number;
      topPositiveWeights: Array<{ feature: string; weight: number }>;
      topNegativeWeights: Array<{ feature: string; weight: number }>;
    }
  >;
}

// ---------- Cross-Device Continuity & Mic Handoff Messages ----------

export interface IncomingMessageItem {
  id: string;
  sender: string;
  handle: string;
  body: string;
  channel: 'imessage' | 'sms' | 'whatsapp' | 'other';
  receivedAtMs: number;
  quickReplies: string[];
  repliedAtMs?: number | null;
  replyText?: string | null;
  dismissed?: boolean;
}

export type ContinuityMessage =
  | {
      type: 'PRESENCE_HEARTBEAT';
      hostId: string;
      hostName: string;
      os: 'macos' | 'windows' | 'linux';
      observedAtMs: number;
      screenLocked: boolean;
      hidIdleSec: number;
      appCategory: HostPresencePayload['appCategory'];
      frontmostApp?: string;
      micInUse: boolean;
      camInUse: boolean;
      fullScreenMedia: boolean;
      proximityOk?: boolean;
      bleRssi?: number;
    }
  | {
      type: 'MEDIA_STATE';
      hostId: string;
      observedAtMs: number;
      isPlaying: boolean;
      mediaType: 'music' | 'podcast' | 'video' | 'unknown';
      trackId: string | null;
      albumId?: string | null;
      title: string | null;
      artist: string | null;
      durationSec?: number;
      elapsedSec?: number;
      sourceLabel?: string | null;
      artworkUrl?: string | null;
      artworkDataBase64?: string | null;
      artworkMimeType?: string | null;
      earbudsConnectedHere: boolean;
      lastUserControlAtMs: number;
    }
  | {
      type: 'MEDIA_CONTROL_CMD';
      targetHostId: string;
      action: 'play_pause' | 'next' | 'previous';
      requestId: string;
    }
  | {
      type: 'INCOMING_MESSAGE';
      hostId: string;
      id: string;
      sender: string;
      handle: string;
      body: string;
      channel: 'imessage' | 'sms' | 'whatsapp' | 'other';
      receivedAtMs: number;
    }
  | {
      type: 'MESSAGE_REPLY_CMD';
      requestId: string;
      messageId: string;
      targetHostId: string;
      handle: string;
      sender: string;
      channel: 'imessage' | 'sms' | 'whatsapp' | 'other';
      replyText: string;
    }
  | {
      type: 'MESSAGE_REPLY_ACK';
      requestId: string;
      messageId: string;
      ok: boolean;
      backend: string;
      error?: string;
    }
  | {
      type: 'MIC_HANDOFF_REQ';
      sessionId: string;
      targetHostId: string;
      initiator: 'desktop_button' | 'desktop_hotkey' | 'ring_gesture' | 'studio';
      targetSink: 'focused_cursor' | 'clipboard' | 'ai_input';
      autoEndpointSilenceMs: number;
    }
  | {
      type: 'MIC_HANDOFF_ACK';
      sessionId: string;
      mode: 'lan_pcm_stream' | 'phone_asr_deltas';
      sampleRateHz: 16000;
    }
  | {
      type: 'MIC_HANDOFF_NACK';
      sessionId: string;
      reason:
        | 'GLASSES_NOT_WORN'
        | 'GLASSES_IN_CASE'
        | 'NATIVE_G2_APP_BUSY'
        | 'LOW_BATTERY'
        | 'CALL_ACTIVE'
        | 'HOST_OFFLINE'
        | 'ALREADY_ACTIVE';
    }
  | {
      type: 'MIC_PCM_CHUNK';
      sessionId: string;
      seq: number;
      speakerRole: 'self' | 'other' | 'unknown';
      direction: number | null;
      pcmBase64: string;
    }
  | {
      type: 'MIC_TRANSCRIPT_DELTA';
      sessionId: string;
      partialText: string;
      isFinal: boolean;
    }
  | {
      type: 'MIC_HANDOFF_COMMIT' | 'MIC_HANDOFF_CANCEL';
      sessionId: string;
      finalText?: string;
      reason?: string;
    };
