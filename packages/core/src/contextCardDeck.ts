// @contextos/core — 20-Card Custom Context Deck, 11x11 Pixel-Art Sprite Library & Unified Selector Engine
// Single authoritative brain shared by Relay's Even 2.5.0 Dashboard Widget, Even Notifications, and G2 512x144 Action Overlay.

import type {
  IncomingMessageItem,
  SituationState,
  WorldState,
} from './types.js';

// ============================================================================
// Core Card Deck Types
// ============================================================================

export type ContextCardId =
  | 'incoming_text'
  | 'missed_call'
  | 'rain_shift'
  | 'flight_gate'
  | 'smart_timer'
  | 'package_delivery'
  | 'meeting_imminent'
  | 'transit_departure'
  | 't3_agent_needs_you'
  | 'music_now_playing'
  | 'walk_route'
  | 'workout_pace'
  | 'battery_low'
  | 'parking_pin'
  | 'morning_brief'
  | 'home_arrival'
  | 'focus_shield'
  | 'hydration_posture'
  | 'social_venue'
  | 'voice_cursor';

export const ALL_CONTEXT_CARD_IDS: readonly ContextCardId[] = [
  'incoming_text',
  'missed_call',
  'rain_shift',
  'flight_gate',
  'smart_timer',
  'package_delivery',
  'meeting_imminent',
  'transit_departure',
  't3_agent_needs_you',
  'music_now_playing',
  'walk_route',
  'workout_pace',
  'battery_low',
  'parking_pin',
  'morning_brief',
  'home_arrival',
  'focus_shield',
  'hydration_posture',
  'social_venue',
  'voice_cursor',
] as const;

export type ContextCardTier =
  | 'P0_URGENT'
  | 'P1_ACTIVE_ACTION'
  | 'P2_TIMELY_CONTEXT'
  | 'P3_AMBIENT_STATUS';

export const CONTEXT_CARD_TIER_RANK: Record<ContextCardTier, number> = {
  P0_URGENT: 3,
  P1_ACTIVE_ACTION: 2,
  P2_TIMELY_CONTEXT: 1,
  P3_AMBIENT_STATUS: 0,
};

export type ContextCardNotifyUrgency = 'critical' | 'high' | 'normal' | 'low' | 'none';

export type ContextCardAccentStyle = 'urgent' | 'action' | 'ambient' | 'calm' | 'media';

export type ContextCardCommand =
  | 'voice_reply'
  | 'quick_reply'
  | 'text_back'
  | 'ack_alert'
  | 'snooze_card'
  | 'open_gate_info'
  | 'refresh_card'
  | 'timer_add_2m'
  | 'timer_stop'
  | 'ack_delivery'
  | 'send_running_late'
  | 'open_meeting_brief'
  | 'transit_next_departure'
  | 't3_approve_ok'
  | 't3_defer_10m'
  | 'media_next'
  | 'media_play_pause'
  | 'start_walk_nav'
  | 'share_eta'
  | 'workout_lap'
  | 'enable_eco_mode'
  | 'guide_to_parking'
  | 'clear_parking_pin'
  | 'open_agenda'
  | 'activate_home_scene'
  | 'peek_held_alerts'
  | 'extend_focus'
  | 'mark_break_done'
  | 'snooze_30m'
  | 'unmute_social'
  | 'start_voice_cursor'
  | 'dictate_clipboard'
  | 'dismiss';

// ============================================================================
// Runtime Signals Beyond Base WorldState
// ============================================================================

export interface MissedCallSignal {
  id: string;
  caller: string;
  handle?: string;
  missedAtMs: number;
  callCount?: number;
  isFavorite?: boolean;
  dismissed?: boolean;
}

export interface T3AgentNeedSignal {
  title: string;
  wants: string;
}

export interface T3AgentSummarySignal {
  ask: number;
  run: number;
  fresh?: number;
  failed: number;
  line: string;
  needs?: T3AgentNeedSignal[];
  asOf?: string;
}

export interface TransitDepartureSignal {
  id?: string;
  line: string;
  destination: string;
  stopName?: string;
  departsInMin: number;
  nextAfterMin?: number | null;
  mode?: 'train' | 'bus' | 'tram' | 'subway' | 'ferry';
  delayedMin?: number;
  dismissed?: boolean;
}

export interface PackageDeliverySignal {
  id: string;
  carrierOrVendor: string;
  itemLabel?: string;
  status: 'approaching' | 'arriving_now' | 'at_door' | 'delivered';
  etaMin?: number | null;
  dropLocation?: string;
  updatedAtMs?: number;
  acknowledged?: boolean;
  dismissed?: boolean;
}

export interface FlightGateSignal {
  flightNumber: string;
  destination: string;
  terminal?: string;
  gate: string;
  boardingInMin: number;
  status?: 'on_time' | 'boarding' | 'delayed' | 'gate_changed' | 'final_call';
  seat?: string;
  previousGate?: string;
}

export interface SmartTimerSignal {
  id: string;
  label: string;
  category?: 'cooking' | 'pomodoro' | 'laundry' | 'workout' | 'general';
  totalSec: number;
  remainingSec: number;
  isPaused?: boolean;
}

export interface ParkingPinSignal {
  id?: string;
  level?: string;
  spot: string;
  distanceM?: number;
  walkEtaMin?: number;
  savedAtMs?: number;
  note?: string;
}

export interface HomeArrivalSignal {
  arrivedAtMs: number;
  recommendedScene?: string;
  thermostatC?: number | null;
  lightsLabel?: string;
  unreadHomeNote?: string;
  dismissed?: boolean;
}

export interface WorkoutMetricsSignal {
  activityType?: 'run' | 'cycle' | 'gym' | 'walk' | 'hiit';
  heartRateBpm?: number;
  hrZone?: 1 | 2 | 3 | 4 | 5;
  paceLabel?: string;
  elapsedMin?: number;
  distanceKm?: number;
  cadenceSpm?: number;
  lapNumber?: number;
}

export interface MorningBriefSignal {
  meetingCount: number;
  firstEventTitle?: string | null;
  firstEventTimeLabel?: string | null;
  commuteMin?: number | null;
  highlightNote?: string | null;
  dismissed?: boolean;
}

export interface ContextCardRuntimeSignals {
  activeMessage?: IncomingMessageItem | null;
  missedCall?: MissedCallSignal | null;
  t3Summary?: T3AgentSummarySignal | null;
  transit?: TransitDepartureSignal | null;
  delivery?: PackageDeliverySignal | null;
  flight?: FlightGateSignal | null;
  timer?: SmartTimerSignal | null;
  parkingPin?: ParkingPinSignal | null;
  homeArrival?: HomeArrivalSignal | null;
  workout?: WorkoutMetricsSignal | null;
  deskStretchMinutes?: number | null;
  heldAlertCount?: number | null;
  morningBriefPending?: boolean | MorningBriefSignal | null;
  socialVenueName?: string | null;
  isSocialVenue?: boolean;
  hasAlbumArtwork?: boolean;
}

// ============================================================================
// Evaluated Card, Widget, Overlay, Behavior & Selection Output Types
// ============================================================================

export interface ContextCardWidgetPayload {
  eyebrow: string;   // <= 32 UTF-8 bytes
  summary: string;   // <= 32 UTF-8 bytes
  headline: string;  // <= 128 UTF-8 bytes
  detail: string;    // <= 256 UTF-8 bytes
  secondary: string; // <= 128 UTF-8 bytes
  footer: string;    // <= 64 UTF-8 bytes
}

export interface ContextCardOverlayPayload {
  eyebrow: string;
  headline: string;
  detail: string;
  bodyLines: string[];
  tapLabel: string;
  holdLabel: string;
  progressRatio?: number;
  accentStyle: ContextCardAccentStyle;
}

export interface ContextCardBehaviorPayload {
  tapCommand: ContextCardCommand;
  holdCommand: ContextCardCommand;
  quickActionCommand?: ContextCardCommand;
  notifyUrgency: ContextCardNotifyUrgency;
  notifyCooldownMs: number;
  notifyTitle: string;
  notifyDescription: string;
  meta?: Record<string, unknown>;
}

export interface EvaluatedContextCard {
  id: ContextCardId;
  title: string;
  tier: ContextCardTier;
  score: number;
  rawScore: number;
  tierRank: number;
  reason: string;
  sprite: readonly string[];
  usesAlbumArt: boolean;
  widget: ContextCardWidgetPayload;
  overlay: ContextCardOverlayPayload;
  behavior: ContextCardBehaviorPayload;
}

export interface ContextCardNotifyCandidate {
  cardId: ContextCardId;
  dedupeId: string;
  urgency: Exclude<ContextCardNotifyUrgency, 'none'>;
  title: string;
  description: string;
  interruptibility: number;
  reason: string;
  emittedAtMs: number;
}

export interface ContextCardInterruptibilityDecision {
  score: number;
  allowNotify: boolean;
  deferSec: number;
  reason: string;
}

export interface ContextCardSelectionParams {
  worldState: WorldState;
  signals?: ContextCardRuntimeSignals;
  nowMs?: number;
  suppressedIds?: Set<ContextCardId>;
  userWeights?: Partial<Record<ContextCardId, number>>;
}

export interface ContextCardSelectionResult {
  winner: EvaluatedContextCard;
  rankedDeck: EvaluatedContextCard[];
  notifyCandidate: ContextCardNotifyCandidate | null;
  interruptibility: ContextCardInterruptibilityDecision;
  hysteresisHeld: boolean;
  suppressedCards: Array<{ id: ContextCardId; reason: string }>;
  evaluatedAtMs: number;
}

export interface ContextCardEvalInput {
  worldState: WorldState;
  signals: ContextCardRuntimeSignals;
  nowMs: number;
}

export interface ContextCardEvalMatch {
  rawScore: number;
  reason: string;
  usesAlbumArt?: boolean;
  widget: ContextCardWidgetPayload;
  overlay: Omit<ContextCardOverlayPayload, 'tapLabel' | 'holdLabel'> & {
    tapLabel?: string;
    holdLabel?: string;
  };
  behavior?: Partial<ContextCardBehaviorPayload> & {
    notifyTitle?: string;
    notifyDescription?: string;
  };
}

export interface ContextCardDefaultBehavior {
  tapLabel: string;
  holdLabel: string;
  tapCommand: ContextCardCommand;
  holdCommand: ContextCardCommand;
  quickActionCommand?: ContextCardCommand;
  notifyUrgency: ContextCardNotifyUrgency;
  notifyCooldownMs: number;
}

export interface ContextCardDefinition {
  id: ContextCardId;
  title: string;
  description: string;
  tier: ContextCardTier;
  sprite: readonly string[];
  defaultBehavior: ContextCardDefaultBehavior;
  suppressedSituations: readonly SituationState[];
  evaluate: (input: ContextCardEvalInput) => ContextCardEvalMatch | null;
  createSampleScenario: (nowMs: number) => {
    worldState: WorldState;
    signals: ContextCardRuntimeSignals;
  };
}

// ============================================================================
// 20 Bespoke 11x11 Pixel-Art Bitmap Sprites ('#' = #FFFFFF, '+' = #AAAAAA, '.' = off)
// ============================================================================

