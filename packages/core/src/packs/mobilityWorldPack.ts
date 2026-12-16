// @contextos/core — Pack 4: Mobility, Travel & World Context Cards (#41–50)
// Self-contained card pack for Even Realities G2 / Even Hub 2.5.0 Widget + Action Overlay.

import type { SituationState, WorldState } from '../types.js';

export type MobilityWorldCardId =
  | 'rideshare_arriving'
  | 'boarding_pass_gate_change'
  | 'traffic_delay'
  | 'ev_charge_complete'
  | 'uv_air_quality'
  | 'sunset_golden_hour'
  | 'currency_travel'
  | 'hotel_checkin'
  | 'breaking_news_brief'
  | 'podcast_chapter';

export type PackCardTier =
  | 'P0_URGENT'
  | 'P1_ACTIVE_ACTION'
  | 'P2_TIMELY_CONTEXT'
  | 'P3_AMBIENT_STATUS';

export type PackAccentStyle = 'urgent' | 'active' | 'ambient';

export type PackNotifyUrgency = 'critical' | 'high' | 'normal' | 'low' | 'none';

export interface PackEvalContext {
  worldState: WorldState;
  events: Record<string, Record<string, unknown>>;
  nowMs: number;
}

export interface PackWidgetPayload {
  eyebrow: string;
  summary: string;
  headline: string;
  detail: string;
  secondary: string;
  footer: string;
}

export interface PackOverlayPayload {
  eyebrow: string;
  headline: string;
  detail: string;
  bodyLines: [string, string];
  tapLabel: string;
  holdLabel: string;
  progressRatio?: number;
}

export interface PackBehaviorPayload {
  tapCommand: string;
  holdCommand: string;
  notifyUrgency: PackNotifyUrgency;
  notifyCooldownMs: number;
  notifyTitle: string;
  notifyDescription: string;
}

export interface PackEvaluatedCard {
  widget: PackWidgetPayload;
  overlay: PackOverlayPayload;
  behavior: PackBehaviorPayload;
}

export interface PackCardSpec {
  id: MobilityWorldCardId;
  domain: 'mobility_world';
  name: string;
  description: string;
  tier: PackCardTier;
  accentStyle: PackAccentStyle;
  sprite: readonly string[];
  notifyUrgency: PackNotifyUrgency;
  notifyCooldownMs: number;
  intakeKeywords: readonly string[];
  evaluate: (ctx: PackEvalContext) => PackEvaluatedCard | null;
  sampleEvent: () => Record<string, unknown>;
}

// ============================================================================
// Pure ASCII / LVGL-Safe Text & Event Helpers
// ============================================================================

const ASCII_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u2018\u2019\u201A\u201B]/g, "'"],
  [/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"'],
  [/[\u2013\u2014\u2212]/g, '-'],
  [/\u2026/g, '...'],
  [/[\u2022\u00B7]/g, '|'],
  [/[\u2192\u279C\u27A1\u21D2]/g, '->'],
  [/[\u2190\u2B05\u21D0]/g, '<-'],
  [/\u00B0/g, ''],
  [/\u20AC/g, 'EUR '],
  [/\u00A3/g, 'GBP '],
  [/\u00A5/g, 'JPY '],
  [/\u20A9/g, 'KRW '],
  [/\u20B9/g, 'INR '],
  [/\u00A0/g, ' '],
];

function sanitizeAscii(raw: string): string {
  let text = raw;
  for (const [pattern, replacement] of ASCII_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += text[i]!;
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function capAsciiBytes(raw: string, maxBytes: number): string {
  const clean = sanitizeAscii(raw);
  if (maxBytes <= 0) return '';
  if (utf8Length(clean) <= maxBytes) return clean;
  if (maxBytes <= 3) return clean.slice(0, maxBytes);
  const budget = maxBytes - 3;
  let out = '';
  let used = 0;
  for (const ch of clean) {
    const len = utf8Length(ch);
    if (used + len > budget) break;
    out += ch;
    used += len;
  }
  return `${out.trimEnd()}...`;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function readStr(
  ev: Record<string, unknown>,
  keys: readonly string[],
  fallback = '',
): string {
  for (const key of keys) {
    const val = ev[key];
    if (typeof val === 'string') {
      const clean = sanitizeAscii(val);
      if (clean.length > 0) return clean;
    }
  }
  return sanitizeAscii(fallback);
}

function readNum(
  ev: Record<string, unknown>,
  keys: readonly string[],
): number | null {
  for (const key of keys) {
    const val = ev[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function readBool(
  ev: Record<string, unknown>,
  keys: readonly string[],
): boolean | null {
  for (const key of keys) {
    const val = ev[key];
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return true;
      if (lower === 'false' || lower === '0' || lower === 'no') return false;
    }
  }
  return null;
}

function readTimestampMs(ev: Record<string, unknown>): number | null {
  return readNum(ev, ['timestampMs', 'observedAtMs', 'receivedAtMs', 'updatedAtMs', 'createdAtMs']);
}

function isEventActive(
  ev: Record<string, unknown> | undefined,
  nowMs: number,
  defaultTtlMs: number,
): ev is Record<string, unknown> {
  if (!ev || typeof ev !== 'object') return false;
  if (
    readBool(ev, ['active']) === false ||
    readBool(ev, ['dismissed', 'acked', 'acknowledged', 'resolved', 'snoozed']) === true
  ) {
    return false;
  }
  const snoozeUntilMs = readNum(ev, ['snoozeUntilMs', 'snoozedUntilMs', 'mutedUntilMs']);
  if (snoozeUntilMs !== null && nowMs < snoozeUntilMs) return false;
  const expiresAtMs = readNum(ev, ['expiresAtMs']);
  if (expiresAtMs !== null && nowMs > expiresAtMs) return false;
  const ts = readTimestampMs(ev);
  if (ts !== null && nowMs > ts && nowMs - ts > defaultTtlMs) return false;
  return true;
}

function extractFirstNumber(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  if (!m || !m[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function formatClockDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatAgeLabel(publishedAtMs: number | null, nowMs: number): string {
  if (publishedAtMs === null || nowMs < publishedAtMs) return 'Live';
  const diffMin = Math.floor((nowMs - publishedAtMs) / 60_000);
  if (diffMin < 2) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatLocalTimeFromMs(tsMs: number): string {
  const d = new Date(tsMs);
  const h24 = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${mins} ${ampm}`;
}

const OUTDOOR_SITUATIONS: ReadonlySet<SituationState> = new Set<SituationState>([
  'COMMUTING_WALK',
  'COMMUTING_TRANSIT',
  'ERRAND_WALK',
  'WORKOUT',
  'SOCIAL_OUTING',
  'TRAVELING_NEW_CITY',
  'TRANSITIONING',
]);

function isUserOutdoors(ws: WorldState): boolean {
  if (ws.motion.outdoorWalkActive) return true;
  if (ws.motion.cadenceStepsPerSec >= 0.8) return true;
  if (OUTDOOR_SITUATIONS.has(ws.dominantSituation)) {
    // Still treat indoor gym/cafe/work/home anchors as indoors unless actively walking outside
    const cat = ws.place.currentPlaceCategory;
    if (cat === 'HOME' || cat === 'WORK' || cat === 'GYM' || cat === 'CAFE') {
      return ws.place.walkedDistanceFromAnchorM >= 60;
    }
    return true;
  }
  return false;
}

function isCalmForAmbientNews(ws: WorldState): boolean {
  const es = ws.etiquetteAndSafety;
  if (
    es.isSpeakingOrInConversation ||
    es.isOnPhoneCall ||
    es.isCrossingStreet ||
    es.isDrivingSafetyLock ||
    es.isCinemaMode ||
    ws.calendar.inActiveMeeting
  ) {
    return false;
  }
  if (
    ws.dominantSituation === 'SLEEPING' ||
    ws.dominantSituation === 'IN_MEETING' ||
    ws.dominantSituation === 'IN_CONVERSATION' ||
    ws.dominantSituation === 'DRIVING'
  ) {
    return false;
  }
  if (ws.dominantSituation === 'DEEP_WORK' && ws.interruptibilityScore < 0.45) {
    return false;
  }
  return true;
}

function makeWidget(input: {
  eyebrow: string;
  summary: string;
  headline: string;
  detail: string;
  secondary: string;
  footer: string;
}): PackWidgetPayload {
  return {
    eyebrow: capAsciiBytes(input.eyebrow, 32),
    summary: capAsciiBytes(input.summary, 32),
    headline: capAsciiBytes(input.headline, 64),
    detail: capAsciiBytes(input.detail, 96),
    secondary: capAsciiBytes(input.secondary, 84),
    footer: capAsciiBytes(input.footer, 64),
  };
}

function makeOverlay(input: {
  eyebrow: string;
  headline: string;
  detail: string;
  bodyLines: [string, string];
  tapLabel: string;
  holdLabel: string;
  progressRatio?: number;
}): PackOverlayPayload {
  const payload: PackOverlayPayload = {
    eyebrow: capAsciiBytes(input.eyebrow, 32),
    headline: capAsciiBytes(input.headline, 44),
    detail: capAsciiBytes(input.detail, 60),
    bodyLines: [
      capAsciiBytes(input.bodyLines[0], 60),
      capAsciiBytes(input.bodyLines[1], 60),
    ],
    tapLabel: capAsciiBytes(input.tapLabel, 18),
    holdLabel: capAsciiBytes(input.holdLabel, 18),
  };
  if (typeof input.progressRatio === 'number' && Number.isFinite(input.progressRatio)) {
    payload.progressRatio = clamp01(input.progressRatio);
  }
  return payload;
}

function makeBehavior(input: {
  tapCommand: string;
  holdCommand: string;
  notifyUrgency: PackNotifyUrgency;
  notifyCooldownMs: number;
  notifyTitle: string;
  notifyDescription: string;
}): PackBehaviorPayload {
  return {
    tapCommand: sanitizeAscii(input.tapCommand),
    holdCommand: sanitizeAscii(input.holdCommand),
    notifyUrgency: input.notifyUrgency,
    notifyCooldownMs: input.notifyCooldownMs,
    notifyTitle: capAsciiBytes(input.notifyTitle, 48),
    notifyDescription: capAsciiBytes(input.notifyDescription, 120),
  };
}

// ============================================================================
// Crisp 11x11 Pixel-Art Sprites (# = bright, + = mid, . = off)
// ============================================================================

// #41 Rideshare car (front view with roof light, windshield, headlights & tires)
const SPRITE_RIDESHARE_ARRIVING: readonly string[] = [
  '...........',
  '....+++....',
  '..#######..',
  '.#+++++++#.',
  '.#+++++++#.',
  '###########',
  '##+++++++##',
  '###########',
  '.##.....##.',
  '.##.....##.',
  '...........',
] as const;

// #42 Airplane (top-down jetliner silhouette with swept wings & contrail)
const SPRITE_BOARDING_PASS_GATE_CHANGE: readonly string[] = [
  '.....#.....',
  '....###....',
  '....###....',
  '...#####...',
  '.#########.',
  '###########',
  '+...###...+',
  '....###....',
  '..#######..',
  '..+..#..+..',
  '.....+.....',
] as const;

// #43 Traffic signal (bright top red stop light, dim amber & green lenses, visors)
const SPRITE_TRAFFIC_DELAY: readonly string[] = [
  '...#####...',
  '..#.....#..',
  '.+#.###.#+.',
  '..#.###.#..',
  '..#.....#..',
  '.+#.+++.#+.',
  '..#.....#..',
  '.+#.+++.#+.',
  '..#.....#..',
  '...#####...',
  '.....+.....',
] as const;

// #44 EV battery & bright lightning bolt
const SPRITE_EV_CHARGE_COMPLETE: readonly string[] = [
  '...+++++...',
  '.+++++++++.',
  '.+....#..+.',
  '.+...##..+.',
  '.+..##...+.',
  '.+.#####.+.',
  '.+...##..+.',
  '.+..##...+.',
  '.+..#....+.',
  '.+++++++++.',
  '...........',
] as const;

// #45 Radiant UV sun disc with cardinal & diagonal rays
const SPRITE_UV_AIR_QUALITY: readonly string[] = [
  '.....#.....',
  '.+...#...+.',
  '..+.....+..',
  '....###....',
  '...#####...',
  '##.#####.##',
  '...#####...',
  '....###....',
  '..+.....+..',
  '.+...#...+.',
  '.....#.....',
] as const;

// #46 Setting half-sun over horizon with golden water shimmer
const SPRITE_SUNSET_GOLDEN_HOUR: readonly string[] = [
  '.....+.....',
  '.+...+...+.',
  '...........',
  '....###....',
  '...#####...',
  '..#######..',
  '###########',
  '...........',
  '..+++++++..',
  '...+++++...',
  '....+++....',
] as const;

// #47 Travel currency coin with bright $ emblem
const SPRITE_CURRENCY_TRAVEL: readonly string[] = [
  '...........',
  '...+++++...',
  '.++..#..++.',
  '.+..###..+.',
  '.+.#.#...+.',
  '.+..###..+.',
  '.+...#.#.+.',
  '.+..###..+.',
  '.++..#..++.',
  '...+++++...',
  '...........',
] as const;

// #48 Hotel building with rooftop marquee, lit windows & lobby entrance
const SPRITE_HOTEL_CHECKIN: readonly string[] = [
  '...+++++...',
  '.#########.',
  '.#.......#.',
  '.#.+.+.+.#.',
  '.#.......#.',
  '.#.+.+.+.#.',
  '.#.......#.',
  '.#..###..#.',
  '.#..#.#..#.',
  '.#..#.#..#.',
  '###########',
] as const;

// #49 Folded newspaper with masthead, lead photo & article columns
const SPRITE_BREAKING_NEWS_BRIEF: readonly string[] = [
  '#########..',
  '#.......#+.',
  '#.#####.#+.',
  '#.......#+.',
  '#.##.++.#+.',
  '#.##.++.#+.',
  '#.......#+.',
  '#.+++++.#+.',
  '#.......#+.',
  '#########+.',
  '.+++++++++.',
] as const;

// #50 Podcast studio microphone with twin broadcast arcs
const SPRITE_PODCAST_CHAPTER: readonly string[] = [
  '..+.....+..',
  '.+.......+.',
  '+.+.###.+.+',
  '+.+.###.+.+',
  '+.+.###.+.+',
  '.+..###..+.',
  '..+..#..+..',
  '.....#.....',
  '....###....',
  '...#####...',
  '...........',
] as const;

// ============================================================================
// Card Evaluators (#41–50)
// ============================================================================

const CARD_RIDESHARE_ARRIVING: PackCardSpec = {
  id: 'rideshare_arriving',
  domain: 'mobility_world',
  name: 'Rideshare Arriving',
  description: 'Uber, Lyft, or DiDi driver arriving with license plate, vehicle model, and live ETA.',
  tier: 'P0_URGENT',
  accentStyle: 'urgent',
  sprite: SPRITE_RIDESHARE_ARRIVING,
  notifyUrgency: 'critical',
  notifyCooldownMs: 45_000,
  intakeKeywords: [
    'uber',
    'lyft',
    'didi',
    'ola',
    'grab',
    'bolt',
    'waymo',
    'cabify',
    'rideshare',
    'ride share',
    'driver is arriving',
    'driver arriving',
    'arriving now',
    'your ride',
    'pickup',
    'license plate',
    'plate',
    'min away',
  ],
  sampleEvent: () => ({
    provider: 'Uber',
    driverName: 'Marcus',
    vehicle: 'White Prius',
    plate: '8XKJ412',
    etaMin: 2,
    pickupSpot: 'Market St Curb',
    pin: '4821',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.rideshare_arriving;
    if (!isEventActive(ev, nowMs, 15 * 60_000)) return null;

    const statusRaw = readStr(ev, ['status', 'state'], '').toLowerCase();
    if (statusRaw === 'completed' || statusRaw === 'canceled' || statusRaw === 'cancelled') {
      return null;
    }

    const rawText = readStr(ev, ['detail', 'body', 'message', 'text', 'title'], '');
    const appText = readStr(ev, ['provider', 'app', 'source'], '');
    const combined = `${appText} ${rawText}`.toLowerCase();

    const inferredProvider = combined.includes('lyft')
      ? 'Lyft'
      : combined.includes('didi')
        ? 'DiDi'
        : combined.includes('waymo')
          ? 'Waymo'
          : combined.includes('grab')
            ? 'Grab'
            : combined.includes('bolt')
              ? 'Bolt'
              : combined.includes('ola')
                ? 'Ola'
                : combined.includes('uber')
                  ? 'Uber'
                  : 'Rideshare';
    const provider = readStr(ev, ['provider'], inferredProvider);

    const etaSec = readNum(ev, ['etaSec', 'etaSeconds']);
    const etaFromField = readNum(ev, ['etaMin', 'etaMinutes', 'eta']);
    const etaFromText = extractFirstNumber(rawText, /\b(\d{1,2})\s*(?:min|mins|minute|minutes|m)\b/i);
    const etaMin =
      etaFromField !== null
        ? Math.max(0, Math.round(etaFromField))
        : etaSec !== null
          ? Math.max(0, Math.round(etaSec / 60))
          : etaFromText !== null
            ? Math.max(0, Math.round(etaFromText))
            : /here now|arrived|outside|at curb/i.test(rawText)
              ? 0
              : 2;

    if (etaMin > 15) return null;

    const plateMatch = rawText.match(/\b([A-Z0-9]{2,3}[-\s]?[A-Z0-9]{3,4})\b/);
    const plate = readStr(ev, ['plate', 'licensePlate', 'reg'], plateMatch?.[1] ?? 'CHECK APP').toUpperCase();
    const color = readStr(ev, ['vehicleColor', 'color'], '');
    const model = readStr(ev, ['vehicleModel', 'model'], '');
    const composedVehicle = [color, model].filter(Boolean).join(' ');
    const vehicle = readStr(ev, ['vehicle', 'car'], composedVehicle || `${provider} Car`);
    const driver = readStr(ev, ['driverName', 'driver', 'sender'], 'Driver');
    const pickupSpot = readStr(
      ev,
      ['pickupSpot', 'pickup', 'location'],
      worldState.place.currentPlaceLabel ?? 'Pickup Curb',
    );
    const pin = readStr(ev, ['pin', 'ridePin', 'verificationPin'], '');

    const etaTag = etaMin <= 0 ? 'HERE NOW' : etaMin === 1 ? '1 MIN' : `${etaMin} MIN`;
    const eyebrow = `RIDE | ${provider.toUpperCase()} ${etaTag}`;
    const summary = `${plate} | ${etaTag}`;
    const headline = `${vehicle} (${plate})`;
    const detail = etaMin <= 0 ? `${driver} waiting at curb` : `${driver} - ${etaMin}m away`;
    const secondary = pin ? `Pickup: ${pickupSpot} | PIN ${pin}` : `Pickup: ${pickupSpot}`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: DRIVER NOTE | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: `${provider.toUpperCase()} ARRIVING | ${etaTag}`,
        headline: `Plate ${plate}`,
        detail: `${vehicle} - ${driver}`,
        bodyLines: [
          `Pickup: ${pickupSpot}`,
          pin ? `Ride PIN: ${pin} - verify before boarding` : rawText || `Watch for ${vehicle} at curb`,
        ],
        tapLabel: 'DRIVER NOTE',
        holdLabel: 'DISMISS',
        progressRatio: clamp01(1 - etaMin / 10),
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:rideshare_driver_note',
        holdCommand: 'dismiss',
        notifyUrgency: 'critical',
        notifyCooldownMs: 45_000,
        notifyTitle: `${provider} ${etaTag} - ${plate}`,
        notifyDescription: `${vehicle} (${driver}) at ${pickupSpot}${pin ? ` | PIN ${pin}` : ''}`,
      }),
    };
  },
};

const CARD_BOARDING_PASS_GATE_CHANGE: PackCardSpec = {
  id: 'boarding_pass_gate_change',
  domain: 'mobility_world',
  name: 'Flight Gate & Delay',
  description: 'Urgent flight gate change, departure delay, or active boarding alert.',
  tier: 'P0_URGENT',
  accentStyle: 'urgent',
  sprite: SPRITE_BOARDING_PASS_GATE_CHANGE,
  notifyUrgency: 'critical',
  notifyCooldownMs: 60_000,
  intakeKeywords: [
    'gate change',
    'gate changed',
    'gate moved',
    'new gate',
    'boarding pass',
    'boarding now',
    'final call',
    'flight delayed',
    'flight delay',
    'departure delay',
    'terminal',
    'flighty',
    'tripit',
    'united',
    'delta',
    'american airlines',
    'qantas',
    'jetstar',
    'virgin',
    'ana',
    'jal',
    'emirates',
    'lufthansa',
    'british airways',
    'singapore airlines',
  ],
  sampleEvent: () => ({
    flightNumber: 'UA 837',
    airline: 'United',
    destination: 'Tokyo NRT',
    terminal: 'T3',
    oldGate: 'B14',
    newGate: 'C22',
    boardingInMin: 18,
    delayMin: 0,
    walkMin: 7,
    seat: '14A',
    zone: 'Group 2',
    status: 'GATE CHANGE',
  }),
  evaluate: ({ events, nowMs }) => {
    const ev = events.boarding_pass_gate_change;
    if (!isEventActive(ev, nowMs, 90 * 60_000)) return null;

    const rawText = readStr(ev, ['detail', 'body', 'message', 'text', 'title'], '');
    const flightMatch = rawText.match(/\b([A-Z]{2}\s?\d{2,4})\b/);
    const flight = readStr(ev, ['flightNumber', 'flight'], flightMatch?.[1] ?? 'FLIGHT');
    const airline = readStr(ev, ['airline', 'carrier'], '');
    const destination = readStr(ev, ['destination', 'dest', 'to'], '');
    const terminal = readStr(ev, ['terminal'], '');

    const arrowGateMatch = rawText.match(
      /\bgate(?:\s+(?:changed|moved))?\s+(?:from\s+)?([A-Z]?\d{1,3}[A-Z]?)\s*(?:to|->)\s*(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\b/i,
    );
    const singleGateMatch = rawText.match(/\bgate\s+([A-Z]?\d{1,3}[A-Z]?)\b/i);
    const oldGate = readStr(ev, ['oldGate', 'previousGate', 'fromGate'], arrowGateMatch?.[1] ?? '').toUpperCase();
    const newGate = readStr(
      ev,
      ['newGate', 'gate', 'toGate'],
      arrowGateMatch?.[2] ?? singleGateMatch?.[1] ?? 'TBD',
    ).toUpperCase();

    const delayFromText = /delay/i.test(rawText)
      ? extractFirstNumber(rawText, /\b(\d{1,3})\s*(?:min|mins|minute|minutes|m)\b/i)
      : null;
    const delayMin = Math.max(0, Math.round(readNum(ev, ['delayMin', 'delayedMin']) ?? delayFromText ?? 0));
    const boardingInMin = readNum(ev, ['boardingInMin', 'boardsInMin', 'departsInMin']);
    const walkMin = readNum(ev, ['walkMin', 'walkTimeMin']);
    const seat = readStr(ev, ['seat'], '');
    const zone = readStr(ev, ['zone', 'group', 'boardingGroup'], '');
    const statusRaw = readStr(ev, ['status'], '').toUpperCase();

    const gateChanged =
      (oldGate.length > 0 && newGate.length > 0 && oldGate !== newGate) ||
      /gate\s*(?:change|changed|moved)/i.test(`${statusRaw} ${rawText}`);
    const isFinalCall = /final\s*call|last\s*call/i.test(`${statusRaw} ${rawText}`);
    const isBoardingSoon = boardingInMin !== null && boardingInMin <= 45;
    const isDelayed = delayMin > 0 || /delay/i.test(`${statusRaw} ${rawText}`);

    if (!gateChanged && !isDelayed && !isBoardingSoon && !isFinalCall && !rawText) {
      return null;
    }

    const modeTag = gateChanged
      ? 'GATE CHANGE'
      : isFinalCall
        ? 'FINAL CALL'
        : isDelayed
          ? `DELAY +${delayMin || 15}M`
          : 'BOARDING';

    const eyebrow = `FLIGHT | ${modeTag}`;
    const summary = gateChanged && oldGate
      ? `${flight} ${oldGate}->${newGate}`
      : isDelayed && delayMin > 0
        ? `${flight} +${delayMin}m | G${newGate}`
        : `${flight} | Gate ${newGate}`;

    const headline = gateChanged && oldGate
      ? `${flight}: Gate ${oldGate} -> ${newGate}`
      : isDelayed && delayMin > 0
        ? `${flight} Delayed +${delayMin}m`
        : `${flight} Boarding Gate ${newGate}`;

    const detailParts: string[] = [];
    if (terminal) detailParts.push(terminal);
    detailParts.push(`Gate ${newGate}`);
    if (boardingInMin !== null) {
      const bm = Math.max(0, Math.round(boardingInMin));
      detailParts.push(bm <= 0 ? 'Boarding now' : `Boards ${bm}m`);
    }
    if (delayMin > 0) detailParts.push(`+${delayMin}m delay`);
    const detail = detailParts.join(' | ');

    const secParts: string[] = [];
    if (destination) secParts.push(`To ${destination}`);
    else if (airline) secParts.push(airline);
    if (seat) secParts.push(`Seat ${seat}`);
    if (walkMin !== null && walkMin > 0) secParts.push(`${Math.round(walkMin)}m walk`);
    const secondary = secParts.join(' | ') || rawText || 'Check updated departure screen';

    const bodyLine1 =
      walkMin !== null && walkMin > 0
        ? `Walk time: ~${Math.round(walkMin)} min to ${terminal ? `${terminal} ` : ''}Gate ${newGate}`
        : rawText || `Proceed to ${terminal ? `${terminal} ` : ''}Gate ${newGate}`;
    const bodyLine2 =
      seat || zone
        ? [seat ? `Seat ${seat}` : '', zone, destination ? `Dest ${destination}` : ''].filter(Boolean).join(' | ')
        : destination
          ? `Destination: ${destination}`
          : `Tap to open ${flight} boarding gate`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: NEW GATE | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: `${flight} | ${modeTag}`,
        headline: gateChanged && oldGate ? `Gate ${oldGate} -> ${newGate}` : `Gate ${newGate}`,
        detail,
        bodyLines: [bodyLine1, bodyLine2],
        tapLabel: 'NEW GATE',
        holdLabel: 'DISMISS',
        progressRatio: boardingInMin !== null ? clamp01(1 - boardingInMin / 60) : undefined,
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:flight_open_gate',
        holdCommand: 'dismiss',
        notifyUrgency: 'critical',
        notifyCooldownMs: 60_000,
        notifyTitle: gateChanged && oldGate ? `${flight} Gate ${oldGate} -> ${newGate}` : `${flight} ${modeTag}`,
        notifyDescription: `${detail}${destination ? ` (${destination})` : ''}`,
      }),
    };
  },
};

const CARD_TRAFFIC_DELAY: PackCardSpec = {
  id: 'traffic_delay',
  domain: 'mobility_world',
  name: 'Commute Traffic Delay',
  description: 'Heavy traffic or road incident slowing down your usual commute route.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_TRAFFIC_DELAY,
  notifyUrgency: 'high',
  notifyCooldownMs: 300_000,
  intakeKeywords: [
    'traffic',
    'heavy traffic',
    'congestion',
    'commute',
    'waze',
    'google maps',
    'apple maps',
    'accident',
    'crash',
    'incident ahead',
    'lane closed',
    'road closure',
    'slowdown',
    'faster route',
    'detour',
    'freeway',
    'highway',
  ],
  sampleEvent: () => ({
    routeName: 'US-101 North',
    destination: 'Studio HQ',
    delayMin: 18,
    normalMin: 22,
    currentEtaMin: 40,
    altRoute: 'I-280 North',
    altSavesMin: 11,
    altEtaMin: 29,
    cause: 'Incident near Exit 426',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.traffic_delay;
    if (!isEventActive(ev, nowMs, 30 * 60_000)) return null;

    const rawText = readStr(ev, ['detail', 'cause', 'body', 'message'], '');
    const delayFromField = readNum(ev, ['delayMin', 'delayMinutes', 'addedMin']);
    const delayFromText = extractFirstNumber(rawText, /\+?(\d{1,3})\s*(?:min|mins|minute|minutes|m)\b/i);
    const delayMin = Math.round(delayFromField ?? delayFromText ?? 10);

    // Ignore tiny < 5m traffic fluctuations unless an explicit incident/closure is reported
    if (delayMin < 5 && !/accident|crash|closure|blocked|standstill/i.test(rawText)) {
      return null;
    }

    const routeName = readStr(ev, ['routeName', 'route', 'corridor', 'road', 'title'], 'Usual Route');
    const predictedDest = worldState.place.predictedNextPlaces[0]?.label ?? '';
    const destination = readStr(ev, ['destination', 'dest', 'to'], predictedDest || 'Commute');

    const normalMin = readNum(ev, ['normalMin', 'usualMin', 'baselineMin']);
    const currentEtaField = readNum(ev, ['currentEtaMin', 'etaMin', 'totalMin']);
    const currentEtaMin =
      currentEtaField !== null
        ? Math.round(currentEtaField)
        : normalMin !== null
          ? Math.round(normalMin + delayMin)
          : null;

    const altRoute = readStr(ev, ['altRoute', 'alternateRoute', 'detour'], '');
    const altSavesMin = readNum(ev, ['altSavesMin', 'savesMin']);
    const altEtaField = readNum(ev, ['altEtaMin']);
    const altEtaMin =
      altEtaField !== null
        ? Math.round(altEtaField)
        : currentEtaMin !== null && altSavesMin !== null
          ? Math.max(1, Math.round(currentEtaMin - altSavesMin))
          : null;
    const cause = readStr(ev, ['cause', 'incident', 'detail', 'body'], 'Heavy congestion ahead');

    const eyebrow = `TRAFFIC | +${delayMin} MIN`;
    const summary = `${routeName} +${delayMin}m`;
    const headline = `+${delayMin}m Delay to ${destination}`;
    const detail =
      currentEtaMin !== null
        ? `${routeName}: ${currentEtaMin}m${normalMin !== null ? ` (usual ${Math.round(normalMin)}m)` : ''}`
        : `${routeName}: +${delayMin}m slower`;
    const secondary = altRoute
      ? `Alt: ${altRoute}${altSavesMin !== null ? ` saves ${Math.round(altSavesMin)}m` : ''}`
      : cause;

    const altLine = altRoute
      ? `Alt ${altRoute}${altEtaMin !== null ? ` (${altEtaMin}m)` : ''}${altSavesMin !== null ? ` saves ${Math.round(altSavesMin)}m` : ''}`
      : 'Tap to switch to fastest alternate route';

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: ALT ROUTE | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: `COMMUTE DELAY | +${delayMin}M`,
        headline: `${routeName} -> ${destination}`,
        detail: currentEtaMin !== null ? `ETA ${currentEtaMin}m (+${delayMin}m slower)` : `+${delayMin}m heavy traffic`,
        bodyLines: [cause, altLine],
        tapLabel: 'ALT ROUTE',
        holdLabel: 'DISMISS',
        progressRatio: clamp01(delayMin / Math.max(15, normalMin ?? 25)),
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:traffic_alt_route',
        holdCommand: 'dismiss',
        notifyUrgency: 'high',
        notifyCooldownMs: 300_000,
        notifyTitle: `Traffic +${delayMin}m on ${routeName}`,
        notifyDescription: altRoute ? altLine : `${cause} heading to ${destination}`,
      }),
    };
  },
};

const CARD_EV_CHARGE_COMPLETE: PackCardSpec = {
  id: 'ev_charge_complete',
  domain: 'mobility_world',
  name: 'EV Charge & Idle Fee',
  description: 'EV charging reached target percent or Supercharger idle fee warning.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_EV_CHARGE_COMPLETE,
  notifyUrgency: 'high',
  notifyCooldownMs: 180_000,
  intakeKeywords: [
    'tesla',
    'supercharger',
    'supercharging',
    'ev charge',
    'charging complete',
    'charge complete',
    'charge limit',
    'idle fee',
    'idle fees',
    'rivian',
    'lucid',
    'polestar',
    'chargepoint',
    'electrify america',
    'evgo',
    'unplug',
    'kwh',
    'charging stopped',
  ],
  sampleEvent: () => ({
    vehicleName: 'Model Y',
    batteryPct: 80,
    targetPct: 80,
    rangeMi: 262,
    chargerName: 'Mission Bay Supercharger',
    idleFeeWarning: true,
    idleFeeStartsInMin: 4,
    idleFeePerMinUsd: 1.0,
  }),
  evaluate: ({ events, nowMs }) => {
    const ev = events.ev_charge_complete;
    if (!isEventActive(ev, nowMs, 45 * 60_000)) return null;

    const rawText = readStr(ev, ['detail', 'body', 'message', 'text'], '');
    const vehicle = readStr(ev, ['vehicleName', 'vehicle', 'car', 'title'], 'EV');
    const pctFromText = extractFirstNumber(rawText, /\b(\d{1,3})\s*%/);
    const batteryPct = Math.max(
      0,
      Math.min(100, Math.round(readNum(ev, ['batteryPct', 'socPct', 'percent', 'soc']) ?? pctFromText ?? 80)),
    );
    const targetPct = Math.max(
      1,
      Math.min(100, Math.round(readNum(ev, ['targetPct', 'chargeLimitPct', 'limitPct']) ?? batteryPct)),
    );

    const idleStartsIn = readNum(ev, ['idleFeeStartsInMin', 'idleGraceMin']);
    const idleFeePerMin = readNum(ev, ['idleFeePerMinUsd', 'idleFeeRate']);
    const idleFeeWarning =
      readBool(ev, ['idleFeeWarning', 'idleWarning', 'idleFee']) ??
      (idleStartsIn !== null || /idle\s*fee|move\s+your\s+(?:car|vehicle)|unplug\s+now/i.test(rawText));

    const explicitlyComplete = readBool(ev, ['complete', 'chargeComplete', 'finished']);
    const textSaysComplete = /complete|finished|reached|limit|full|charged|stopped/i.test(rawText);
    const chargeComplete = explicitlyComplete ?? (batteryPct >= targetPct || textSaysComplete);

    if (!idleFeeWarning && !chargeComplete) return null;

    const rangeMi = readNum(ev, ['rangeMi', 'rangeMiles']);
    const rangeKm = readNum(ev, ['rangeKm']);
    const rangeLabel =
      rangeMi !== null
        ? `${Math.round(rangeMi)} mi range`
        : rangeKm !== null
          ? `${Math.round(rangeKm)} km range`
          : '';
    const chargerName = readStr(ev, ['chargerName', 'station', 'location'], 'EV Charger');

    const eyebrow = idleFeeWarning ? 'EV | IDLE FEE ALERT' : 'EV | CHARGE COMPLETE';
    const summary =
      idleFeeWarning && idleStartsIn !== null
        ? `${vehicle} ${batteryPct}% | Fee ${Math.max(0, Math.round(idleStartsIn))}m`
        : `${vehicle} at ${batteryPct}%`;
    const headline = idleFeeWarning
      ? `${vehicle} ${batteryPct}% - Move Car`
      : `${vehicle} Charged to ${batteryPct}%`;

    const feeRateStr = idleFeePerMin !== null ? ` ($${idleFeePerMin.toFixed(2)}/m)` : '';
    const detail = idleFeeWarning
      ? idleStartsIn !== null
        ? `Idle fee in ${Math.max(0, Math.round(idleStartsIn))}m${feeRateStr}`
        : `Idle fees active${feeRateStr}`
      : rangeLabel
        ? `Target ${targetPct}% reached | ${rangeLabel}`
        : `Target ${targetPct}% reached`;

    const secondary = chargerName;
    const bodyLine2 = idleFeeWarning
      ? idleStartsIn !== null
        ? `Unplug within ${Math.max(0, Math.round(idleStartsIn))} min to avoid idle fees`
        : 'Unplug now to avoid Supercharger idle fees'
      : rawText || 'Ready to unplug and depart';

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: STOP CHARGE | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: idleFeeWarning ? 'EV IDLE FEE WARNING' : 'EV CHARGING COMPLETE',
        headline: `${vehicle} at ${batteryPct}%`,
        detail: rangeLabel ? `${rangeLabel} | Target ${targetPct}%` : detail,
        bodyLines: [chargerName, bodyLine2],
        tapLabel: 'STOP CHARGE',
        holdLabel: 'DISMISS',
        progressRatio: clamp01(batteryPct / 100),
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:ev_stop_charge',
        holdCommand: 'dismiss',
        notifyUrgency: idleFeeWarning ? 'high' : 'normal',
        notifyCooldownMs: idleFeeWarning ? 120_000 : 300_000,
        notifyTitle: idleFeeWarning
          ? `${vehicle} idle fee warning (${batteryPct}%)`
          : `${vehicle} charged to ${batteryPct}%`,
        notifyDescription: `${chargerName} - ${detail}`,
      }),
    };
  },
};

const CARD_UV_AIR_QUALITY: PackCardSpec = {
  id: 'uv_air_quality',
  domain: 'mobility_world',
  name: 'UV & Air Quality Alert',
  description: 'Extreme UV index (>=8) or poor AQI smoke alert while outdoors.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_UV_AIR_QUALITY,
  notifyUrgency: 'normal',
  notifyCooldownMs: 900_000,
  intakeKeywords: [
    'uv index',
    'extreme uv',
    'very high uv',
    'sunscreen',
    'sunburn',
    'aqi',
    'air quality',
    'smoke alert',
    'wildfire smoke',
    'bushfire smoke',
    'pm2.5',
    'haze',
    'smog',
    'unhealthy air',
    'airnow',
    'iqair',
    'purpleair',
  ],
  sampleEvent: () => ({
    uvIndex: 9.4,
    aqi: 42,
    smokeAlert: false,
    peakUntil: '3:30 PM',
    location: 'Embarcadero',
    isOutdoors: true,
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.uv_air_quality;
    if (!isEventActive(ev, nowMs, 60 * 60_000)) return null;

    const outdoorsOverride = readBool(ev, ['isOutdoors', 'outdoors', 'forceOutdoors']);
    if (outdoorsOverride === false) return null;
    if (outdoorsOverride !== true && !isUserOutdoors(worldState)) return null;

    const rawText = readStr(ev, ['detail', 'body', 'message', 'title'], '');
    const uvFromField = readNum(ev, ['uvIndex', 'uv']);
    const uvFromText = extractFirstNumber(rawText, /\buv(?:\s+index)?\s*[:=]?\s*(\d{1,2}(?:\.\d)?)\b/i);
    const uvIndex = uvFromField ?? uvFromText;

    const aqiFromField = readNum(ev, ['aqi', 'usAqi', 'airQualityIndex']);
    const aqiFromText = extractFirstNumber(rawText, /\baqi\s*[:=]?\s*(\d{2,3})\b/i);
    const aqi = aqiFromField ?? aqiFromText;

    const smokeAlert =
      readBool(ev, ['smokeAlert', 'smoke', 'wildfireSmoke']) ??
      /smoke|wildfire|bushfire|ash|haze alert/i.test(rawText);

    const highUv = uvIndex !== null && uvIndex >= 8;
    const poorAqi = (aqi !== null && aqi >= 150) || smokeAlert;

    if (!highUv && !poorAqi) return null;

    const uvLevel = uvIndex !== null && uvIndex >= 11 ? 'Extreme' : 'Very High';
    const aqiCategory = readStr(
      ev,
      ['aqiCategory', 'category'],
      aqi !== null
        ? aqi >= 300
          ? 'Hazardous'
          : aqi >= 200
            ? 'Very Unhealthy'
            : aqi >= 150
              ? 'Unhealthy'
              : 'Sensitive'
        : 'Poor Air',
    );
    const peakUntil = readStr(ev, ['peakUntil', 'until'], '');
    const location = readStr(
      ev,
      ['location', 'area', 'city'],
      worldState.place.currentPlaceLabel ?? 'Outdoors',
    );

    const isCriticalEnv = (aqi !== null && aqi >= 200) || (uvIndex !== null && uvIndex >= 11);

    const eyebrow =
      poorAqi && highUv
        ? `ENV | UV ${Math.round(uvIndex!)} AQI ${Math.round(aqi ?? 160)}`
        : poorAqi
          ? `AIR | AQI ${aqi !== null ? Math.round(aqi) : 'SMOKE'}`
          : `UV ALERT | INDEX ${uvIndex!.toFixed(1)}`;

    const summary = poorAqi
      ? `AQI ${aqi !== null ? Math.round(aqi) : 'HIGH'} | ${smokeAlert ? 'Smoke' : aqiCategory}`
      : `UV ${uvIndex!.toFixed(1)} | ${uvLevel}`;

    const headline = poorAqi
      ? `${smokeAlert ? 'Smoke Alert' : 'Poor Air'} (AQI ${aqi !== null ? Math.round(aqi) : 'High'})`
      : `Extreme UV Index ${uvIndex!.toFixed(1)}`;

    const detail = poorAqi
      ? `${aqiCategory}${highUv ? ` | UV ${uvIndex!.toFixed(1)}` : ''}${peakUntil ? ` until ${peakUntil}` : ''}`
      : `${uvLevel} UV${peakUntil ? ` until ${peakUntil}` : ''} | ${location}`;

    const advice = poorAqi
      ? 'Limit outdoor exertion or wear N95 mask'
      : 'Apply SPF 50+ sunscreen and seek shade';

    const tempStr = worldState.weather.tempC !== null ? ` | ${Math.round(worldState.weather.tempC)}C` : '';
    const progress =
      poorAqi && aqi !== null
        ? clamp01(aqi / 300)
        : uvIndex !== null
          ? clamp01(uvIndex / 11)
          : undefined;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary: advice,
        footer: 'TAP: GOT IT | HOLD: SNOOZE',
      }),
      overlay: makeOverlay({
        eyebrow: poorAqi ? 'OUTDOOR AIR QUALITY' : 'OUTDOOR UV ALERT',
        headline,
        detail: `${location}${tempStr}`,
        bodyLines: [detail, advice],
        tapLabel: 'GOT IT',
        holdLabel: 'SNOOZE',
        progressRatio: progress,
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:uv_aqi_ack',
        holdCommand: 'snooze',
        notifyUrgency: isCriticalEnv ? 'high' : 'normal',
        notifyCooldownMs: 900_000,
        notifyTitle: poorAqi
          ? `Air Alert: AQI ${aqi !== null ? Math.round(aqi) : 'Poor'}`
          : `UV Index ${uvIndex!.toFixed(1)} (${uvLevel})`,
        notifyDescription: `${location} - ${advice}`,
      }),
    };
  },
};

const CARD_SUNSET_GOLDEN_HOUR: PackCardSpec = {
  id: 'sunset_golden_hour',
  domain: 'mobility_world',
  name: 'Golden Hour & Sunset',
  description: 'Ambient golden hour or sunset countdown within 25 minutes while outdoors.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_SUNSET_GOLDEN_HOUR,
  notifyUrgency: 'low',
  notifyCooldownMs: 1_800_000,
  intakeKeywords: [
    'sunset',
    'golden hour',
    'blue hour',
    'dusk',
    'twilight',
    'sun sets',
    'lumy',
    'photopills',
    'sun seeker',
  ],
  sampleEvent: () => ({
    minutesToSunset: 18,
    sunsetTime: '7:42 PM',
    phase: 'Golden Hour',
    skyCondition: 'Clear horizon',
    azimuth: 'WNW 288 deg',
    isOutdoors: true,
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.sunset_golden_hour;
    if (!isEventActive(ev, nowMs, 35 * 60_000)) return null;

    const outdoorsOverride = readBool(ev, ['isOutdoors', 'outdoors', 'forceOutdoors']);
    if (outdoorsOverride === false) return null;
    if (outdoorsOverride !== true && !isUserOutdoors(worldState)) return null;

    const rawText = readStr(ev, ['detail', 'body', 'message', 'title'], '');
    const sunsetAtMs = readNum(ev, ['sunsetAtMs', 'eventAtMs']);
    const minsFromField = readNum(ev, ['minutesToSunset', 'minutesRemaining', 'inMin', 'etaMin']);
    const minsFromText = extractFirstNumber(rawText, /\b(\d{1,2})\s*(?:min|mins|minute|minutes|m)\b/i);

    const minutesToSunset =
      minsFromField !== null
        ? minsFromField
        : sunsetAtMs !== null
          ? (sunsetAtMs - nowMs) / 60_000
          : minsFromText;

    if (minutesToSunset === null || minutesToSunset > 25 || minutesToSunset < -5) {
      return null;
    }

    const minsRounded = Math.max(0, Math.round(minutesToSunset));
    const sunsetTime = readStr(
      ev,
      ['sunsetTime', 'timeLabel', 'time'],
      sunsetAtMs !== null ? formatLocalTimeFromMs(sunsetAtMs) : 'Soon',
    );
    const phase = readStr(
      ev,
      ['phase', 'lightPhase'],
      minsRounded <= 2 ? 'Sunset Now' : minsRounded <= 8 ? 'Last Light' : 'Golden Hour',
    );
    const skyCondition = readStr(
      ev,
      ['skyCondition', 'sky', 'condition'],
      worldState.weather.condition ?? 'Clear horizon',
    );
    const azimuth = readStr(ev, ['azimuth', 'bearing', 'direction'], '');

    const eyebrow = minsRounded <= 0 ? 'GOLDEN HOUR | NOW' : `SUNSET | IN ${minsRounded} MIN`;
    const summary = `${phase} | ${minsRounded}m left`;
    const headline =
      minsRounded <= 1
        ? `Sunset Happening Now (${sunsetTime})`
        : `Sunset in ${minsRounded}m (${sunsetTime})`;
    const detail = `${phase} | ${skyCondition}`;
    const secondary = azimuth ? `Look ${azimuth}` : 'Warm golden light outdoors';

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: DISMISS | HOLD: SNOOZE',
      }),
      overlay: makeOverlay({
        eyebrow: `GOLDEN HOUR | ${sunsetTime}`,
        headline: minsRounded <= 1 ? 'Sun at Horizon' : `Sunset in ${minsRounded} min`,
        detail,
        bodyLines: [
          azimuth ? `Horizon bearing: ${azimuth}` : `Sunset at ${sunsetTime} local`,
          'Warm ambient light before twilight',
        ],
        tapLabel: 'DISMISS',
        holdLabel: 'SNOOZE',
        progressRatio: clamp01(1 - minsRounded / 25),
      }),
      behavior: makeBehavior({
        tapCommand: 'dismiss',
        holdCommand: 'snooze',
        notifyUrgency: 'low',
        notifyCooldownMs: 1_800_000,
        notifyTitle: `${phase} - Sunset in ${minsRounded}m`,
        notifyDescription: `${sunsetTime} | ${skyCondition}`,
      }),
    };
  },
};

const CARD_CURRENCY_TRAVEL: PackCardSpec = {
  id: 'currency_travel',
  domain: 'mobility_world',
  name: 'Travel FX & Home Time',
  description: 'Travel mode live currency exchange rate and local vs home time anchor.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_CURRENCY_TRAVEL,
  notifyUrgency: 'low',
  notifyCooldownMs: 3_600_000,
  intakeKeywords: [
    'exchange rate',
    'fx rate',
    'currency',
    'forex',
    'wise',
    'revolut',
    'xe',
    'convert',
    'usd',
    'eur',
    'gbp',
    'jpy',
    'aud',
    'cad',
    'chf',
    'sgd',
    'krw',
    'foreign transaction',
    'travel mode',
    'roaming',
    'local time',
  ],
  sampleEvent: () => ({
    baseCurrency: 'USD',
    quoteCurrency: 'JPY',
    rate: 154.2,
    swapped: false,
    localCity: 'Tokyo',
    localTime: '14:25 JST',
    homeCity: 'SF',
    homeTime: '22:25 PST',
    utcOffsetLabel: '+16h vs Home',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.currency_travel;
    if (!isEventActive(ev, nowMs, 12 * 3_600_000)) return null;

    const requireTravelMode = readBool(ev, ['requireTravelMode']) ?? false;
    const inTravelContext =
      worldState.isTravelMode || worldState.dominantSituation === 'TRAVELING_NEW_CITY';
    if (requireTravelMode && !inTravelContext) return null;

    const rawText = readStr(ev, ['detail', 'body', 'title'], '');
    const fxMatch = rawText.match(/\b1\s*([A-Z]{3})\s*=\s*(\d+(?:\.\d+)?)\s*([A-Z]{3})\b/i);

    const baseCurrency = readStr(
      ev,
      ['baseCurrency', 'from', 'base'],
      fxMatch?.[1] ?? 'USD',
    ).toUpperCase();
    const quoteCurrency = readStr(
      ev,
      ['quoteCurrency', 'to', 'quote'],
      fxMatch?.[3] ?? 'JPY',
    ).toUpperCase();

    const rawRate = readNum(ev, ['rate', 'fxRate', 'exchangeRate']) ?? (fxMatch?.[2] ? Number(fxMatch[2]) : null);
    if (rawRate === null || rawRate <= 0) return null;

    const swapped = readBool(ev, ['swapped', 'inverted']) ?? false;
    const fromCur = swapped ? quoteCurrency : baseCurrency;
    const toCur = swapped ? baseCurrency : quoteCurrency;
    const effRate = swapped ? 1 / rawRate : rawRate;

    const formatRate = (r: number): string => {
      if (r >= 100) return r.toFixed(1);
      if (r >= 10) return r.toFixed(2);
      if (r >= 1) return r.toFixed(3);
      return r.toFixed(4);
    };

    const rateStr = formatRate(effRate);
    const defaultAnchor = effRate < 0.05 ? 1000 : effRate >= 50 ? 10 : 20;
    const anchorAmount = Math.max(1, Math.round(readNum(ev, ['quickRefAmount', 'anchorAmount']) ?? defaultAnchor));
    const convertedVal = anchorAmount * effRate;
    const convertedStr = convertedVal >= 100 ? Math.round(convertedVal).toString() : convertedVal.toFixed(2);
    const quickRef = `${anchorAmount} ${fromCur} = ${convertedStr} ${toCur}`;

    const localCity = readStr(ev, ['localCity', 'city', 'location'], '');
    const localTime = readStr(ev, ['localTime'], '');
    const homeCity = readStr(ev, ['homeCity'], 'Home');
    const homeTime = readStr(ev, ['homeTime'], '');
    const utcOffsetLabel = readStr(ev, ['utcOffsetLabel', 'offsetLabel'], '');

    const timeParts: string[] = [];
    if (localCity && localTime) timeParts.push(`${localCity} ${localTime}`);
    else if (localTime) timeParts.push(`Local ${localTime}`);
    if (homeTime) timeParts.push(`${homeCity} ${homeTime}`);
    const timeAnchor = timeParts.join(' | ') || (localCity ? `Travel anchor: ${localCity}` : 'Live travel FX rate');

    const eyebrow = `TRAVEL FX | ${fromCur}/${toCur}`;
    const summary = `1 ${fromCur} = ${rateStr} ${toCur}`;
    const headline = quickRef;
    const detail = `${summary}${localCity ? ` | ${localCity}` : ''}`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary: timeAnchor,
        footer: 'TAP: SWAP PAIR | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: `TRAVEL MODE | ${fromCur} -> ${toCur}`,
        headline: summary,
        detail: `Ref: ${quickRef}`,
        bodyLines: [
          timeAnchor,
          utcOffsetLabel ? `${utcOffsetLabel} | Tap to swap pair` : 'Mid-market FX | Tap to swap pair',
        ],
        tapLabel: 'SWAP PAIR',
        holdLabel: 'DISMISS',
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:currency_swap_pair',
        holdCommand: 'dismiss',
        notifyUrgency: 'low',
        notifyCooldownMs: 3_600_000,
        notifyTitle: `Travel FX: ${summary}`,
        notifyDescription: `${quickRef} | ${timeAnchor}`,
      }),
    };
  },
};

const CARD_HOTEL_CHECKIN: PackCardSpec = {
  id: 'hotel_checkin',
  domain: 'mobility_world',
  name: 'Hotel Check-In & Code',
  description: 'Hotel check-in window, room or door PIN, or checkout reminder.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_HOTEL_CHECKIN,
  notifyUrgency: 'high',
  notifyCooldownMs: 600_000,
  intakeKeywords: [
    'hotel',
    'check-in',
    'check in',
    'checkin',
    'checkout',
    'check-out',
    'check out',
    'room ready',
    'door code',
    'door pin',
    'keypad',
    'room pin',
    'airbnb',
    'vrbo',
    'marriott',
    'bonvoy',
    'hilton',
    'hyatt',
    'ihg',
    'booking.com',
    'expedia',
    'agoda',
    'sonder',
    'front desk',
    'reservation',
  ],
  sampleEvent: () => ({
    hotelName: 'Park Hyatt Shinjuku',
    mode: 'checkin',
    roomNumber: '4108',
    doorPin: '8492#',
    windowTime: '3:00 PM',
    address: '3-7-1 Nishi-Shinjuku',
    minutesUntil: 20,
  }),
  evaluate: ({ events, nowMs }) => {
    const ev = events.hotel_checkin;
    if (!isEventActive(ev, nowMs, 6 * 3_600_000)) return null;

    const rawText = readStr(ev, ['detail', 'body', 'message', 'notes'], '');
    const hotelName = readStr(ev, ['hotelName', 'property', 'hotel', 'title'], 'Hotel Stay');
    const modeRaw = readStr(ev, ['mode', 'status', 'type'], '').toLowerCase();
    const combinedLower = `${modeRaw} ${rawText}`.toLowerCase();

    const mode: 'checkin' | 'checkout' | 'door_code' =
      /check[-\s]?out/.test(combinedLower)
        ? 'checkout'
        : /door\s*(?:code|pin)|keypad|keyless/.test(combinedLower) && !/check[-\s]?in/.test(combinedLower)
          ? 'door_code'
          : 'checkin';

    const roomMatch = rawText.match(/\b(?:room|rm|suite|unit)\s*#?\s*([A-Z0-9-]{2,8})\b/i);
    const pinMatch = rawText.match(/\b(?:pin|code|keypad)\s*[:#-]?\s*([0-9A-Z#*]{3,10})(?=$|[\s,.;)!?])/i);

    const roomNumber = readStr(ev, ['roomNumber', 'room', 'suite'], roomMatch?.[1] ?? '');
    const doorPin = readStr(
      ev,
      ['doorPin', 'pin', 'accessCode', 'doorCode', 'code', 'confirmationCode'],
      pinMatch?.[1] ?? '',
    );
    const windowTime = readStr(
      ev,
      ['windowTime', 'checkInTime', 'checkOutTime', 'time'],
      mode === 'checkout' ? '11:00 AM' : '3:00 PM',
    );
    const address = readStr(ev, ['address', 'location'], '');
    const minutesUntil = readNum(ev, ['minutesUntil', 'inMin']);

    const modeTag = mode === 'checkout' ? 'CHECKOUT' : mode === 'door_code' ? 'DOOR CODE' : 'CHECK-IN';
    const eyebrow = `HOTEL | ${modeTag}`;
    const summary = roomNumber
      ? `Rm ${roomNumber}${doorPin ? ` | PIN ${doorPin}` : ''}`
      : doorPin
        ? `PIN ${doorPin} | ${windowTime}`
        : `${hotelName} ${windowTime}`;

    const headline = hotelName;
    const detail =
      mode === 'checkout'
        ? `Checkout ${windowTime}${roomNumber ? ` | Room ${roomNumber}` : ''}`
        : mode === 'door_code'
          ? `Door PIN ${doorPin || 'Ready'}${roomNumber ? ` | Room ${roomNumber}` : ''}`
          : `Check-in ${windowTime}${roomNumber ? ` | Room ${roomNumber}` : ''}`;

    const secondary = doorPin
      ? `Code: ${doorPin}${address ? ` | ${address}` : ''}`
      : address || rawText || 'Tap to display check-in code';

    const overlayDetail = roomNumber
      ? `Room ${roomNumber}${doorPin ? ` | PIN ${doorPin}` : ''}`
      : doorPin
        ? `Access Code: ${doorPin}`
        : `Window: ${windowTime}`;

    const bodyLine1 = address || rawText || 'Front desk and digital key ready';
    const bodyLine2 =
      mode === 'checkout'
        ? `Checkout by ${windowTime} - verify belongings`
        : doorPin
          ? `Tap SHOW CODE for full door PIN / QR`
          : `Check-in open at ${windowTime}`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: SHOW CODE | HOLD: DIRECTIONS',
      }),
      overlay: makeOverlay({
        eyebrow: `HOTEL ${modeTag} | ${windowTime}`,
        headline: hotelName,
        detail: overlayDetail,
        bodyLines: [bodyLine1, bodyLine2],
        tapLabel: 'SHOW CODE',
        holdLabel: 'DIRECTIONS',
        progressRatio: minutesUntil !== null ? clamp01(1 - minutesUntil / 60) : undefined,
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:hotel_show_code',
        holdCommand: 'mobility:hotel_directions',
        notifyUrgency: 'high',
        notifyCooldownMs: 600_000,
        notifyTitle: `${hotelName} - ${modeTag}`,
        notifyDescription: `${overlayDetail}${address ? ` (${address})` : ''}`,
      }),
    };
  },
};

const CARD_BREAKING_NEWS_BRIEF: PackCardSpec = {
  id: 'breaking_news_brief',
  domain: 'mobility_world',
  name: 'Live News Brief',
  description: 'Top live world or tech headline delivered during a calm break or commute.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_BREAKING_NEWS_BRIEF,
  notifyUrgency: 'low',
  notifyCooldownMs: 900_000,
  intakeKeywords: [
    'breaking news',
    'breaking',
    'headline',
    'top story',
    'news brief',
    'world news',
    'bbc',
    'reuters',
    'ap news',
    'bloomberg',
    'nytimes',
    'wsj',
    'guardian',
    'abc news',
    'hacker news',
    'techcrunch',
    'the verge',
    'apple news',
  ],
  sampleEvent: () => ({
    headline: 'Global central banks hold rates steady amid cooling inflation',
    summary: 'Markets edged higher across Asia and Europe after coordinated policy guidance.',
    source: 'Reuters',
    category: 'world',
    storyIndex: 0,
    storyCount: 4,
    ageMin: 6,
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.breaking_news_brief;
    if (!isEventActive(ev, nowMs, 60 * 60_000)) return null;

    const forceShow = readBool(ev, ['forceShow', 'ignoreCalmGate']) ?? false;
    if (!forceShow && !isCalmForAmbientNews(worldState)) {
      return null;
    }

    // Support either single story fields OR an array of stories indexed by storyIndex
    const rawStories = Array.isArray(ev.stories) ? ev.stories : null;
    const requestedIndex = Math.max(0, Math.floor(readNum(ev, ['storyIndex', 'index']) ?? 0));
    const activeStory =
      rawStories && rawStories.length > 0
        ? (rawStories[requestedIndex % rawStories.length] as Record<string, unknown> | undefined)
        : undefined;

    const storyObj = activeStory && typeof activeStory === 'object' ? activeStory : ev;

    const headline = readStr(storyObj, ['headline', 'title'], readStr(ev, ['headline', 'title'], ''));
    if (!headline) return null;

    const bodySummary = readStr(
      storyObj,
      ['summary', 'body', 'detail', 'description'],
      readStr(ev, ['summary', 'body', 'detail'], 'Tap for next live brief'),
    );
    const source = readStr(
      storyObj,
      ['source', 'publisher', 'app'],
      readStr(ev, ['source', 'publisher', 'app'], 'World Wire'),
    );
    const category = readStr(
      storyObj,
      ['category', 'topic'],
      readStr(ev, ['category', 'topic'], 'news'),
    ).toUpperCase();

    const storyCount = rawStories ? rawStories.length : Math.max(1, Math.round(readNum(ev, ['storyCount', 'totalStories']) ?? 1));
    const displayIndex = (requestedIndex % storyCount) + 1;
    const indexTag = storyCount > 1 ? ` ${displayIndex}/${storyCount}` : '';

    const ageMin = readNum(storyObj, ['ageMin']) ?? readNum(ev, ['ageMin']);
    const publishedAtMs = readNum(storyObj, ['publishedAtMs']) ?? readNum(ev, ['publishedAtMs']);
    const ageLabel =
      ageMin !== null
        ? ageMin < 2
          ? 'Just now'
          : `${Math.round(ageMin)}m ago`
        : formatAgeLabel(publishedAtMs, nowMs);

    const eyebrow = `NEWS | ${source.toUpperCase()}${indexTag}`;
    const summary = `${source}: ${headline}`;
    const detail = `${source} | ${category} | ${ageLabel}`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary: bodySummary,
        footer: 'TAP: NEXT STORY | HOLD: DISMISS',
      }),
      overlay: makeOverlay({
        eyebrow: `${category} BRIEF | ${source}${indexTag}`,
        headline,
        detail: `${source} - ${ageLabel}`,
        bodyLines: [bodySummary, storyCount > 1 ? `Story ${displayIndex} of ${storyCount} - tap for next` : 'Live headline brief'],
        tapLabel: 'NEXT STORY',
        holdLabel: 'DISMISS',
        progressRatio: storyCount > 1 ? clamp01(displayIndex / storyCount) : undefined,
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:news_next_story',
        holdCommand: 'dismiss',
        notifyUrgency: 'low',
        notifyCooldownMs: 900_000,
        notifyTitle: `${source}: ${capAsciiBytes(headline, 34)}`,
        notifyDescription: bodySummary,
      }),
    };
  },
};

const CARD_PODCAST_CHAPTER: PackCardSpec = {
  id: 'podcast_chapter',
  domain: 'mobility_world',
  name: 'Podcast & Audiobook Chapter',
  description: 'Active podcast or audiobook playback with current chapter, progress, and +30s skip.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_PODCAST_CHAPTER,
  notifyUrgency: 'none',
  notifyCooldownMs: 300_000,
  intakeKeywords: [
    'podcast',
    'audiobook',
    'audible',
    'pocket casts',
    'overcast',
    'castro',
    'apple podcasts',
    'spotify podcast',
    'libby',
    'libro.fm',
    'snipd',
    'chapter',
    'episode',
  ],
  sampleEvent: () => ({
    show: 'Acquired',
    episode: 'NVIDIA Part III: Dawn of the AI Era',
    chapter: 'Ch 4: The CUDA Bet',
    chapterIndex: 4,
    chapterCount: 9,
    elapsedSec: 1845,
    durationSec: 5400,
    playbackRate: 1.5,
    source: 'Pocket Casts',
    isPlaying: true,
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.podcast_chapter;
    const hasActiveEvent = isEventActive(ev, nowMs, 4 * 3_600_000);
    const wsMedia = worldState.media;
    const wsIsPodcastPlaying =
      wsMedia.isPlaying &&
      Boolean(wsMedia.title) &&
      (wsMedia.mediaType === 'podcast' || wsMedia.durationSec > 900);

    if (!hasActiveEvent && !wsIsPodcastPlaying) return null;

    if (hasActiveEvent) {
      const eventPlaying = readBool(ev, ['isPlaying', 'playing']);
      if (eventPlaying === false) return null;
    }

    const show = hasActiveEvent
      ? readStr(ev, ['show', 'podcast', 'book', 'artist', 'author'], wsMedia.artist ?? 'Podcast')
      : sanitizeAscii(wsMedia.artist ?? 'Podcast');

    const episode = hasActiveEvent
      ? readStr(ev, ['episode', 'title', 'episodeTitle'], wsMedia.title ?? 'Now Playing')
      : sanitizeAscii(wsMedia.title ?? 'Now Playing');

    const chapter = hasActiveEvent
      ? readStr(ev, ['chapter', 'chapterTitle', 'section'], '')
      : '';
    const chapterIndex = hasActiveEvent ? readNum(ev, ['chapterIndex', 'chapterNum']) : null;
    const chapterCount = hasActiveEvent ? readNum(ev, ['chapterCount', 'totalChapters']) : null;

    const elapsedSec = Math.max(
      0,
      Math.round(
        (hasActiveEvent ? readNum(ev, ['elapsedSec', 'positionSec']) : null) ?? wsMedia.elapsedSec ?? 0,
      ),
    );
    const durationSec = Math.max(
      0,
      Math.round(
        (hasActiveEvent ? readNum(ev, ['durationSec', 'lengthSec']) : null) ?? wsMedia.durationSec ?? 0,
      ),
    );
    const playbackRate = (hasActiveEvent ? readNum(ev, ['playbackRate', 'speed']) : null) ?? 1;
    const source = hasActiveEvent
      ? readStr(ev, ['source', 'app', 'provider'], wsMedia.sourceLabel ?? 'Audio')
      : sanitizeAscii(wsMedia.sourceLabel ?? 'Podcast');

    const progressRatio = durationSec > 0 ? clamp01(elapsedSec / durationSec) : undefined;
    const remMin = durationSec > elapsedSec ? Math.max(1, Math.round((durationSec - elapsedSec) / 60)) : 0;
    const timeLabel =
      durationSec > 0
        ? `${formatClockDuration(elapsedSec)} / ${formatClockDuration(durationSec)}`
        : formatClockDuration(elapsedSec);
    const speedTag = playbackRate !== 1 ? ` ${playbackRate.toFixed(playbackRate % 1 === 0 ? 0 : 1)}x` : '';
    const chProgressTag =
      chapterIndex !== null && chapterCount !== null
        ? `Ch ${Math.round(chapterIndex)}/${Math.round(chapterCount)}`
        : chapterIndex !== null
          ? `Ch ${Math.round(chapterIndex)}`
          : '';

    const eyebrow = chProgressTag
      ? `PODCAST | ${chProgressTag}${speedTag}`
      : `PODCAST | ${source.toUpperCase()}${speedTag}`;
    const summary = chapter ? `${show}: ${chapter}` : `${show} - ${remMin > 0 ? `${remMin}m left` : timeLabel}`;
    const headline = chapter || episode;
    const detail = chapter ? `${show} | ${episode}` : `${show} | ${source}`;
    const secondary = remMin > 0 ? `${timeLabel} (-${remMin}m)${speedTag}` : `${timeLabel}${speedTag}`;

    return {
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'TAP: +30 SEC | HOLD: PAUSE',
      }),
      overlay: makeOverlay({
        eyebrow: `${show.toUpperCase()}${speedTag ? ` |${speedTag}` : ''}`,
        headline: chapter || episode,
        detail: `${timeLabel}${remMin > 0 ? ` | -${remMin}m` : ''}`,
        bodyLines: [
          chapter ? episode : `${show} via ${source}`,
          chProgressTag ? `${chProgressTag} | ${source}` : `Playing via ${source}`,
        ],
        tapLabel: '+30 SEC',
        holdLabel: 'PAUSE',
        progressRatio,
      }),
      behavior: makeBehavior({
        tapCommand: 'mobility:podcast_skip_30s',
        holdCommand: 'media_play_pause',
        notifyUrgency: 'none',
        notifyCooldownMs: 300_000,
        notifyTitle: `${show}: ${capAsciiBytes(chapter || episode, 30)}`,
        notifyDescription: `${timeLabel}${remMin > 0 ? ` (${remMin}m remaining)` : ''}`,
      }),
    };
  },
};

// ============================================================================
// Exported Pack Registry (All 10 Mobility, Travel & World Cards, #41–50)
// ============================================================================

export const MOBILITY_WORLD_CARD_PACK: readonly PackCardSpec[] = [
  CARD_RIDESHARE_ARRIVING,
  CARD_BOARDING_PASS_GATE_CHANGE,
  CARD_TRAFFIC_DELAY,
  CARD_EV_CHARGE_COMPLETE,
  CARD_UV_AIR_QUALITY,
  CARD_SUNSET_GOLDEN_HOUR,
  CARD_CURRENCY_TRAVEL,
  CARD_HOTEL_CHECKIN,
  CARD_BREAKING_NEWS_BRIEF,
  CARD_PODCAST_CHAPTER,
] as const;