export const CONTEXT_CARD_SPRITES: Record<ContextCardId, readonly string[]> = {
  // 1. Speech bubble with dual message lines and bottom-left chat tail
  incoming_text: [
    '...........',
    '.#########.',
    '#.........#',
    '#.+++++++.#',
    '#.........#',
    '#.+++++...#',
    '#.........#',
    '.##..#####.',
    '..#.#......',
    '..##.......',
    '...........',
  ],

  // 2. Curved phone handset with missed-call V-bounce arrow above
  missed_call: [
    '...........',
    '..+....++..',
    '...+...++..',
    '....+.+....',
    '.....+.....',
    '...........',
    '..#######..',
    '.###...###.',
    '###.....###',
    '.##.....##.',
    '...........',
  ],

  // 3. Crisp storm cloud with diagonal falling raindrops
  rain_shift: [
    '....###....',
    '...#...#...',
    '..#.....##.',
    '.#........#',
    '#.........#',
    '.#########.',
    '...........',
    '...+..+..+.',
    '..#..#..#..',
    '.+..+..+...',
    '...........',
  ],

  // 4. Nose-up aircraft silhouette with swept wings and contrail
  flight_gate: [
    '.....#.....',
    '....###....',
    '....###....',
    '...#####...',
    '.#########.',
    '###########',
    '++..###..++',
    '....###....',
    '...#####...',
    '..##.#.##..',
    '.....+.....',
  ],

  // 5. Stopwatch bezel with top crown, side pusher, and countdown hands
  smart_timer: [
    '...#####...',
    '.....#.....',
    '..#######+.',
    '.#...#...#.',
    '#....#....#',
    '#....###..#',
    '#.....+...#',
    '#.........#',
    '.#.......#.',
    '..#######..',
    '...........',
  ],

  // 6. Isometric 3D shipping parcel with top tape strip and side label
  package_delivery: [
    '....###....',
    '..##...##..',
    '##..+++..##',
    '#.#.....#.#',
    '#..##.##..#',
    '#....#....#',
    '#....#.++.#',
    '#....#.++.#',
    '##...#...##',
    '..##.#.##..',
    '....###....',
  ],

  // 7. Calendar page with binder rings, solid header, and highlighted meeting block
  meeting_imminent: [
    '..#.....#..',
    '.#########.',
    '###########',
    '#.........#',
    '#..+.+.+..#',
    '#.........#',
    '#..+.###..#',
    '#....###..#',
    '#..+.+....#',
    '#.........#',
    '.#########.',
  ],

  // 8. Front-on train/tram with windshield, twin headlights, and diverging rails
  transit_departure: [
    '...#####...',
    '.#########.',
    '#.........#',
    '#.+++++++.#',
    '#.+++++++.#',
    '#.........#',
    '#.##...##.#',
    '#.........#',
    '.#########.',
    '..+.....+..',
    '.+..+++..+.',
  ],

  // 9. T3 Code terminal window with prompt chevron '>' and bright '_' cursor
  t3_agent_needs_you: [
    '.#########.',
    '#+++++++++#',
    '#.........#',
    '#.#.......#',
    '#..#......#',
    '#...#.....#',
    '#..#..###.#',
    '#.#.......#',
    '#.........#',
    '.#########.',
    '...........',
  ],

  // 10. 4-bar 2px-wide audio equalizer with mid-tone peak caps
  music_now_playing: [
    '...++......',
    '...##....++',
    '...##....##',
    '...##....##',
    '++.##....##',
    '##.##.++.##',
    '##.##.##.##',
    '##.##.##.##',
    '##.##.##.##',
    '##.##.##.##',
    '...........',
  ],

  // 11. Forward-pointing GPS navigation chevron with center compass spine
  walk_route: [
    '.....#.....',
    '....###....',
    '...##+##...',
    '..##.+.##..',
    '.##..+..##.',
    '##...+...##',
    '##..###..##',
    '##.##.##.##',
    '####...####',
    '##.......##',
    '...........',
  ],

  // 12. Heart silhouette with interior ECG pulse trace
  workout_pace: [
    '...........',
    '.###...###.',
    '#...#.#...#',
    '#....#....#',
    '#...+.....#',
    '#++.+.+.++#',
    '.#....+..#.',
    '..#.....#..',
    '...#...#...',
    '....#.#....',
    '.....#.....',
  ],

  // 13. Horizontal battery casing with positive terminal, low bar, and '!' alert
  battery_low: [
    '...........',
    '...........',
    '#########..',
    '#.+..#..#..',
    '#.+..#..###',
    '#.+..#..###',
    '#.+.....###',
    '#.+..#..#..',
    '#########..',
    '...........',
    '...........',
  ],

  // 14. Map pin badge housing a bright bold 'P' with bottom anchor point
  parking_pin: [
    '.+++++++++.',
    '+.........+',
    '+..####...+',
    '+..#...#..+',
    '+..####...+',
    '+..#......+',
    '+..#......+',
    '.+++...+++.',
    '...+...+...',
    '....+.+....',
    '.....#.....',
  ],

  // 15. Rising sun with radiating rays above crisp horizon line
  morning_brief: [
    '.....+.....',
    '.+...+...+.',
    '..+.....+..',
    '...........',
    '....###....',
    '...#####...',
    '+.##+++##.+',
    '..#######..',
    '###########',
    '..+++++++..',
    '....+++....',
  ],

  // 16. Pitched-roof home with chimney and warm lit doorway
  home_arrival: [
    '.....#.....',
    '....###....',
    '...##.##.#.',
    '..##...###.',
    '.##.....##.',
    '##.......##',
    '.#..###..#.',
    '.#..#+#..#.',
    '.#..#+#..#.',
    '.#..#+#..#.',
    '.#########.',
  ],

  // 17. Protective heraldic shield with interior confirmation checkmark
  focus_shield: [
    '..#######..',
    '.##+++++##.',
    '.#.......#.',
    '.#.....#.#.',
    '.#....#..#.',
    '.#.#.#...#.',
    '.#..#....#.',
    '..#.....#..',
    '...#...#...',
    '....#.#....',
    '.....#.....',
  ],

  // 18. Water droplet with inner specular highlight
  hydration_posture: [
    '.....#.....',
    '.....#.....',
    '....#.#....',
    '...#...#...',
    '..#..+..#..',
    '.#..+....#.',
    '.#..+....#.',
    '.#...+...#.',
    '..#.....#..',
    '...#####...',
    '...........',
  ],

  // 19. Dimmed bell crossed by a crisp diagonal silence slash
  social_venue: [
    '.#...+.....',
    '..#.+++....',
    '...#...+...',
    '..+.#...+..',
    '..+..#..+..',
    '..+...#.+..',
    '..+....#+..',
    '.+++++++#+.',
    '....+++..#.',
    '.....+....#',
    '...........',
  ],

  // 20. Symmetric 4-mic acoustic voice waveform
  voice_cursor: [
    '.....#.....',
    '.....#.....',
    '..+..#..+..',
    '..+..#..+..',
    '#.#..#..#.#',
    '#.#..#..#.#',
    '#.#..#..#.#',
    '..+..#..+..',
    '..+..#..+..',
    '.....#.....',
    '.....#.....',
  ],
};

// ============================================================================
// LVGL-Safe ASCII Hygiene & UTF-8 Byte Budgeting Utilities
// ============================================================================

const TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

const SANITIZE_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u201C\u201D\u00AB\u00BB]/g, '"'],
  [/[\u2018\u2019]/g, "'"],
  [/[\u2013\u2014]/g, '-'],
  [/[\u2022\u00B7]/g, '-'],
  [/\u2026/g, '...'],
  [/[\u2192\u279C\u27A1\u21D2]/g, '->'],
  [/[\u2190\u2B05\u21D0]/g, '<-'],
  [/\u00B0/g, ''],
  [/\u00D7/g, 'x'],
  [/\u00A0/g, ' '],
];

export function utf8ByteLength(value: string): number {
  if (TEXT_ENCODER) return TEXT_ENCODER.encode(value).length;
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Strips emojis, control characters, and unsupported Unicode glyphs to produce
 * strictly LVGL-safe printable ASCII text for Even G2 waveguides & Hub 2.5.0 widgets.
 */
export function sanitizeContextCardText(raw: string): string {
  let out = raw;
  for (const [pattern, replacement] of SANITIZE_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }

  let clean = '';
  for (const ch of out) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      clean += ch;
    } else if (ch === '\n' || ch === '\r' || ch === '\t') {
      clean += ' ';
    }
  }
  return clean.replace(/\s+/g, ' ').trim();
}

export function truncateContextCardUtf8(
  raw: string,
  maxBytes: number,
  suffix = '...',
): string {
  const clean = sanitizeContextCardText(raw);
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(clean) <= maxBytes) return clean;

  const suffixBytes = utf8ByteLength(suffix);
  const useSuffix = suffixBytes < maxBytes;
  const budget = useSuffix ? maxBytes - suffixBytes : maxBytes;

  let out = '';
  let used = 0;
  for (const ch of clean) {
    const b = utf8ByteLength(ch);
    if (used + b > budget) break;
    out += ch;
    used += b;
  }
  const trimmed = out.trimEnd();
  if (!useSuffix) return trimmed;
  return `${trimmed}${suffix}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(10, Math.round(meters))} m`;
}

function formatMinutesAgo(deltaMs: number): string {
  const mins = Math.max(0, Math.round(deltaMs / 60_000));
  if (mins <= 0) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m ago` : `${hrs}h ago`;
}

function formatWidgetPayload(raw: ContextCardWidgetPayload): ContextCardWidgetPayload {
  return {
    eyebrow: truncateContextCardUtf8(raw.eyebrow || 'CONTEXTOS', 32),
    summary: truncateContextCardUtf8(raw.summary || 'Ready', 32),
    headline: truncateContextCardUtf8(raw.headline || 'ContextOS', 128),
    detail: truncateContextCardUtf8(raw.detail || 'All clear', 256),
    secondary: truncateContextCardUtf8(raw.secondary || 'Even G2 Ready', 128),
    footer: truncateContextCardUtf8(raw.footer || 'TAP: OK | HOLD: DISMISS', 64),
  };
}

function formatOverlayPayload(
  raw: Omit<ContextCardOverlayPayload, 'tapLabel' | 'holdLabel'> & {
    tapLabel: string;
    holdLabel: string;
  },
): ContextCardOverlayPayload {
  return {
    eyebrow: truncateContextCardUtf8(raw.eyebrow || 'CONTEXTOS', 32),
    headline: truncateContextCardUtf8(raw.headline || 'Ready', 48),
    detail: truncateContextCardUtf8(raw.detail || 'All clear', 64),
    bodyLines: raw.bodyLines
      .map((line) => truncateContextCardUtf8(line, 56))
      .filter((line) => line.length > 0)
      .slice(0, 3),
    tapLabel: truncateContextCardUtf8(raw.tapLabel, 20),
    holdLabel: truncateContextCardUtf8(raw.holdLabel, 20),
    ...(raw.progressRatio !== undefined
      ? { progressRatio: clamp(raw.progressRatio, 0, 1) }
      : {}),
    accentStyle: raw.accentStyle,
  };
}

// ============================================================================
// Sample WorldState Builder (for Gallery Previews, Evals & Tests)
// ============================================================================

export interface SampleWorldStateOverrides {
  dominantSituation?: SituationState;
  situationDwellMs?: number;
  isTravelMode?: boolean;
  place?: Partial<WorldState['place']>;
  hardware?: Partial<WorldState['hardware']>;
  etiquetteAndSafety?: Partial<WorldState['etiquetteAndSafety']>;
  media?: Partial<WorldState['media']>;
  calendar?: Partial<WorldState['calendar']>;
  continuity?: Partial<WorldState['continuity']>;
  weather?: Partial<WorldState['weather']>;
  motion?: Partial<WorldState['motion']>;
  interruptibilityScore?: number;
  breakpointScore?: number;
}

export function createSampleWorldState(
  nowMs = Date.UTC(2026, 11, 16, 15, 0, 0),
  overrides: SampleWorldStateOverrides = {},
): WorldState {
  const dom = overrides.dominantSituation ?? 'TRANSITIONING';
  const belief: Record<SituationState, number> = {
    SLEEPING: 0.01,
    MORNING_ROUTINE: 0.01,
    COMMUTING_WALK: 0.01,
    COMMUTING_TRANSIT: 0.01,
    DRIVING: 0.01,
    DEEP_WORK: 0.01,
    IN_MEETING: 0.01,
    IN_CONVERSATION: 0.01,
    ERRAND_WALK: 0.01,
    WORKOUT: 0.01,
    RELAXING_HOME: 0.01,
    SOCIAL_OUTING: 0.01,
    TRAVELING_NEW_CITY: 0.01,
    TRANSITIONING: 0.01,
  };
  belief[dom] = 0.87;

  return {
    timestampMs: nowMs,
    dominantSituation: dom,
    situationBelief: belief,
    situationConfidence: 0.87,
    situationDwellMs: overrides.situationDwellMs ?? 12 * 60_000,
    isTravelMode: overrides.isTravelMode ?? false,
    place: {
      currentPlaceId: 'place_home',
      currentPlaceCategory: 'UNKNOWN',
      currentPlaceLabel: null,
      placeDwellMs: 25 * 60_000,
      visitCount: 12,
      walkedDistanceFromAnchorM: 0,
      predictedNextPlaces: [],
      ...overrides.place,
    },
    hardware: {
      glassesConnected: true,
      ringConnected: true,
      isWearingGlasses: true,
      isInCase: false,
      glassesBatteryPct: 82,
      ringBatteryPct: 78,
      nativeG2AppActive: false,
      headState: 'STILL',
      ...overrides.hardware,
    },
    etiquetteAndSafety: {
      isSpeakingOrInConversation: dom === 'IN_CONVERSATION',
      isOnPhoneCall: false,
      isCrossingStreet: false,
      isDrivingSafetyLock: dom === 'DRIVING',
      isPhoneScreenActive: false,
      isFocusModeActive: false,
      focusModeName: null,
      isCinemaMode: false,
      ...overrides.etiquetteAndSafety,
    },
    media: {
      isPlaying: false,
      mediaType: 'music',
      outputRoute: 'earbuds',
      earbudsWorn: false,
      trackId: null,
      title: null,
      artist: null,
      albumId: null,
      durationSec: 0,
      elapsedSec: 0,
      recentSkipCount60s: 0,
      sourceLabel: null,
      artworkUrl: null,
      ...overrides.media,
    },
    calendar: {
      inActiveMeeting: dom === 'IN_MEETING',
      activeMeetingTitle: null,
      activeMeetingIsExternal: false,
      nextMeetingId: null,
      nextMeetingTitle: null,
      nextMeetingStartsInSec: null,
      nextMeetingIsInPerson: false,
      nextMeetingEtaDeltaSec: null,
      nextMeetingBrief: null,
      ...overrides.calendar,
    },
    continuity: {
      primarySurface: 'GLASSES_MOBILE',
      activeHostId: 'mac_studio',
      activeHostName: 'MacBook Pro',
      atDeskActive: dom === 'DEEP_WORK',
      desktopCallActive: false,
      desktopAppCategory: dom === 'DEEP_WORK' ? 'ide' : null,
      activeMediaOwner: {
        deviceId: null,
        kind: 'none',
        confidence: 0,
        controlEndpoint: null,
      },
      micHandoffState: 'IDLE',
      micHandoffSessionId: null,
      micHandoffTargetHostId: null,
      ...overrides.continuity,
    },
    weather: {
      tempC: 19,
      condition: 'Clear',
      precipNext15mMmPerHr: 0,
      precipDeltaMmPerHr: 0,
      rainStartsInMin: null,
      ...overrides.weather,
    },
    motion: {
      cadenceStepsPerSec: dom === 'COMMUTING_WALK' || dom === 'ERRAND_WALK' ? 1.85 : 0,
      outdoorWalkActive: dom === 'COMMUTING_WALK' || dom === 'ERRAND_WALK',
      speedMps: dom === 'COMMUTING_WALK' || dom === 'ERRAND_WALK' ? 1.4 : 0,
      ...overrides.motion,
    },
    routineAnomalyScore: 0.1,
    breakpointScore: overrides.breakpointScore ?? 0.65,
    interruptibilityScore: overrides.interruptibilityScore ?? 0.82,
    hardVetoReason: null,
  };
}

// ============================================================================
// Interruptibility I(t) Notification Gating Policy
// ============================================================================

export function evaluateCardNotificationGate(
  ws: WorldState,
  urgency: ContextCardNotifyUrgency,
): ContextCardInterruptibilityDecision {
  const sit = ws.dominantSituation;
  const isSleeping = sit === 'SLEEPING' || ws.etiquetteAndSafety.focusModeName === 'Sleep';
  const isDriving =
    sit === 'DRIVING' ||
    ws.etiquetteAndSafety.isDrivingSafetyLock ||
    ws.etiquetteAndSafety.focusModeName === 'Driving';
  const isCrossingStreet = ws.etiquetteAndSafety.isCrossingStreet;
  const isCall = ws.etiquetteAndSafety.isOnPhoneCall || ws.continuity.desktopCallActive;
  const isConv = sit === 'IN_CONVERSATION' || ws.etiquetteAndSafety.isSpeakingOrInConversation;
  const isMeeting = sit === 'IN_MEETING' || ws.calendar.inActiveMeeting;
  const isCinema = ws.etiquetteAndSafety.isCinemaMode;
  const isDeepWork = sit === 'DEEP_WORK';
  const isFocus = ws.etiquetteAndSafety.isFocusModeActive;
  const isSocial = sit === 'SOCIAL_OUTING';
  const isWorkout = sit === 'WORKOUT';

  let score = 0.85;
  if (!ws.hardware.glassesConnected || ws.hardware.isInCase || !ws.hardware.isWearingGlasses) {
    score = 0.0;
  } else if (isCrossingStreet) {
    score = 0.02;
  } else if (isSleeping) {
    score = 0.05;
  } else if (isDriving) {
    score = 0.1;
  } else if (isCinema) {
    score = 0.12;
  } else if (isCall) {
    score = 0.2;
  } else if (isConv) {
    score = 0.25;
  } else if (isMeeting) {
    score = 0.3;
  } else if (isSocial) {
    score = 0.4;
  } else if (isFocus) {
    score = 0.45;
  } else if (isWorkout) {
    score = 0.5;
  } else if (isDeepWork) {
    score = 0.55;
  }

  if (urgency === 'none') {
    return { score, allowNotify: false, deferSec: 0, reason: 'Passive card (notifyUrgency=none)' };
  }

  if (!ws.hardware.glassesConnected || ws.hardware.isInCase || !ws.hardware.isWearingGlasses) {
    return {
      score: 0,
      allowNotify: false,
      deferSec: 120,
      reason: 'Glasses disconnected or not worn',
    };
  }

  if (urgency === 'critical') {
    return {
      score,
      allowNotify: true,
      deferSec: 0,
      reason: 'Critical alert bypasses suppression',
    };
  }

  if (isCrossingStreet) {
    return {
      score,
      allowNotify: false,
      deferSec: 30,
      reason: 'Deferring notification while crossing street',
    };
  }

  if (isSleeping) {
    return {
      score,
      allowNotify: false,
      deferSec: 900,
      reason: 'Suppressed during SLEEPING',
    };
  }

  if (isDriving) {
    return {
      score,
      allowNotify: false,
      deferSec: 300,
      reason: 'Suppressed by DRIVING safety lock',
    };
  }

  if (isCinema) {
    return {
      score,
      allowNotify: false,
      deferSec: 600,
      reason: 'Suppressed in cinema mode',
    };
  }

  if (isCall && urgency !== 'high') {
    return {
      score,
      allowNotify: false,
      deferSec: 240,
      reason: `Deferring ${urgency} alert during active call`,
    };
  }

  if ((isConv || isMeeting) && (urgency === 'normal' || urgency === 'low')) {
    return {
      score,
      allowNotify: false,
      deferSec: 180,
      reason: `Deferring ${urgency} alert during ${isConv ? 'IN_CONVERSATION' : 'IN_MEETING'}`,
    };
  }

  if ((isDeepWork || isFocus || isSocial) && urgency === 'low') {
    return {
      score,
      allowNotify: false,
      deferSec: 180,
      reason: `Deferring low-urgency alert during ${sit}`,
    };
  }

  return {
    score,
    allowNotify: true,
    deferSec: 0,
    reason: `Allowed (${urgency}) in ${sit}`,
  };
}

// ============================================================================
// 20-Card Authoritative Context Catalog
// ============================================================================

export const CONTEXT_CARD_CATALOG: readonly ContextCardDefinition[] = [
  // 1. incoming_text (P0_URGENT)
  {
    id: 'incoming_text',
    title: 'Incoming Text',
    description: 'Unread SMS/iMessage with situation-aware quick replies and instant voice reply.',
    tier: 'P0_URGENT',
    sprite: CONTEXT_CARD_SPRITES.incoming_text,
    defaultBehavior: {
      tapLabel: 'VOICE REPLY',
      holdLabel: 'QUICK',
      tapCommand: 'voice_reply',
      holdCommand: 'quick_reply',
      quickActionCommand: 'dismiss',
      notifyUrgency: 'high',
      notifyCooldownMs: 60_000,
    },
    suppressedSituations: [],
    evaluate: ({ signals, nowMs }) => {
      const msg = signals.activeMessage;
      if (!msg || msg.dismissed || msg.repliedAtMs) return null;
      const ageMs = Math.max(0, nowMs - msg.receivedAtMs);
      if (ageMs > 15 * 60_000) return null;

      const sender = sanitizeContextCardText(msg.sender || msg.handle || 'Text') || 'Text';
      const body = sanitizeContextCardText(msg.body || 'New message') || 'New message';
      const quick0 = sanitizeContextCardText(msg.quickReplies[0] ?? 'On my way') || 'On my way';
      const quick1 = sanitizeContextCardText(msg.quickReplies[1] ?? 'Call you soon');
      const channelTag = msg.channel.toUpperCase();
      const freshness = clamp(1 - ageMs / (15 * 60_000), 0, 1);
      const rawScore = 0.78 + 0.16 * freshness;

      return {
        rawScore,
        reason: `Unread ${msg.channel} from ${sender} (${formatMinutesAgo(ageMs)})`,
        widget: {
          eyebrow: `TEXT - ${sender.toUpperCase()}`,
          summary: `${sender}: ${body}`,
          headline: sender,
          detail: body,
          secondary: `Quick: ${quick0}`,
          footer: 'TAP: VOICE REPLY | HOLD: QUICK',
        },
        overlay: {
          eyebrow: `${channelTag} - ${formatMinutesAgo(ageMs).toUpperCase()}`,
          headline: sender,
          detail: body,
          bodyLines: [body, quick1 ? `Quick: ${quick0} / ${quick1}` : `Quick: ${quick0}`],
          accentStyle: 'urgent',
        },
        behavior: {
          notifyTitle: `Text from ${sender}`,
          notifyDescription: body,
          meta: { messageId: msg.id, sender, handle: msg.handle, channel: msg.channel },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'COMMUTING_WALK' }),
      signals: {
        activeMessage: {
          id: 'msg_sample_alex',
          sender: 'Alex',
          handle: '+14155550199',
          body: 'Grabbing oat cortados at Blue Bottle - want one?',
          channel: 'imessage',
          receivedAtMs: nowMs - 25_000,
          quickReplies: ['Yes please!', 'On my way now', 'Just had one'],
        },
      },
    }),
  },

  // 2. missed_call (P0_URGENT)
  {
    id: 'missed_call',
    title: 'Missed Call',
    description: 'Recent missed phone call with one-tap text back or voice reply.',
    tier: 'P0_URGENT',
    sprite: CONTEXT_CARD_SPRITES.missed_call,
    defaultBehavior: {
      tapLabel: 'TEXT BACK',
      holdLabel: 'VOICE REPLY',
      tapCommand: 'text_back',
      holdCommand: 'voice_reply',
      quickActionCommand: 'dismiss',
      notifyUrgency: 'high',
      notifyCooldownMs: 120_000,
    },
    suppressedSituations: [],
    evaluate: ({ signals, nowMs }) => {
      const call = signals.missedCall;
      if (!call || call.dismissed) return null;
      const ageMs = Math.max(0, nowMs - call.missedAtMs);
      if (ageMs > 30 * 60_000) return null;

      const caller = sanitizeContextCardText(call.caller || call.handle || 'Caller') || 'Caller';
      const count = Math.max(1, call.callCount ?? 1);
      const isUrgentRepeat = Boolean(call.isFavorite) || count >= 2;
      const freshness = clamp(1 - ageMs / (30 * 60_000), 0, 1);
      const rawScore = (isUrgentRepeat ? 0.84 : 0.74) + 0.1 * freshness;
      const countTag = count > 1 ? ` x${count}` : '';
      const ago = formatMinutesAgo(ageMs);

      return {
        rawScore,
        reason: `Missed call from ${caller}${countTag} (${ago})`,
        widget: {
          eyebrow: `MISSED CALL${countTag}`,
          summary: `Missed: ${caller}${countTag}`,
          headline: caller,
          detail: `Missed ${ago} - Tap R1 to text back`,
          secondary: 'Quick: Sorry I missed you, calling soon',
          footer: 'TAP: TEXT BACK | HOLD: VOICE REPLY',
        },
        overlay: {
          eyebrow: `MISSED CALL${countTag}`,
          headline: caller,
          detail: `${ago}${call.isFavorite ? ' - Favorite' : ''}`,
          bodyLines: [
            'Quick text: "Can I call you right back?"',
            'Hold R1 for live voice reply',
          ],
          accentStyle: 'urgent',
        },
        behavior: {
          notifyUrgency: isUrgentRepeat ? 'critical' : 'high',
          notifyTitle: `Missed call${countTag}: ${caller}`,
          notifyDescription: `Missed ${ago}. Tap R1 to text back or hold for voice reply.`,
          meta: { callId: call.id, caller, handle: call.handle, callCount: count },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'TRANSITIONING' }),
      signals: {
        missedCall: {
          id: 'call_sample_maya',
          caller: 'Maya Chen',
          handle: '+14155550142',
          missedAtMs: nowMs - 90_000,
          callCount: 2,
          isFavorite: true,
        },
      },
    }),
  },

  // 3. rain_shift (P0_URGENT)
  {
    id: 'rain_shift',
    title: 'Rain Shift',
    description: 'Rain or storm front starting within 30 minutes or sudden heavy precipitation.',
    tier: 'P0_URGENT',
    sprite: CONTEXT_CARD_SPRITES.rain_shift,
    defaultBehavior: {
      tapLabel: 'GOT IT',
      holdLabel: 'SNOOZE',
      tapCommand: 'ack_alert',
      holdCommand: 'snooze_card',
      notifyUrgency: 'high',
      notifyCooldownMs: 30 * 60_000,
    },
    suppressedSituations: [],
    evaluate: ({ worldState: ws }) => {
      const { rainStartsInMin, precipNext15mMmPerHr, precipDeltaMmPerHr, tempC, condition } =
        ws.weather;
      const rainSoon =
        rainStartsInMin !== null && rainStartsInMin >= 0 && rainStartsInMin <= 30;
      const suddenPrecip = precipNext15mMmPerHr >= 1.2 && precipDeltaMmPerHr >= 1.0;
      if (!rainSoon && !suddenPrecip) return null;

      const mins = rainStartsInMin !== null ? Math.max(0, Math.round(rainStartsInMin)) : 0;
      const etaLabel = mins > 0 ? `in ${mins}m` : 'now';
      const cond = sanitizeContextCardText(condition || 'Rain') || 'Rain';
      const tempLabel = tempC !== null ? `${Math.round(tempC)}C` : '';
      const precipLabel =
        precipNext15mMmPerHr > 0 ? `${precipNext15mMmPerHr.toFixed(1)} mm/h` : 'Showers ahead';
      const severe =
        precipNext15mMmPerHr >= 4.0 ||
        (ws.motion.outdoorWalkActive && mins <= 10 && precipNext15mMmPerHr >= 2.0);
      const rawScore = severe ? 0.91 : mins <= 10 ? 0.83 : 0.74;

      return {
        rawScore,
        reason: `${cond} expected ${etaLabel} (${precipLabel})`,
        widget: {
          eyebrow: mins > 0 ? `RAIN IN ${mins}M` : 'RAIN ALERT',
          summary: `Rain ${etaLabel}${tempLabel ? ` - ${tempLabel}` : ''}`,
          headline: `${cond} ${etaLabel}`,
          detail: `${precipLabel} - ${ws.motion.outdoorWalkActive ? 'Seek cover soon' : 'Grab an umbrella'}`,
          secondary: tempLabel ? `${tempLabel} - ${cond}` : cond,
          footer: 'TAP: GOT IT | HOLD: SNOOZE',
        },
        overlay: {
          eyebrow: severe ? 'STORM ALERT' : `RAIN IN ${mins}M`,
          headline: `${cond} ${etaLabel}`,
          detail: `${tempLabel ? `${tempLabel} - ` : ''}${precipLabel}`,
          bodyLines: [
            ws.motion.outdoorWalkActive
              ? 'Outdoor walk active - rain arriving soon'
              : 'Pack an umbrella before heading outside',
          ],
          accentStyle: 'urgent',
        },
        behavior: {
          notifyUrgency: severe ? 'critical' : 'high',
          notifyTitle: severe ? `Heavy rain ${etaLabel}` : `Rain starting ${etaLabel}`,
          notifyDescription: `${cond} (${precipLabel})${tempLabel ? ` at ${tempLabel}` : ''}.`,
          meta: { rainStartsInMin: mins, precipNext15mMmPerHr },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'COMMUTING_WALK',
        weather: {
          tempC: 14,
          condition: 'Heavy Rain',
          precipNext15mMmPerHr: 4.4,
          precipDeltaMmPerHr: 3.6,
          rainStartsInMin: 8,
        },
      }),
      signals: {},
    }),
  },

  // 4. flight_gate (P0_URGENT)
  {
    id: 'flight_gate',
    title: 'Flight Gate',
    description: 'Airport boarding gate countdown, terminal info, and gate-change alerts.',
    tier: 'P0_URGENT',
    sprite: CONTEXT_CARD_SPRITES.flight_gate,
    defaultBehavior: {
      tapLabel: 'GATE INFO',
      holdLabel: 'REFRESH',
      tapCommand: 'open_gate_info',
      holdCommand: 'refresh_card',
      notifyUrgency: 'high',
      notifyCooldownMs: 10 * 60_000,
    },
    suppressedSituations: [],
    evaluate: ({ signals }) => {
      const f = signals.flight;
      if (!f || f.boardingInMin > 180) return null;

      const flightNum = sanitizeContextCardText(f.flightNumber || 'FLIGHT');
      const gate = sanitizeContextCardText(f.gate || 'TBD');
      const dest = sanitizeContextCardText(f.destination || 'DEST');
      const term = f.terminal ? sanitizeContextCardText(f.terminal) : '';
      const seat = f.seat ? sanitizeContextCardText(f.seat) : '';
      const mins = Math.round(f.boardingInMin);
      const status = f.status ?? (mins <= 0 ? 'boarding' : 'on_time');
      const isCritical =
        status === 'final_call' ||
        status === 'gate_changed' ||
        status === 'boarding' ||
        mins <= 15;
      const boardShort = mins <= 0 ? 'BOARDING' : `in ${mins}m`;
      const statusLabel =
        status === 'final_call'
          ? 'FINAL CALL'
          : status === 'gate_changed'
            ? 'GATE CHANGED'
            : status === 'delayed'
              ? 'DELAYED'
              : status === 'boarding'
                ? 'BOARDING NOW'
                : 'ON TIME';
      const rawScore = isCritical ? 0.95 : mins <= 45 ? 0.85 : 0.74;

      return {
        rawScore,
        reason: `${flightNum} gate ${gate} (${statusLabel}, ${boardShort})`,
        widget: {
          eyebrow: `${flightNum} - GATE ${gate}`,
          summary: `Gate ${gate} ${boardShort}`,
          headline: `Gate ${gate} -> ${dest}`,
          detail: `${statusLabel} - Boarding ${boardShort}`,
          secondary: [term ? `Terminal ${term}` : '', seat ? `Seat ${seat}` : '']
            .filter(Boolean)
            .join(' - ') || `${flightNum} to ${dest}`,
          footer: 'TAP: GATE INFO | HOLD: REFRESH',
        },
        overlay: {
          eyebrow: `${flightNum} - ${statusLabel}`,
          headline: `Gate ${gate} -> ${dest}`,
          detail: `Boarding ${boardShort}${term ? ` - ${term}` : ''}`,
          bodyLines: [
            f.previousGate
              ? `Changed from Gate ${sanitizeContextCardText(f.previousGate)} to ${gate}`
              : `Flight ${flightNum} to ${dest}`,
            seat ? `Seat ${seat} - Proceed to gate` : 'Have boarding pass ready',
          ],
          ...(mins <= 60 ? { progressRatio: clamp(1 - Math.max(0, mins) / 60, 0, 1) } : {}),
          accentStyle: 'urgent',
        },
        behavior: {
          notifyUrgency: isCritical ? 'critical' : 'high',
          notifyTitle: `${flightNum}: Gate ${gate} (${statusLabel})`,
          notifyDescription: `Flight to ${dest} boarding ${boardShort}${term ? ` at ${term}` : ''}.`,
          meta: { flightNumber: flightNum, gate, destination: dest, status },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'TRAVELING_NEW_CITY',
        isTravelMode: true,
      }),
      signals: {
        flight: {
          flightNumber: 'UA 875',
          destination: 'Tokyo HND',
          terminal: 'Int-G',
          gate: 'G94',
          boardingInMin: 12,
          status: 'gate_changed',
          previousGate: 'G91',
          seat: '14A',
        },
      },
    }),
  },

  // 5. smart_timer (P0_URGENT)
  {
    id: 'smart_timer',
    title: 'Smart Timer',
    description: 'Active cooking, pomodoro, or laundry countdown with +2m quick extend.',
    tier: 'P0_URGENT',
    sprite: CONTEXT_CARD_SPRITES.smart_timer,
    defaultBehavior: {
      tapLabel: '+2 MIN',
      holdLabel: 'STOP',
      tapCommand: 'timer_add_2m',
      holdCommand: 'timer_stop',
      notifyUrgency: 'high',
      notifyCooldownMs: 45_000,
    },
    suppressedSituations: [],
    evaluate: ({ signals }) => {
      const t = signals.timer;
      if (!t || (t.isPaused && t.remainingSec > 0)) return null;

      const label = sanitizeContextCardText(t.label || 'Timer') || 'Timer';
      const cat = (t.category ?? 'general').toUpperCase();
      const rem = Math.max(0, Math.round(t.remainingSec));
      const isDone = rem <= 0;
      const timeStr = isDone ? 'DONE' : formatMmSs(rem);
      const progress = t.totalSec > 0 ? clamp(1 - rem / t.totalSec, 0, 1) : 1;
      const rawScore = rem <= 15 ? 0.96 : rem <= 120 ? 0.85 : 0.72;
      const urgency: ContextCardNotifyUrgency =
        rem <= 15 ? 'critical' : rem <= 60 ? 'high' : 'none';

      return {
        rawScore,
        reason: `Active timer "${label}" (${timeStr} left)`,
        widget: {
          eyebrow: `TIMER - ${label.toUpperCase()}`,
          summary: `${label} ${timeStr}`,
          headline: `${timeStr} - ${label}`,
          detail: isDone
            ? `${label} timer finished`
            : `${Math.round(progress * 100)}% done - ${formatMmSs(t.totalSec)} total`,
          secondary: `Category: ${cat}`,
          footer: 'TAP: +2 MIN | HOLD: STOP',
        },
        overlay: {
          eyebrow: `TIMER - ${cat}`,
          headline: `${timeStr}  ${label}`,
          detail: isDone ? 'Timer complete' : `${Math.round(progress * 100)}% elapsed`,
          bodyLines: [`Total duration: ${formatMmSs(t.totalSec)}`],
          progressRatio: progress,
          accentStyle: 'urgent',
        },
        behavior: {
          notifyUrgency: urgency,
          notifyTitle: isDone ? `Timer done: ${label}` : `Timer: ${label} (${timeStr})`,
          notifyDescription: isDone
            ? `${label} countdown finished. Tap R1 for +2 min or hold to stop.`
            : `${timeStr} remaining on ${label}.`,
          meta: { timerId: t.id, label, remainingSec: rem },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'RELAXING_HOME' }),
      signals: {
        timer: {
          id: 'tmr_pasta',
          label: 'Pasta',
          category: 'cooking',
          totalSec: 540,
          remainingSec: 10,
        },
      },
    }),
  },

  // 6. package_delivery (P1_ACTIVE_ACTION)
  {
    id: 'package_delivery',
    title: 'Package Delivery',
    description: 'Food or parcel delivery approaching or waiting at the front door.',
    tier: 'P1_ACTIVE_ACTION',
    sprite: CONTEXT_CARD_SPRITES.package_delivery,
    defaultBehavior: {
      tapLabel: 'ACK',
      holdLabel: 'DISMISS',
      tapCommand: 'ack_delivery',
      holdCommand: 'dismiss',
      notifyUrgency: 'high',
      notifyCooldownMs: 5 * 60_000,
    },
    suppressedSituations: ['DRIVING', 'WORKOUT'],
    evaluate: ({ signals }) => {
      const d = signals.delivery;
      if (!d || d.dismissed || d.acknowledged) return null;

      const vendor = sanitizeContextCardText(d.carrierOrVendor || 'Delivery');
      const item = d.itemLabel ? sanitizeContextCardText(d.itemLabel) : 'Package';
      const drop = d.dropLocation ? sanitizeContextCardText(d.dropLocation) : '';
      const statusText =
        d.status === 'at_door'
          ? 'At Door'
          : d.status === 'arriving_now'
            ? 'Arriving Now'
            : d.status === 'delivered'
              ? 'Delivered'
              : d.etaMin != null
                ? `in ${Math.max(1, Math.round(d.etaMin))}m`
                : 'Approaching';
      const isImmediate = d.status === 'at_door' || d.status === 'arriving_now';
      const rawScore = isImmediate ? 0.93 : d.status === 'delivered' ? 0.8 : 0.71;

      return {
        rawScore,
        reason: `${vendor} ${item} (${statusText})`,
        widget: {
          eyebrow: `DELIVERY - ${vendor.toUpperCase()}`,
          summary: `${vendor}: ${statusText}`,
          headline: `${item} - ${statusText}`,
          detail: drop ? `${vendor} at ${drop}` : `${vendor} delivery ${statusText.toLowerCase()}`,
          secondary: d.etaMin != null && !isImmediate ? `ETA ${Math.max(1, Math.round(d.etaMin))} min` : `Carrier: ${vendor}`,
          footer: 'TAP: ACK | HOLD: DISMISS',
        },
        overlay: {
          eyebrow: `DELIVERY - ${vendor.toUpperCase()}`,
          headline: `${item} ${statusText}`,
          detail: drop ? `Drop-off: ${drop}` : `${vendor} courier update`,
          bodyLines: [
            isImmediate ? 'Courier waiting outside' : 'Delivery status updated',
          ],
          accentStyle: 'action',
        },
        behavior: {
          notifyUrgency: isImmediate ? 'high' : 'normal',
          notifyTitle: `${vendor}: ${statusText}`,
          notifyDescription: `${item}${drop ? ` at ${drop}` : ''}.`,
          meta: { deliveryId: d.id, vendor, status: d.status },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'RELAXING_HOME' }),
      signals: {
        delivery: {
          id: 'deliv_ramen_01',
          carrierOrVendor: 'DoorDash',
          itemLabel: 'Ramen Order',
          status: 'at_door',
          dropLocation: 'Front Lobby',
          updatedAtMs: nowMs - 10_000,
        },
      },
    }),
  },

  // 7. meeting_imminent (P1_ACTIVE_ACTION)
  {
    id: 'meeting_imminent',
    title: 'Meeting Imminent',
    description: 'Upcoming calendar meeting within 20 minutes with one-tap 5m late ping or brief.',
    tier: 'P1_ACTIVE_ACTION',
    sprite: CONTEXT_CARD_SPRITES.meeting_imminent,
    defaultBehavior: {
      tapLabel: '5M LATE',
      holdLabel: 'BRIEF',
      tapCommand: 'send_running_late',
      holdCommand: 'open_meeting_brief',
      quickActionCommand: 'dismiss',
      notifyUrgency: 'normal',
      notifyCooldownMs: 10 * 60_000,
    },
    suppressedSituations: ['SLEEPING'],
    evaluate: ({ worldState: ws }) => {
      const { nextMeetingTitle, nextMeetingStartsInSec, nextMeetingBrief, nextMeetingIsInPerson, nextMeetingEtaDeltaSec } =
        ws.calendar;
      if (!nextMeetingTitle || nextMeetingStartsInSec === null) return null;
      if (nextMeetingStartsInSec < -120 || nextMeetingStartsInSec > 20 * 60) return null;

      const title = sanitizeContextCardText(nextMeetingTitle);
      const mins = Math.max(0, Math.round(nextMeetingStartsInSec / 60));
      const startsLabel = mins <= 0 ? 'NOW' : `IN ${mins}M`;
      const brief = nextMeetingBrief
        ? sanitizeContextCardText(nextMeetingBrief)
        : nextMeetingIsInPerson
          ? 'In-person meeting'
          : 'Virtual call ready';
      const lateMin =
        nextMeetingEtaDeltaSec !== null && nextMeetingEtaDeltaSec > 60
          ? Math.round(nextMeetingEtaDeltaSec / 60)
          : 0;
      const rawScore = clamp(
        (mins <= 5 ? 0.91 : mins <= 10 ? 0.82 : 0.72) + (lateMin > 0 ? 0.05 : 0),
        0.7,
        0.96,
      );

      return {
        rawScore,
        reason: `Meeting "${title}" starts ${startsLabel.toLowerCase()}`,
        widget: {
          eyebrow: `MEETING ${startsLabel}`,
          summary: mins <= 0 ? `Now: ${title}` : `${mins}m ${title}`,
          headline: title,
          detail: brief,
          secondary: lateMin > 0 ? `Running ~${lateMin}m behind ETA` : nextMeetingIsInPerson ? 'In-person room' : 'Join on host',
          footer: 'TAP: 5M LATE | HOLD: BRIEF',
        },
        overlay: {
          eyebrow: `UP NEXT - ${startsLabel}`,
          headline: title,
          detail: brief,
          bodyLines: [
            lateMin > 0 ? `ETA is ${lateMin}m past start time` : `Starts ${mins <= 0 ? 'right now' : `in ${mins} min`}`,
            nextMeetingIsInPerson ? 'Tap R1 to message 5m late' : 'Hold R1 to preview agenda brief',
          ],
          progressRatio: clamp(1 - Math.max(0, nextMeetingStartsInSec) / 1200, 0, 1),
          accentStyle: 'action',
        },
        behavior: {
          notifyUrgency: mins <= 5 ? 'high' : 'normal',
          notifyTitle: mins <= 0 ? `Starting now: ${title}` : `In ${mins}m: ${title}`,
          notifyDescription: brief,
          meta: { meetingId: ws.calendar.nextMeetingId, title, startsInMin: mins },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'DEEP_WORK',
        calendar: {
          nextMeetingId: 'cal_design_sync',
          nextMeetingTitle: 'G2 Waveguide Design Review',
          nextMeetingStartsInSec: 4 * 60,
          nextMeetingIsInPerson: false,
          nextMeetingBrief: 'Review optical contrast LUT & 20-card widget deck',
        },
      }),
      signals: {},
    }),
  },

  // 8. transit_departure (P1_ACTIVE_ACTION)
  {
    id: 'transit_departure',
    title: 'Transit Departure',
    description: 'Live countdown for the next bus, train, tram, or subway departure.',
    tier: 'P1_ACTIVE_ACTION',
    sprite: CONTEXT_CARD_SPRITES.transit_departure,
    defaultBehavior: {
      tapLabel: 'NEXT ONE',
      holdLabel: 'DISMISS',
      tapCommand: 'transit_next_departure',
      holdCommand: 'dismiss',
      notifyUrgency: 'normal',
      notifyCooldownMs: 8 * 60_000,
    },
    suppressedSituations: ['SLEEPING', 'DRIVING', 'WORKOUT', 'IN_MEETING'],
    evaluate: ({ worldState: ws, signals }) => {
      const tr = signals.transit;
      if (!tr || tr.dismissed || tr.departsInMin < 0 || tr.departsInMin > 30) return null;

      const line = sanitizeContextCardText(tr.line || 'Transit');
      const dest = sanitizeContextCardText(tr.destination || 'Downtown');
      const stop = tr.stopName ? sanitizeContextCardText(tr.stopName) : '';
      const mode = (tr.mode ?? 'train').toUpperCase();
      const mins = Math.round(tr.departsInMin);
      const depLabel = mins <= 0 ? 'NOW' : `${mins}m`;
      const delayStr = tr.delayedMin && tr.delayedMin > 0 ? ` (+${Math.round(tr.delayedMin)}m late)` : '';
      const nextStr =
        tr.nextAfterMin != null ? `Following: in ${Math.round(tr.nextAfterMin)}m` : 'Real-time transit feed';
      const commuteBonus =
        ws.dominantSituation === 'COMMUTING_TRANSIT' ||
        ws.dominantSituation === 'COMMUTING_WALK' ||
        ws.place.currentPlaceCategory === 'TRANSIT_HUB'
          ? 0.06
          : 0;
      const rawScore = clamp((mins <= 8 ? 0.84 : mins <= 15 ? 0.74 : 0.65) + commuteBonus, 0.6, 0.92);

      return {
        rawScore,
        reason: `${line} to ${dest} departs in ${depLabel}`,
        widget: {
          eyebrow: `${mode} - ${line.toUpperCase()}`,
          summary: `${line} in ${depLabel}`,
          headline: `${line} -> ${dest}`,
          detail: `Departs in ${depLabel}${delayStr}${stop ? ` at ${stop}` : ''}`,
          secondary: nextStr,
          footer: 'TAP: NEXT ONE | HOLD: DISMISS',
        },
        overlay: {
          eyebrow: `TRANSIT - ${mode}`,
          headline: `${line} in ${depLabel}`,
          detail: `To ${dest}${stop ? ` - ${stop}` : ''}`,
          bodyLines: [
            delayStr ? `Delayed${delayStr}` : 'Running on schedule',
            nextStr,
          ],
          progressRatio: clamp(1 - mins / 20, 0, 1),
          accentStyle: 'action',
        },
        behavior: {
          notifyUrgency: mins <= 6 ? 'normal' : 'low',
          notifyTitle: `${line} departs in ${depLabel}`,
          notifyDescription: `To ${dest}${stop ? ` from ${stop}` : ''}${delayStr}.`,
          meta: { line, destination: dest, departsInMin: mins },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'COMMUTING_TRANSIT',
        place: { currentPlaceCategory: 'TRANSIT_HUB', currentPlaceLabel: 'Powell Station' },
      }),
      signals: {
        transit: {
          id: 'muni_n_judah',
          line: 'N Judah',
          destination: 'Ocean Beach',
          stopName: 'Powell St',
          departsInMin: 4,
          nextAfterMin: 13,
          mode: 'tram',
        },
      },
    }),
  },

  // 9. t3_agent_needs_you (P1_ACTIVE_ACTION)
  {
    id: 't3_agent_needs_you',
    title: 'T3 Agent Needs You',
    description: 'T3 Code AI agents awaiting approval, flagging failures, or actively running.',
    tier: 'P1_ACTIVE_ACTION',
    sprite: CONTEXT_CARD_SPRITES.t3_agent_needs_you,
    defaultBehavior: {
      tapLabel: 'OK',
      holdLabel: 'DEFER 10M',
      tapCommand: 't3_approve_ok',
      holdCommand: 't3_defer_10m',
      notifyUrgency: 'normal',
      notifyCooldownMs: 3 * 60_000,
    },
    suppressedSituations: ['SLEEPING', 'DRIVING', 'IN_CONVERSATION', 'WORKOUT', 'SOCIAL_OUTING'],
    evaluate: ({ signals }) => {
      const t3 = signals.t3Summary;
      if (!t3 || (t3.ask <= 0 && t3.failed <= 0 && t3.run <= 0)) return null;

      const topNeed = t3.needs?.[0];
      const summaryLine = sanitizeContextCardText(t3.line || `${t3.ask} ask, ${t3.run} run`);
      const needsAttention = t3.ask > 0 || t3.failed > 0;
      // Passive running threads should NOT hijack the primary context slot when nothing needs attention
      if (!needsAttention && t3.run > 0) {
        return {
          rawScore: 0.34,
          reason: `T3 agents running passively: ${t3.run} active`,
          widget: {
            eyebrow: 'T3 CODE - ACTIVE',
            summary: `${t3.run} active thread${t3.run === 1 ? '' : 's'}`,
            headline: topNeed ? sanitizeContextCardText(topNeed.title) : `${t3.run} active thread${t3.run === 1 ? '' : 's'}`,
            detail: 'Tap to inspect live T3 threads',
            secondary: `${t3.run} running · all clear`,
            footer: 'TAP: OPEN T3 | HOLD: DISMISS',
          },
          overlay: {
            eyebrow: 'T3 CODE - ACTIVE',
            headline: topNeed ? sanitizeContextCardText(topNeed.title) : `${t3.run} active thread${t3.run === 1 ? '' : 's'}`,
            detail: 'Running in background',
            bodyLines: [summaryLine, 'Open T3 Workspace to read or steer'],
            accentStyle: 'ambient',
          },
          behavior: {
            notifyUrgency: 'none',
            notifyTitle: 'T3 Code running',
            notifyDescription: summaryLine,
            meta: { ask: t3.ask, run: t3.run, failed: t3.failed },
          },
        };
      }
      const eyebrow = t3.ask > 0 ? 'T3 CODE - NEEDS YOU' : 'T3 CODE - FAILED';
      const headline = topNeed ? sanitizeContextCardText(topNeed.title) : summaryLine;
      const detail = topNeed
        ? `${sanitizeContextCardText(topNeed.wants)} - ${summaryLine}`
        : summaryLine;
      const rawScore = t3.ask > 0 ? 0.87 : 0.81;

      return {
        rawScore,
        reason: `T3 agents: ${t3.ask} ask, ${t3.run} run, ${t3.failed} failed`,
        widget: {
          eyebrow,
          summary: topNeed ? `${topNeed.title}` : summaryLine,
          headline,
          detail,
          secondary: `${t3.ask} waiting - ${t3.run} running - ${t3.failed} failed`,
          footer: 'TAP: OK | HOLD: DEFER 10M',
        },
        overlay: {
          eyebrow: t3.ask > 0 ? 'T3 AGENT - APPROVAL' : eyebrow,
          headline,
          detail: topNeed ? sanitizeContextCardText(topNeed.wants) : `${t3.run} active runs`,
          bodyLines: [summaryLine, `${t3.ask} ask / ${t3.run} run / ${t3.failed} failed`],
          accentStyle: 'action',
        },
        behavior: {
          notifyUrgency: needsAttention ? 'normal' : 'none',
          notifyTitle: t3.ask > 0 ? `T3 needs approval: ${headline}` : `T3 alert: ${headline}`,
          notifyDescription: detail,
          meta: { ask: t3.ask, run: t3.run, failed: t3.failed },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'DEEP_WORK' }),
      signals: {
        t3Summary: {
          ask: 1,
          run: 3,
          failed: 0,
          line: '1 approval, 3 running',
          needs: [{ title: 'Deploy Relay v2.5', wants: 'Approve production push' }],
        },
      },
    }),
  },

  // 10. music_now_playing (P1_ACTIVE_ACTION)
  {
    id: 'music_now_playing',
    title: 'Now Playing',
    description: 'Live music playback with real album artwork when available and equalizer fallback.',
    tier: 'P1_ACTIVE_ACTION',
    sprite: CONTEXT_CARD_SPRITES.music_now_playing,
    defaultBehavior: {
      tapLabel: 'SKIP',
      holdLabel: 'PAUSE',
      tapCommand: 'media_next',
      holdCommand: 'media_play_pause',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: ['SLEEPING', 'IN_MEETING', 'IN_CONVERSATION'],
    evaluate: ({ worldState: ws, signals }) => {
      const m = ws.media;
      if (!m.isPlaying || !m.title || m.mediaType === 'video') return null;

      const title = sanitizeContextCardText(m.title);
      const artist = sanitizeContextCardText(m.artist || 'Playing');
      const source = m.sourceLabel ? sanitizeContextCardText(m.sourceLabel) : '';
      const elapsedStr = formatMmSs(m.elapsedSec);
      const durStr = m.durationSec > 0 ? formatMmSs(m.durationSec) : '--:--';
      const progress = m.durationSec > 0 ? clamp(m.elapsedSec / m.durationSec, 0, 1) : 0;
      const usesAlbumArt = Boolean(m.artworkUrl || signals.hasAlbumArtwork);
      const rawScore = m.recentSkipCount60s > 0 ? 0.72 : m.earbudsWorn ? 0.66 : 0.62;

      return {
        rawScore,
        reason: `Playing "${title}" by ${artist}`,
        usesAlbumArt,
        widget: {
          eyebrow: 'NOW PLAYING',
          summary: title,
          headline: title,
          detail: source ? `${artist} - ${source}` : artist,
          secondary: `${elapsedStr}/${durStr}${ws.continuity.activeHostName ? ` - ${ws.continuity.activeHostName}` : ''}`,
          footer: 'TAP: SKIP | HOLD: PAUSE',
        },
        overlay: {
          eyebrow: source ? `NOW PLAYING - ${source.toUpperCase()}` : 'NOW PLAYING',
          headline: title,
          detail: artist,
          bodyLines: [
            `${elapsedStr} / ${durStr}`,
            usesAlbumArt ? 'Album art synced' : 'Equalizer mode',
          ],
          progressRatio: progress,
          accentStyle: 'media',
        },
        behavior: {
          notifyTitle: `Now Playing: ${title}`,
          notifyDescription: artist,
          meta: { trackId: m.trackId, title, artist, usesAlbumArt },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'COMMUTING_WALK',
        media: {
          isPlaying: true,
          mediaType: 'music',
          earbudsWorn: true,
          trackId: 'trk_midnight_city',
          title: 'Midnight City',
          artist: 'M83',
          durationSec: 243,
          elapsedSec: 94,
          sourceLabel: 'Spotify',
          artworkUrl: 'https://example.invalid/m83-cover.jpg',
        },
      }),
      signals: { hasAlbumArtwork: true },
    }),
  },

  // 11. walk_route (P2_TIMELY_CONTEXT)
  {
    id: 'walk_route',
    title: 'Walk Route',
    description: 'Walking or commuting predicted next-place route with ETA and distance.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.walk_route,
    defaultBehavior: {
      tapLabel: 'DIRECTIONS',
      holdLabel: 'SHARE ETA',
      tapCommand: 'start_walk_nav',
      holdCommand: 'share_eta',
      notifyUrgency: 'none',
      notifyCooldownMs: 15 * 60_000,
    },
    suppressedSituations: ['SLEEPING', 'DRIVING', 'WORKOUT', 'IN_MEETING', 'DEEP_WORK'],
    evaluate: ({ worldState: ws }) => {
      const walking =
        ws.dominantSituation === 'COMMUTING_WALK' ||
        ws.dominantSituation === 'ERRAND_WALK' ||
        ws.motion.outdoorWalkActive;
      const top = ws.place.predictedNextPlaces[0];
      if (!walking || !top) return null;

      const label = sanitizeContextCardText(top.label);
      const etaMin = top.etaSeconds !== null ? Math.max(1, Math.round(top.etaSeconds / 60)) : 8;
      const distStr = formatDistance(top.distanceM);
      const pct = Math.round(clamp(top.probability, 0, 1) * 100);
      const rawScore = clamp(
        0.55 + 0.34 * top.probability + (top.bearingAlignment > 0.5 ? 0.08 : 0),
        0.52,
        0.92,
      );

      return {
        rawScore,
        reason: `Walking toward ${label} (${etaMin}m, ${pct}% match)`,
        widget: {
          eyebrow: ws.isTravelMode ? 'WALK ROUTE - TRAVEL' : 'WALK ROUTE',
          summary: `${label} (${etaMin}m)`,
          headline: `To ${label}`,
          detail: `${etaMin} min walk - ${distStr}`,
          secondary: `${pct}% route match`,
          footer: 'TAP: DIRECTIONS | HOLD: SHARE ETA',
        },
        overlay: {
          eyebrow: 'WALK ROUTE',
          headline: label,
          detail: `${etaMin}m walk - ${distStr}`,
          bodyLines: [`${pct}% likely next stop`, 'Tap R1 for turn-by-turn cues'],
          accentStyle: 'ambient',
        },
        behavior: {
          notifyTitle: `Walk route: ${label}`,
          notifyDescription: `${etaMin} min walk (${distStr}).`,
          meta: { placeId: top.placeId, label, etaMin, distanceM: top.distanceM },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'COMMUTING_WALK',
        place: {
          walkedDistanceFromAnchorM: 180,
          predictedNextPlaces: [
            {
              placeId: 'place_studio',
              label: 'Mission Studio',
              category: 'WORK',
              probability: 0.89,
              etaSeconds: 540,
              distanceM: 760,
              bearingAlignment: 0.91,
            },
          ],
        },
      }),
      signals: {},
    }),
  },

  // 12. workout_pace (P2_TIMELY_CONTEXT)
  {
    id: 'workout_pace',
    title: 'Workout Pace',
    description: 'Active run, gym, or cycling heart-rate zone and live pace.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.workout_pace,
    defaultBehavior: {
      tapLabel: 'NEXT TRACK',
      holdLabel: 'LAP',
      tapCommand: 'media_next',
      holdCommand: 'workout_lap',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: ['SLEEPING', 'DRIVING', 'IN_MEETING', 'IN_CONVERSATION', 'DEEP_WORK'],
    evaluate: ({ worldState: ws, signals }) => {
      const activeWorkout = ws.dominantSituation === 'WORKOUT' || Boolean(signals.workout);
      if (!activeWorkout) return null;

      const w = signals.workout;
      const act = (w?.activityType ?? 'run').toUpperCase();
      const bpm = w?.heartRateBpm ?? 148;
      const zone = w?.hrZone ?? (bpm >= 165 ? 4 : bpm >= 145 ? 3 : 2);
      const pace = sanitizeContextCardText(w?.paceLabel || '5:10 /km');
      const elapsed = w?.elapsedMin ?? Math.max(1, Math.round(ws.situationDwellMs / 60_000));
      const distStr = w?.distanceKm != null ? `${w.distanceKm.toFixed(1)} km` : '';
      const lap = w?.lapNumber ?? 1;
      const rawScore = ws.dominantSituation === 'WORKOUT' ? 0.86 : 0.74;

      return {
        rawScore,
        reason: `Active ${act.toLowerCase()} workout (${bpm} bpm, Z${zone})`,
        widget: {
          eyebrow: `WORKOUT - ${act}`,
          summary: `Z${zone} ${bpm}bpm ${pace}`,
          headline: `${bpm} BPM - Zone ${zone}`,
          detail: [pace, distStr, `${elapsed}m`].filter(Boolean).join(' - '),
          secondary: `Lap ${lap} - Tap R1 to skip track`,
          footer: 'TAP: NEXT TRACK | HOLD: LAP',
        },
        overlay: {
          eyebrow: `WORKOUT - ${act}`,
          headline: `${bpm} BPM - Z${zone}`,
          detail: [pace, distStr].filter(Boolean).join(' - '),
          bodyLines: [`Elapsed ${elapsed} min - Lap ${lap}`],
          accentStyle: 'action',
        },
        behavior: {
          notifyTitle: `Workout Zone ${zone}`,
          notifyDescription: `${bpm} BPM - ${pace}`,
          meta: { activityType: act, heartRateBpm: bpm, hrZone: zone, lap },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'WORKOUT' }),
      signals: {
        workout: {
          activityType: 'run',
          heartRateBpm: 156,
          hrZone: 4,
          paceLabel: '4:52 /km',
          elapsedMin: 24,
          distanceKm: 4.9,
          lapNumber: 5,
        },
      },
    }),
  },

  // 13. battery_low (P2_TIMELY_CONTEXT)
  {
    id: 'battery_low',
    title: 'Battery Low',
    description: 'Low power warning for G2 glasses (<20%) or R1 ring (<15%) with one-tap Eco Mode.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.battery_low,
    defaultBehavior: {
      tapLabel: 'ECO MODE',
      holdLabel: 'DISMISS',
      tapCommand: 'enable_eco_mode',
      holdCommand: 'dismiss',
      notifyUrgency: 'normal',
      notifyCooldownMs: 20 * 60_000,
    },
    suppressedSituations: [],
    evaluate: ({ worldState: ws }) => {
      const g2 = Math.round(ws.hardware.glassesBatteryPct);
      const r1 = ws.hardware.ringBatteryPct !== null ? Math.round(ws.hardware.ringBatteryPct) : null;
      const g2Low = g2 < 20;
      const r1Low = r1 !== null && r1 < 15;
      if (!g2Low && !r1Low) return null;

      const critical = g2 < 10 || (r1 !== null && r1 < 8);
      const primaryName = g2Low ? 'G2 Glasses' : 'R1 Ring';
      const primaryPct = g2Low ? g2 : (r1 ?? g2);
      const rawScore = critical ? 0.94 : 0.83;

      return {
        rawScore,
        reason: `${primaryName} battery low (${primaryPct}%)`,
        widget: {
          eyebrow: critical ? 'CRITICAL BATTERY' : 'LOW BATTERY',
          summary: g2Low && r1Low ? `G2 ${g2}% R1 ${r1}%` : `${g2Low ? 'G2' : 'R1'} ${primaryPct}% Low`,
          headline: `${primaryName} at ${primaryPct}%`,
          detail: `G2 ${g2}%${r1 !== null ? ` - R1 ${r1}%` : ''} - Charge soon`,
          secondary: 'Eco mode trims display brightness',
          footer: 'TAP: ECO MODE | HOLD: DISMISS',
        },
        overlay: {
          eyebrow: critical ? 'CRITICAL BATTERY' : 'BATTERY LOW',
          headline: `${primaryName} ${primaryPct}%`,
          detail: `G2 ${g2}%${r1 !== null ? ` - R1 ${r1}%` : ''}`,
          bodyLines: [
            critical ? 'Place in charging case soon' : 'Tap R1 to enable Eco Mode',
          ],
          progressRatio: clamp(primaryPct / 100, 0, 1),
          accentStyle: 'urgent',
        },
        behavior: {
          notifyUrgency: critical ? 'critical' : 'normal',
          notifyTitle: `${primaryName} battery at ${primaryPct}%`,
          notifyDescription: 'Enable Eco Mode or place in charging case soon.',
          meta: { glassesBatteryPct: g2, ringBatteryPct: r1, critical },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'TRANSITIONING',
        hardware: { glassesBatteryPct: 12, ringBatteryPct: 11 },
      }),
      signals: {},
    }),
  },

  // 14. parking_pin (P2_TIMELY_CONTEXT)
  {
    id: 'parking_pin',
    title: 'Parking Pin',
    description: 'Saved parked-car level, spot, and walking distance back to your vehicle.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.parking_pin,
    defaultBehavior: {
      tapLabel: 'GUIDE BACK',
      holdLabel: 'CLEAR PIN',
      tapCommand: 'guide_to_parking',
      holdCommand: 'clear_parking_pin',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: ['SLEEPING', 'DRIVING', 'WORKOUT', 'IN_MEETING'],
    evaluate: ({ worldState: ws, signals, nowMs }) => {
      const pin = signals.parkingPin;
      if (!pin || !pin.spot) return null;

      const level = pin.level ? sanitizeContextCardText(pin.level) : '';
      const spot = sanitizeContextCardText(pin.spot);
      const loc = level ? `${level} - ${spot}` : spot;
      const distStr = pin.distanceM != null ? formatDistance(pin.distanceM) : '';
      const etaStr = pin.walkEtaMin != null ? `${Math.max(1, Math.round(pin.walkEtaMin))}m walk` : '';
      const note = pin.note ? sanitizeContextCardText(pin.note) : '';
      const savedAgo = pin.savedAtMs ? `Saved ${formatMinutesAgo(nowMs - pin.savedAtMs)}` : 'Pin saved';
      const walkingBack =
        ws.dominantSituation === 'COMMUTING_WALK' ||
        ws.dominantSituation === 'ERRAND_WALK' ||
        ws.dominantSituation === 'TRANSITIONING';
      const rawScore = walkingBack ? 0.78 : 0.66;

      return {
        rawScore,
        reason: `Parked car pin active (${loc})`,
        widget: {
          eyebrow: 'PARKING PIN',
          summary: `Car: ${loc}`,
          headline: `Parked at ${loc}`,
          detail: [etaStr, distStr, note].filter(Boolean).join(' - ') || 'Saved vehicle location',
          secondary: savedAgo,
          footer: 'TAP: GUIDE BACK | HOLD: CLEAR PIN',
        },
        overlay: {
          eyebrow: 'PARKING PIN',
          headline: loc,
          detail: [etaStr, distStr].filter(Boolean).join(' - ') || 'Vehicle location saved',
          bodyLines: [note || savedAgo],
          accentStyle: 'ambient',
        },
        behavior: {
          notifyTitle: `Parked at ${loc}`,
          notifyDescription: [etaStr, distStr].filter(Boolean).join(' - ') || savedAgo,
          meta: { level, spot, distanceM: pin.distanceM },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, { dominantSituation: 'TRANSITIONING' }),
      signals: {
        parkingPin: {
          id: 'pin_garage_p3',
          level: 'P3',
          spot: 'Spot B14',
          distanceM: 290,
          walkEtaMin: 4,
          savedAtMs: nowMs - 85 * 60_000,
          note: 'Near North Elevator',
        },
      },
    }),
  },

  // 15. morning_brief (P2_TIMELY_CONTEXT)
  {
    id: 'morning_brief',
    title: 'Morning Brief',
    description: 'First-wear daily snapshot with weather, meeting count, and first event.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.morning_brief,
    defaultBehavior: {
      tapLabel: 'AGENDA',
      holdLabel: 'DISMISS',
      tapCommand: 'open_agenda',
      holdCommand: 'dismiss',
      notifyUrgency: 'low',
      notifyCooldownMs: 6 * 3_600_000,
    },
    suppressedSituations: [
      'SLEEPING',
      'DRIVING',
      'IN_MEETING',
      'IN_CONVERSATION',
      'WORKOUT',
      'SOCIAL_OUTING',
    ],
    evaluate: ({ worldState: ws, signals }) => {
      const rawBrief = signals.morningBriefPending;
      if (rawBrief === false) return null;
      if (rawBrief && typeof rawBrief === 'object' && rawBrief.dismissed) return null;

      const explicit = Boolean(rawBrief);
      const implicitMorning =
        ws.dominantSituation === 'MORNING_ROUTINE' && ws.situationDwellMs <= 45 * 60_000;
      if (!explicit && !implicitMorning) return null;

      const briefObj: MorningBriefSignal | null =
        rawBrief && typeof rawBrief === 'object' ? rawBrief : null;
      const meetingCount =
        briefObj?.meetingCount ?? (ws.calendar.nextMeetingTitle ? 1 : 0);
      const firstTitle = sanitizeContextCardText(
        briefObj?.firstEventTitle ?? ws.calendar.nextMeetingTitle ?? '',
      );
      const firstTime = sanitizeContextCardText(briefObj?.firstEventTimeLabel ?? '');
      const tempLabel = ws.weather.tempC !== null ? `${Math.round(ws.weather.tempC)}C` : '';
      const cond = sanitizeContextCardText(ws.weather.condition || 'Clear');
      const weatherShort = tempLabel ? `${tempLabel} ${cond}` : cond;
      const mtgShort =
        meetingCount === 0
          ? 'No meetings'
          : meetingCount === 1
            ? '1 meeting'
            : `${meetingCount} meetings`;
      const firstEventLine = firstTitle
        ? `First: ${firstTime ? `${firstTime} ` : ''}${firstTitle}`
        : 'Open schedule this morning';
      const rawScore = explicit ? 0.81 : 0.7;

      return {
        rawScore,
        reason: `Morning briefing (${weatherShort}, ${mtgShort})`,
        widget: {
          eyebrow: 'MORNING BRIEF',
          summary: `${tempLabel || cond} - ${mtgShort}`,
          headline: `${weatherShort} - ${mtgShort}`,
          detail: firstEventLine,
          secondary: briefObj?.highlightNote
            ? sanitizeContextCardText(briefObj.highlightNote)
            : briefObj?.commuteMin
              ? `Commute: ~${Math.round(briefObj.commuteMin)}m`
              : 'Have a great morning',
          footer: 'TAP: AGENDA | HOLD: DISMISS',
        },
        overlay: {
          eyebrow: 'MORNING BRIEF',
          headline: `${weatherShort} - ${mtgShort}`,
          detail: firstEventLine,
          bodyLines: [
            briefObj?.highlightNote
              ? sanitizeContextCardText(briefObj.highlightNote)
              : 'Tap R1 to open full day agenda',
          ],
          accentStyle: 'calm',
        },
        behavior: {
          notifyTitle: `Morning Brief: ${mtgShort}`,
          notifyDescription: `${weatherShort}. ${firstEventLine}.`,
          meta: { meetingCount, firstEventTitle: firstTitle || null },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'MORNING_ROUTINE',
        weather: { tempC: 17, condition: 'Partly Cloudy' },
      }),
      signals: {
        morningBriefPending: {
          meetingCount: 3,
          firstEventTitle: 'Product Standup',
          firstEventTimeLabel: '9:30 AM',
          commuteMin: 18,
          highlightNote: 'Light breeze later today',
        },
      },
    }),
  },

  // 16. home_arrival (P2_TIMELY_CONTEXT)
  {
    id: 'home_arrival',
    title: 'Home Arrival',
    description: 'Smart-home welcome card upon arriving home with one-tap scene activation.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.home_arrival,
    defaultBehavior: {
      tapLabel: 'CHILL SCENE',
      holdLabel: 'DISMISS',
      tapCommand: 'activate_home_scene',
      holdCommand: 'dismiss',
      notifyUrgency: 'low',
      notifyCooldownMs: 2 * 3_600_000,
    },
    suppressedSituations: [
      'SLEEPING',
      'DRIVING',
      'IN_MEETING',
      'IN_CONVERSATION',
      'WORKOUT',
      'COMMUTING_WALK',
      'COMMUTING_TRANSIT',
    ],
    evaluate: ({ worldState: ws, signals, nowMs }) => {
      const ha = signals.homeArrival;
      if (ha?.dismissed) return null;

      const explicitFresh = Boolean(ha && nowMs - ha.arrivedAtMs <= 20 * 60_000);
      const implicitHome =
        ws.place.currentPlaceCategory === 'HOME' &&
        ws.dominantSituation === 'RELAXING_HOME' &&
        ws.place.placeDwellMs > 0 &&
        ws.place.placeDwellMs <= 10 * 60_000;
      if (!explicitFresh && !implicitHome) return null;

      const scene = sanitizeContextCardText(ha?.recommendedScene || 'Chill Scene');
      const thermo = ha?.thermostatC != null ? `${Math.round(ha.thermostatC)}C` : '';
      const lights = ha?.lightsLabel ? sanitizeContextCardText(ha.lightsLabel) : '';
      const envLine = [thermo, lights].filter(Boolean).join(' - ') || 'Warm lights & quiet mode';
      const rawScore = explicitFresh ? 0.8 : 0.68;

      return {
        rawScore,
        reason: `Arrived home (ready for ${scene})`,
        widget: {
          eyebrow: 'WELCOME HOME',
          summary: `Home: ${scene}`,
          headline: 'Welcome Home',
          detail: `${scene} - ${envLine}`,
          secondary: ha?.unreadHomeNote
            ? sanitizeContextCardText(ha.unreadHomeNote)
            : 'Tap R1 to trigger smart-home scene',
          footer: 'TAP: CHILL SCENE | HOLD: DISMISS',
        },
        overlay: {
          eyebrow: 'HOME ARRIVAL',
          headline: 'Welcome Home',
          detail: `Scene: ${scene}`,
          bodyLines: [envLine],
          accentStyle: 'calm',
        },
        behavior: {
          notifyTitle: 'Welcome Home',
          notifyDescription: `Tap R1 to run ${scene} (${envLine}).`,
          meta: { scene },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'RELAXING_HOME',
        place: {
          currentPlaceCategory: 'HOME',
          currentPlaceLabel: 'Home',
          placeDwellMs: 90_000,
        },
      }),
      signals: {
        homeArrival: {
          arrivedAtMs: nowMs - 45_000,
          recommendedScene: 'Chill Evening',
          thermostatC: 21,
          lightsLabel: 'Living Room 35%',
        },
      },
    }),
  },

  // 17. focus_shield (P2_TIMELY_CONTEXT)
  {
    id: 'focus_shield',
    title: 'Focus Shield',
    description: 'Deep work flow protection displaying elapsed focus block and held alerts.',
    tier: 'P2_TIMELY_CONTEXT',
    sprite: CONTEXT_CARD_SPRITES.focus_shield,
    defaultBehavior: {
      tapLabel: 'PEEK HELD',
      holdLabel: 'EXTEND',
      tapCommand: 'peek_held_alerts',
      holdCommand: 'extend_focus',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: [
      'SLEEPING',
      'DRIVING',
      'WORKOUT',
      'SOCIAL_OUTING',
      'COMMUTING_WALK',
      'COMMUTING_TRANSIT',
    ],
    evaluate: ({ worldState: ws, signals }) => {
      const focused =
        ws.dominantSituation === 'DEEP_WORK' || ws.etiquetteAndSafety.isFocusModeActive;
      if (!focused) return null;

      const focusName = sanitizeContextCardText(
        ws.etiquetteAndSafety.focusModeName || 'Deep Work',
      );
      const held = Math.max(0, Math.round(signals.heldAlertCount ?? 0));
      const dwellMin = Math.max(1, Math.round(ws.situationDwellMs / 60_000));
      const heldShort = held === 0 ? '0 held' : `${held} held`;
      const heldDetail =
        held === 0
          ? 'All non-urgent pings shielded'
          : `${held} notification${held === 1 ? '' : 's'} held silently`;
      const rawScore = held > 0 ? 0.79 : 0.72;

      return {
        rawScore,
        reason: `Focus Shield active (${focusName}, ${heldShort})`,
        widget: {
          eyebrow: 'FOCUS SHIELD',
          summary: `${focusName} - ${heldShort}`,
          headline: `${focusName} Active`,
          detail: heldDetail,
          secondary: `${dwellMin}m flow${ws.continuity.activeHostName ? ` on ${ws.continuity.activeHostName}` : ''}`,
          footer: 'TAP: PEEK HELD | HOLD: EXTEND',
        },
        overlay: {
          eyebrow: 'FOCUS SHIELD',
          headline: `${focusName} (${dwellMin}m)`,
          detail: heldDetail,
          bodyLines: ['Urgent alerts still break through'],
          accentStyle: 'calm',
        },
        behavior: {
          notifyTitle: `Focus Shield: ${focusName}`,
          notifyDescription: heldDetail,
          meta: { focusName, heldAlertCount: held, dwellMin },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'DEEP_WORK',
        situationDwellMs: 42 * 60_000,
        etiquetteAndSafety: { isFocusModeActive: true, focusModeName: 'Deep Work' },
      }),
      signals: { heldAlertCount: 4 },
    }),
  },

  // 18. hydration_posture (P3_AMBIENT_STATUS)
  {
    id: 'hydration_posture',
    title: 'Hydration & Posture',
    description: 'Gentle micro-break reminder after >75 minutes of continuous desk sitting.',
    tier: 'P3_AMBIENT_STATUS',
    sprite: CONTEXT_CARD_SPRITES.hydration_posture,
    defaultBehavior: {
      tapLabel: 'DONE',
      holdLabel: 'SNOOZE 30M',
      tapCommand: 'mark_break_done',
      holdCommand: 'snooze_30m',
      notifyUrgency: 'low',
      notifyCooldownMs: 45 * 60_000,
    },
    suppressedSituations: [
      'SLEEPING',
      'DRIVING',
      'WORKOUT',
      'IN_CONVERSATION',
      'IN_MEETING',
      'SOCIAL_OUTING',
      'COMMUTING_WALK',
      'COMMUTING_TRANSIT',
    ],
    evaluate: ({ worldState: ws, signals }) => {
      const deskMinutes =
        signals.deskStretchMinutes !== undefined && signals.deskStretchMinutes !== null
          ? Math.round(signals.deskStretchMinutes)
          : ws.continuity.atDeskActive
            ? Math.round(ws.situationDwellMs / 60_000)
            : 0;
      if (deskMinutes <= 75) return null;

      const rawScore = clamp(0.68 + (deskMinutes - 75) / 150, 0.68, 0.9);

      return {
        rawScore,
        reason: `Continuous desk sitting streak (${deskMinutes}m > 75m)`,
        widget: {
          eyebrow: 'MICRO-BREAK',
          summary: `Desk ${deskMinutes}m - Stretch`,
          headline: `${deskMinutes}m at Desk`,
          detail: 'Stand up, roll shoulders & drink water',
          secondary: '2-minute reset refreshes focus',
          footer: 'TAP: DONE | HOLD: SNOOZE 30M',
        },
        overlay: {
          eyebrow: 'HYDRATION & POSTURE',
          headline: `${deskMinutes}m Sitting Streak`,
          detail: 'Drink water & stretch posture',
          bodyLines: ['Take a quick 2-min standing break'],
          accentStyle: 'calm',
        },
        behavior: {
          notifyTitle: 'Time for a quick stretch',
          notifyDescription: `${deskMinutes} minutes at desk - grab water and relax your neck.`,
          meta: { deskStretchMinutes: deskMinutes },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'TRANSITIONING',
        continuity: { atDeskActive: true, activeHostName: 'MacBook Pro' },
      }),
      signals: { deskStretchMinutes: 92 },
    }),
  },

  // 19. social_venue (P3_AMBIENT_STATUS)
  {
    id: 'social_venue',
    title: 'Social Venue Quiet',
    description: 'Quiet etiquette shield at restaurants, cafes, or social outings.',
    tier: 'P3_AMBIENT_STATUS',
    sprite: CONTEXT_CARD_SPRITES.social_venue,
    defaultBehavior: {
      tapLabel: 'PEEK HELD',
      holdLabel: 'UNMUTE',
      tapCommand: 'peek_held_alerts',
      holdCommand: 'unmute_social',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: [
      'SLEEPING',
      'DRIVING',
      'WORKOUT',
      'DEEP_WORK',
      'IN_MEETING',
      'COMMUTING_WALK',
      'COMMUTING_TRANSIT',
    ],
    evaluate: ({ worldState: ws, signals }) => {
      // Only activate Quiet Mode when explicitly at a social venue/outing — never lock out
      // the user's dashboard/news/music just because a background mic or desk conversation happened!
      const activeSocial =
        ws.dominantSituation === 'SOCIAL_OUTING' ||
        Boolean(signals.isSocialVenue) ||
        Boolean(signals.socialVenueName);
      if (!activeSocial) return null;

      const venue = sanitizeContextCardText(
        signals.socialVenueName || ws.place.currentPlaceLabel || 'Social Outing',
      );
      const held = Math.max(0, Math.round(signals.heldAlertCount ?? 0));
      const detail =
        held > 0
          ? `${held} alert${held === 1 ? '' : 's'} held quietly`
          : 'Etiquette mode - pings muted';

      return {
        rawScore: 0.78,
        reason: `Quiet social etiquette mode at ${venue}`,
        widget: {
          eyebrow: 'QUIET MODE',
          summary: `${venue} - Quiet`,
          headline: venue,
          detail,
          secondary: 'Only critical alerts break through',
          footer: 'TAP: PEEK HELD | HOLD: UNMUTE',
        },
        overlay: {
          eyebrow: 'SOCIAL ETIQUETTE',
          headline: venue,
          detail,
          bodyLines: ['Enjoy the company - HUD stays calm'],
          accentStyle: 'calm',
        },
        behavior: {
          notifyTitle: `Quiet Mode: ${venue}`,
          notifyDescription: detail,
          meta: { venue, heldAlertCount: held },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'SOCIAL_OUTING',
        place: { currentPlaceCategory: 'FREQUENT_SPOT', currentPlaceLabel: 'Nopa Bistro' },
      }),
      signals: { isSocialVenue: true, socialVenueName: 'Nopa Bistro', heldAlertCount: 2 },
    }),
  },

  // 20. voice_cursor (P3_AMBIENT_STATUS — always-ready fallback)
  {
    id: 'voice_cursor',
    title: 'Voice Cursor',
    description: 'Always-ready fallback: G2 4-mic voice dictation directly to Mac/PC cursor.',
    tier: 'P3_AMBIENT_STATUS',
    sprite: CONTEXT_CARD_SPRITES.voice_cursor,
    defaultBehavior: {
      tapLabel: 'SPEAK',
      holdLabel: 'CLIPBOARD',
      tapCommand: 'start_voice_cursor',
      holdCommand: 'dictate_clipboard',
      notifyUrgency: 'none',
      notifyCooldownMs: 0,
    },
    suppressedSituations: [],
    evaluate: ({ worldState: ws }) => {
      const host = sanitizeContextCardText(ws.continuity.activeHostName || 'Host');
      const atDesk = ws.continuity.atDeskActive && Boolean(ws.continuity.activeHostName);
      const rawScore = atDesk ? 0.42 : 0.35;
      const g2Bat = Math.round(ws.hardware.glassesBatteryPct);

      return {
        rawScore,
        reason: `Voice dictation ready for ${host}`,
        widget: {
          eyebrow: 'VOICE CURSOR',
          summary: `${host} Ready`,
          headline: `Dictate to ${host}`,
          detail: '4-mic G2 voice directly to cursor',
          secondary: `G2 ${g2Bat}% - Tap R1 to speak`,
          footer: 'TAP: SPEAK | HOLD: CLIPBOARD',
        },
        overlay: {
          eyebrow: 'VOICE CURSOR',
          headline: `Dictate to ${host}`,
          detail: '4-mic beamforming armed',
          bodyLines: [
            'Tap R1 to stream voice to cursor',
            'Hold R1 to dictate to clipboard',
          ],
          accentStyle: 'ambient',
        },
        behavior: {
          notifyTitle: 'Voice Cursor Ready',
          notifyDescription: `Ready to dictate into ${host}.`,
          meta: { hostId: ws.continuity.activeHostId, hostName: host },
        },
      };
    },
    createSampleScenario: (nowMs) => ({
      worldState: createSampleWorldState(nowMs, {
        dominantSituation: 'TRANSITIONING',
        continuity: { activeHostId: 'mac_studio', activeHostName: 'MacBook Pro', atDeskActive: false },
      }),
      signals: {},
    }),
  },
];

const CARD_DEFINITION_MAP = new Map<ContextCardId, ContextCardDefinition>(
  CONTEXT_CARD_CATALOG.map((def) => [def.id, def]),
);

export function getContextCardDefinition(cardId: ContextCardId): ContextCardDefinition {
  const def = CARD_DEFINITION_MAP.get(cardId);
  if (!def) {
    throw new Error(`Unknown context card id: ${cardId}`);
  }
  return def;
}

// ============================================================================
// Unified Context Card Selector Engine
// ============================================================================

export interface ContextCardSelectorOptions {
  /** Minimum score advantage required for a same-tier challenger during dwell window (default 0.12). */
  hysteresisMargin?: number;
  /** Dwell window during which close-scoring same-tier challengers are held off (default 15000ms). */
  hysteresisDwellMs?: number;
  /** Automatically record per-card notification cooldown when emit succeeds (default true). */
  autoRecordNotification?: boolean;
}

export class ContextCardSelectorEngine {
  private readonly hysteresisMargin: number;
  private readonly hysteresisDwellMs: number;
  private readonly autoRecordNotification: boolean;

  private activeCardId: ContextCardId | null = null;
  private lastSwitchAtMs = 0;
  private readonly lastNotifiedAtMs = new Map<ContextCardId, number>();

  constructor(options: ContextCardSelectorOptions = {}) {
    this.hysteresisMargin = options.hysteresisMargin ?? 0.12;
    this.hysteresisDwellMs = options.hysteresisDwellMs ?? 15_000;
    this.autoRecordNotification = options.autoRecordNotification ?? true;
  }

  /** Resets anti-thrash hysteresis state and notification cooldown history. */
  reset(): void {
    this.activeCardId = null;
    this.lastSwitchAtMs = 0;
    this.lastNotifiedAtMs.clear();
  }

  /** Manually records a notification emission timestamp for cooldown tracking. */
  recordNotificationSent(cardId: ContextCardId, nowMs: number): void {
    this.lastNotifiedAtMs.set(cardId, nowMs);
  }

  /** Returns the current anti-thrash dwell state for observability & testing. */
  getHysteresisState(): { activeCardId: ContextCardId | null; lastSwitchAtMs: number } {
    return {
      activeCardId: this.activeCardId,
      lastSwitchAtMs: this.lastSwitchAtMs,
    };
  }

  /**
   * Evaluates all 20 cards against WorldState + RuntimeSignals, applies situation suppression,
   * user/bandit weights, tier dominance, anti-thrash dwell hysteresis, and I(t) notification gating.
   */
  select(params: ContextCardSelectionParams): ContextCardSelectionResult {
    const ws = params.worldState;
    const signals = params.signals ?? {};
    const nowMs = params.nowMs ?? ws.timestampMs;
    const suppressedIds = params.suppressedIds;
    const userWeights = params.userWeights;

    const evaluated: EvaluatedContextCard[] = [];
    const suppressedCards: Array<{ id: ContextCardId; reason: string }> = [];

    for (const def of CONTEXT_CARD_CATALOG) {
      if (suppressedIds?.has(def.id)) {
        suppressedCards.push({ id: def.id, reason: 'USER_SUPPRESSED' });
        continue;
      }

      if (def.suppressedSituations.includes(ws.dominantSituation)) {
        suppressedCards.push({
          id: def.id,
          reason: `SITUATION_SUPPRESSED:${ws.dominantSituation}`,
        });
        continue;
      }

      const match = def.evaluate({ worldState: ws, signals, nowMs });
      if (!match) continue;

      evaluated.push(this.materializeCard(def, match, userWeights?.[def.id]));
    }

    // Guarantee a safe fallback even if caller suppressed voice_cursor and nothing else triggered
    if (evaluated.length === 0) {
      const fallbackDef = getContextCardDefinition('voice_cursor');
      const fallbackMatch = fallbackDef.evaluate({ worldState: ws, signals, nowMs })!;
      evaluated.push(
        this.materializeCard(
          fallbackDef,
          { ...fallbackMatch, reason: 'Fallback ready card' },
          userWeights?.voice_cursor,
        ),
      );
    }

    // Rank by score descending, deterministic catalog order on exact ties
    evaluated.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return ALL_CONTEXT_CARD_IDS.indexOf(a.id) - ALL_CONTEXT_CARD_IDS.indexOf(b.id);
    });

    // Anti-thrash dwell hysteresis
    let winner = evaluated[0]!;
    let hysteresisHeld = false;

    if (this.activeCardId !== null && winner.id !== this.activeCardId) {
      const incumbent = evaluated.find((c) => c.id === this.activeCardId);
      const withinDwell = nowMs - this.lastSwitchAtMs < this.hysteresisDwellMs;

      if (incumbent && withinDwell) {
        const higherTier = winner.tierRank > incumbent.tierRank;
        const marginBeat = winner.score - incumbent.score >= this.hysteresisMargin;

        if (!higherTier && !marginBeat) {
          winner = incumbent;
          hysteresisHeld = true;
        }
      }
    }

    if (this.activeCardId !== winner.id) {
      this.activeCardId = winner.id;
      this.lastSwitchAtMs = nowMs;
    }

    // I(t) notification gating + per-card cooldown check
    const urgency = winner.behavior.notifyUrgency;
    const interruptibility = evaluateCardNotificationGate(ws, urgency);
    let notifyCandidate: ContextCardNotifyCandidate | null = null;

    if (urgency !== 'none' && interruptibility.allowNotify) {
      const lastNotified = this.lastNotifiedAtMs.get(winner.id);
      const cooldownMs = winner.behavior.notifyCooldownMs;
      const cooldownElapsed =
        lastNotified === undefined || nowMs - lastNotified >= cooldownMs;

      if (cooldownElapsed) {
        notifyCandidate = {
          cardId: winner.id,
          dedupeId: `ctx_${winner.id}_${Math.floor(nowMs / Math.max(1000, cooldownMs || 1000))}`,
          urgency,
          title: winner.behavior.notifyTitle,
          description: winner.behavior.notifyDescription,
          interruptibility: interruptibility.score,
          reason: interruptibility.reason,
          emittedAtMs: nowMs,
        };
        if (this.autoRecordNotification) {
          this.lastNotifiedAtMs.set(winner.id, nowMs);
        }
      }
    }

    return {
      winner,
      rankedDeck: evaluated,
      notifyCandidate,
      interruptibility,
      hysteresisHeld,
      suppressedCards,
      evaluatedAtMs: nowMs,
    };
  }

  /**
   * Produces a realistic, crisp, fully formatted EvaluatedContextCard for any of the 20 cards.
   * Ideal for live gallery previews, design inspection, and evaluation harnesses.
   */
  buildSampleCard(
    cardId: ContextCardId,
    nowMs = Date.UTC(2026, 11, 16, 15, 0, 0),
  ): EvaluatedContextCard {
    const def = getContextCardDefinition(cardId);
    const scenario = def.createSampleScenario(nowMs);
    const match = def.evaluate({
      worldState: scenario.worldState,
      signals: scenario.signals,
      nowMs,
    });
    if (!match) {
      throw new Error(`Sample scenario for card "${cardId}" did not match its own evaluator`);
    }
    return this.materializeCard(def, match, 1.0);
  }

  private materializeCard(
    def: ContextCardDefinition,
    match: ContextCardEvalMatch,
    userWeight?: number,
  ): EvaluatedContextCard {
    const tierRank = CONTEXT_CARD_TIER_RANK[def.tier];
    const rawScore = clamp(match.rawScore, 0.01, 0.99);
    const weight = clamp(userWeight ?? 1.0, 0.2, 2.0);
    // Keep weighted score strictly within tier band [tierRank + 0.01, tierRank + 0.99]
    const withinTier = clamp(rawScore * weight, 0.01, 0.99);
    const score = Number((tierRank + withinTier).toFixed(4));

    const widget = formatWidgetPayload(match.widget);
    const overlay = formatOverlayPayload({
      ...match.overlay,
      tapLabel: match.overlay.tapLabel ?? def.defaultBehavior.tapLabel,
      holdLabel: match.overlay.holdLabel ?? def.defaultBehavior.holdLabel,
    });

    const notifyTitle = truncateContextCardUtf8(
      match.behavior?.notifyTitle ?? widget.headline,
      100,
    );
    const notifyDescription = truncateContextCardUtf8(
      match.behavior?.notifyDescription ?? widget.detail,
      1000,
    );

    const behavior: ContextCardBehaviorPayload = {
      tapCommand: match.behavior?.tapCommand ?? def.defaultBehavior.tapCommand,
      holdCommand: match.behavior?.holdCommand ?? def.defaultBehavior.holdCommand,
      ...(match.behavior?.quickActionCommand ?? def.defaultBehavior.quickActionCommand
        ? {
            quickActionCommand:
              match.behavior?.quickActionCommand ?? def.defaultBehavior.quickActionCommand,
          }
        : {}),
      notifyUrgency: match.behavior?.notifyUrgency ?? def.defaultBehavior.notifyUrgency,
      notifyCooldownMs: match.behavior?.notifyCooldownMs ?? def.defaultBehavior.notifyCooldownMs,
      notifyTitle,
      notifyDescription,
      ...(match.behavior?.meta ? { meta: match.behavior.meta } : {}),
    };

    return {
      id: def.id,
      title: def.title,
      tier: def.tier,
      score,
      rawScore: Number(rawScore.toFixed(4)),
      tierRank,
      reason: sanitizeContextCardText(match.reason),
      sprite: def.sprite,
      usesAlbumArt: Boolean(match.usesAlbumArt),
      widget,
      overlay,
      behavior,
    };
  }
}
