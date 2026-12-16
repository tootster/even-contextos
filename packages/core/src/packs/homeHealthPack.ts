// @contextos/core — Pack 3: Home, Health & Productivity Context Cards (#31–40)
// Self-contained card pack for Even Realities G2 / Even Hub 2.5.0 Widget + Action Overlay.

import type { WorldState } from '../types.js';

export type HomeHealthCardId =
  | 'smart_doorbell'
  | 'smart_lock_open'
  | 'server_alert'
  | 'washer_dryer_done'
  | 'high_hr_stress'
  | 'sleep_wind_down'
  | 'medication_habit'
  | 'pomodoro_break'
  | 'pr_ci_status'
  | 'expense_receipt';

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
  id: HomeHealthCardId;
  domain: 'home_health_prod';
  tier: PackCardTier;
  score: number;
  accentStyle: PackAccentStyle;
  sprite: readonly string[];
  widget: PackWidgetPayload;
  overlay: PackOverlayPayload;
  behavior: PackBehaviorPayload;
}

export interface PackCardSpec {
  id: HomeHealthCardId;
  domain: 'home_health_prod';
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
  [/[\u2022\u00B7]/g, '-'],
  [/\u00B0/g, ''],
  [/\u20AC/g, 'EUR '],
  [/\u00A3/g, 'GBP '],
  [/\u00A5/g, 'JPY '],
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
    readBool(ev, ['dismissed', 'acked', 'acknowledged', 'resolved', 'completed', 'taken', 'snoozed']) === true
  ) {
    return false;
  }
  const snoozeUntilMs = readNum(ev, ['snoozeUntilMs', 'mutedUntilMs']);
  if (snoozeUntilMs !== null && nowMs < snoozeUntilMs) return false;
  const expiresAtMs = readNum(ev, ['expiresAtMs']);
  if (expiresAtMs !== null && nowMs > expiresAtMs) return false;
  const ts = readTimestampMs(ev);
  if (ts !== null && nowMs > ts && nowMs - ts > defaultTtlMs) return false;
  return true;
}

function formatAgeText(
  ev: Record<string, unknown>,
  nowMs: number,
  minKeys: readonly string[],
  secKeys: readonly string[] = ['ageSec', 'elapsedSec'],
): string | null {
  const secVal = readNum(ev, secKeys);
  if (secVal !== null) {
    const s = Math.max(0, Math.round(secVal));
    if (s < 45) return 'Just now';
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    return `${Math.round(s / 3600)}h ago`;
  }
  const minVal = readNum(ev, minKeys);
  if (minVal !== null) {
    const m = Math.max(0, Math.round(minVal));
    if (m === 0) return 'Just now';
    if (m < 60) return `${m}m ago`;
    const hrs = Math.floor(m / 60);
    const rem = m % 60;
    return rem > 0 ? `${hrs}h ${rem}m ago` : `${hrs}h ago`;
  }
  const ts = readTimestampMs(ev);
  if (ts !== null && nowMs >= ts) {
    const diffSec = Math.floor((nowMs - ts) / 1000);
    if (diffSec < 45) return 'Just now';
    const diffMin = Math.max(1, Math.round(diffSec / 60));
    if (diffMin < 60) return `${diffMin}m ago`;
    return `${Math.round(diffMin / 60)}h ago`;
  }
  return null;
}

function formatDurationMin(mins: number): string {
  const m = Math.max(1, Math.round(mins));
  if (m < 60) return `${m}m`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function formatCurrencyAscii(amount: number, currencyCode: string): string {
  const code = sanitizeAscii(currencyCode).toUpperCase() || 'USD';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  const formatted = code === 'JPY' ? String(Math.round(abs)) : abs.toFixed(2);
  switch (code) {
    case 'USD':
      return `${sign}$${formatted}`;
    case 'AUD':
      return `${sign}A$${formatted}`;
    case 'CAD':
      return `${sign}C$${formatted}`;
    case 'NZD':
      return `${sign}NZ$${formatted}`;
    case 'SGD':
      return `${sign}S$${formatted}`;
    default:
      return `${sign}${code} ${formatted}`;
  }
}

function makeWidget(input: PackWidgetPayload): PackWidgetPayload {
  return {
    eyebrow: capAsciiBytes(input.eyebrow, 32),
    summary: capAsciiBytes(input.summary, 32),
    headline: capAsciiBytes(input.headline, 128),
    detail: capAsciiBytes(input.detail, 256),
    secondary: capAsciiBytes(input.secondary, 128),
    footer: capAsciiBytes(input.footer, 64),
  };
}

function makeOverlay(input: PackOverlayPayload): PackOverlayPayload {
  const result: PackOverlayPayload = {
    eyebrow: capAsciiBytes(input.eyebrow, 36),
    headline: capAsciiBytes(input.headline, 48),
    detail: capAsciiBytes(input.detail, 64),
    bodyLines: [capAsciiBytes(input.bodyLines[0], 56), capAsciiBytes(input.bodyLines[1], 56)],
    tapLabel: capAsciiBytes(input.tapLabel, 16),
    holdLabel: capAsciiBytes(input.holdLabel, 16),
  };
  if (typeof input.progressRatio === 'number' && Number.isFinite(input.progressRatio)) {
    result.progressRatio = clamp01(input.progressRatio);
  }
  return result;
}

function makeBehavior(input: PackBehaviorPayload): PackBehaviorPayload {
  return {
    tapCommand: sanitizeAscii(input.tapCommand),
    holdCommand: sanitizeAscii(input.holdCommand),
    notifyUrgency: input.notifyUrgency,
    notifyCooldownMs: Math.max(0, Math.round(input.notifyCooldownMs)),
    notifyTitle: capAsciiBytes(input.notifyTitle, 80),
    notifyDescription: capAsciiBytes(input.notifyDescription, 240),
  };
}

function adjustScoreForWorldState(
  baseScore: number,
  ws: WorldState,
  opts: { urgent?: boolean; ambient?: boolean } = {},
): number {
  let score = baseScore;
  if (ws.etiquetteAndSafety.isCrossingStreet) {
    score -= opts.urgent ? 0.35 : 0.45;
  }
  if (ws.etiquetteAndSafety.isDrivingSafetyLock || ws.dominantSituation === 'DRIVING') {
    score -= opts.urgent ? 0.18 : 0.35;
  }
  if (ws.dominantSituation === 'SLEEPING') {
    score -= opts.urgent ? 0.15 : 0.45;
  }
  if (ws.etiquetteAndSafety.isCinemaMode) {
    score -= opts.urgent ? 0.12 : 0.3;
  }
  if (!opts.urgent && (ws.etiquetteAndSafety.isOnPhoneCall || ws.continuity.desktopCallActive)) {
    score -= 0.16;
  }
  if (!opts.urgent && ws.etiquetteAndSafety.isSpeakingOrInConversation) {
    score -= 0.12;
  }
  score += (ws.interruptibilityScore - 0.5) * (opts.ambient ? 0.12 : 0.06);
  return clamp01(Number(score.toFixed(3)));
}

// ============================================================================
// Crisp 11x11 Pixel-Art Sprites ('#' bright, '+' mid, '.' off)
// ============================================================================

const SPRITE_SMART_DOORBELL: readonly string[] = [
  '..#######..',
  '..#.....#..',
  '..#.###.#..',
  '..#.#+#.#..',
  '..#.###.#..',
  '..#.....#..',
  '+.#..+..#.+',
  '+.#.+#+.#.+',
  '..#..+..#..',
  '..#.....#..',
  '..#######..',
] as const;

const SPRITE_SMART_LOCK_OPEN: readonly string[] = [
  '....###....',
  '...#...#...',
  '...#...#...',
  '...#.......',
  '...#.......',
  '..+#####+..',
  '..#.....#..',
  '..#..#..#..',
  '..#..+..#..',
  '..#.....#..',
  '..+#####+..',
] as const;

const SPRITE_SERVER_ALERT: readonly string[] = [
  '#######..#.',
  '#++...#..#.',
  '#######..#.',
  '.........#.',
  '#######..#.',
  '#++...#..#.',
  '#######....',
  '...........',
  '#######..#.',
  '#++...#..#.',
  '#######....',
] as const;

const SPRITE_WASHER_DRYER_DONE: readonly string[] = [
  '.#########.',
  '.#++...++#.',
  '.#########.',
  '.#..###..#.',
  '.#.#...#.#.',
  '.#.#.++#.#.',
  '.#.#++.#.#.',
  '.#.#...#.#.',
  '.#..###..#.',
  '.#.......#.',
  '.#########.',
] as const;

const SPRITE_HIGH_HR_STRESS: readonly string[] = [
  '..++...++..',
  '.+..+.+..+.',
  '+....+....+',
  '+...#.....+',
  '+..#.#....+',
  '###...#.###',
  '.+.....#..+',
  '..+.....+..',
  '...+...+...',
  '....+.+....',
  '.....+.....',
] as const;

const SPRITE_SLEEP_WIND_DOWN: readonly string[] = [
  '....###+...',
  '..####.....',
  '.###.......',
  '.###....+..',
  '###....+#+.',
  '###.....+..',
  '.###.......',
  '.###...+...',
  '..####.....',
  '....###+...',
  '...........',
] as const;

const SPRITE_MEDICATION_HABIT: readonly string[] = [
  '...........',
  '.......##..',
  '......####.',
  '.....#####.',
  '....+####..',
  '...+++##...',
  '..+++++....',
  '.+++++.....',
  '.++++......',
  '..++.......',
  '...........',
] as const;

const SPRITE_POMODORO_BREAK: readonly string[] = [
  '.#########.',
  '..#.....#..',
  '..#.+++.#..',
  '...#+++#...',
  '....#+#....',
  '.....#.....',
  '....#+#....',
  '...#.+.#...',
  '..#.+++.#..',
  '..#+++++#..',
  '.#########.',
] as const;

const SPRITE_PR_CI_STATUS: readonly string[] = [
  '.###..+....',
  '.#+#.####..',
  '.###..+.#..',
  '..#.....#..',
  '..#.....#..',
  '..#.....#..',
  '..#.....#..',
  '..#.....#..',
  '.###...###.',
  '.#+#...#+#.',
  '.###...###.',
] as const;

const SPRITE_EXPENSE_RECEIPT: readonly string[] = [
  '....+++....',
  '...+.#.+...',
  '...........',
  '.#########.',
  '.#.......#.',
  '.#########.',
  '.#.......#.',
  '.#.##.++.#.',
  '.#.##....#.',
  '.#.......#.',
  '.#########.',
] as const;

// ============================================================================
// Card Evaluators (#31–40)
// ============================================================================

const CARD_SMART_DOORBELL: PackCardSpec = {
  id: 'smart_doorbell',
  domain: 'home_health_prod',
  name: 'Smart Doorbell',
  description: 'Front door doorbell ring or visitor detected via Ring, UniFi Protect, or Home Assistant.',
  tier: 'P0_URGENT',
  accentStyle: 'urgent',
  sprite: SPRITE_SMART_DOORBELL,
  notifyUrgency: 'critical',
  notifyCooldownMs: 30_000,
  intakeKeywords: [
    'doorbell',
    'front door',
    'ring',
    'unifi protect',
    'protect',
    'home assistant',
    'homekit',
    'nest hello',
    'eufy',
    'arlo',
    'wyze',
    'person at door',
    'visitor',
    'intercom',
    'porch',
    'package at door',
    'chime',
  ],
  sampleEvent: () => ({
    camera: 'Front Door',
    eventType: 'ring',
    visitor: 'Courier with package',
    source: 'UniFi Protect',
    canUnlock: true,
    ageSec: 5,
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.smart_doorbell;
    if (!isEventActive(ev, nowMs, 3 * 60_000)) return null;

    const camera = readStr(ev, ['camera', 'door', 'location', 'zone'], 'Front Door');
    const source = readStr(ev, ['source', 'app', 'provider'], 'Doorbell');
    const eventType = readStr(ev, ['eventType', 'kind', 'type'], 'ring').toLowerCase();
    const visitor = readStr(ev, ['visitor', 'person', 'label', 'title', 'body', 'message'], '');
    const canUnlock = readBool(ev, ['canUnlock', 'hasSmartLock']) ?? true;
    const age = formatAgeText(ev, nowMs, ['ageMin'], ['ageSec', 'elapsedSec']) ?? 'Just now';

    const actionNoun = eventType.includes('motion') || eventType.includes('person') ? 'Motion' : 'Ring';
    const isHome = worldState.place.currentPlaceCategory === 'HOME';
    const headline = visitor ? `${visitor}` : `Someone at ${camera}`;
    const eyebrow = `DOORBELL - ${camera.toUpperCase()}`;
    const summary = visitor ? `${camera}: ${visitor}` : `${actionNoun} at ${camera}`;
    const detail = `${source} - ${actionNoun} ${age}`;
    const secondary = canUnlock
      ? isHome
        ? 'Smart lock ready - Intercom live'
        : 'Away from home - Remote unlock ready'
      : 'Intercom mic ready on G2';

    return {
      id: 'smart_doorbell',
      domain: 'home_health_prod',
      tier: 'P0_URGENT',
      score: adjustScoreForWorldState(eventType.includes('ring') ? 0.98 : 0.92, worldState, { urgent: true }),
      accentStyle: 'urgent',
      sprite: SPRITE_SMART_DOORBELL,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Unlock/Ack | Hold: Speak',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [
          visitor ? `${camera} detected: ${visitor}` : `Visitor waiting at ${camera}`,
          secondary,
        ],
        tapLabel: 'UNLOCK/ACK',
        holdLabel: 'SPEAK',
      }),
      behavior: makeBehavior({
        tapCommand: 'home:doorbell_unlock_ack',
        holdCommand: 'home:doorbell_speak',
        notifyUrgency: 'critical',
        notifyCooldownMs: 30_000,
        notifyTitle: `${camera} Doorbell`,
        notifyDescription: visitor
          ? `${visitor} at ${camera} (${source}, ${age}).`
          : `${actionNoun} detected at ${camera} (${source}, ${age}).`,
      }),
    };
  },
};

const CARD_SMART_LOCK_OPEN: PackCardSpec = {
  id: 'smart_lock_open',
  domain: 'home_health_prod',
  name: 'Smart Lock Open',
  description: 'Front door or garage left unlocked or open after leaving home.',
  tier: 'P0_URGENT',
  accentStyle: 'urgent',
  sprite: SPRITE_SMART_LOCK_OPEN,
  notifyUrgency: 'critical',
  notifyCooldownMs: 120_000,
  intakeKeywords: [
    'smart lock',
    'unlocked',
    'door unlocked',
    'door open',
    'garage open',
    'garage door',
    'august',
    'yale',
    'schlage',
    'nuki',
    'aqara',
    'level lock',
    'home assistant',
    'homekit',
    'myq',
    'left open',
    'deadbolt',
    'security',
  ],
  sampleEvent: () => ({
    lockName: 'Front Door',
    state: 'unlocked',
    unlockedMin: 12,
    leftHome: true,
    distanceM: 320,
    source: 'Home Assistant',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.smart_lock_open;
    if (!isEventActive(ev, nowMs, 60 * 60_000)) return null;

    const rawState = readStr(ev, ['state', 'lockState', 'status'], 'unlocked').toLowerCase();
    if (
      rawState === 'locked' ||
      rawState === 'closed' ||
      readBool(ev, ['locked', 'closed']) === true
    ) {
      return null;
    }

    const lockName = readStr(ev, ['lockName', 'door', 'entity', 'device', 'title'], 'Front Door');
    const source = readStr(ev, ['source', 'app'], 'Home Assistant');
    const stateWord = rawState.includes('open') ? 'Open' : 'Unlocked';
    const unlockedMin = readNum(ev, ['unlockedMin', 'openMin', 'durationMin']);
    const inferredLeftHome =
      (worldState.place.currentPlaceCategory !== 'HOME' &&
        worldState.place.currentPlaceCategory !== 'UNKNOWN') ||
      worldState.place.walkedDistanceFromAnchorM >= 80;
    const leftHome = readBool(ev, ['leftHome', 'away']) ?? inferredLeftHome;
    const distanceM =
      readNum(ev, ['distanceM']) ??
      (worldState.place.walkedDistanceFromAnchorM >= 50
        ? Math.round(worldState.place.walkedDistanceFromAnchorM)
        : null);

    const durText = unlockedMin !== null ? formatDurationMin(unlockedMin) : null;
    const awayNote = leftHome
      ? distanceM !== null
        ? `Left home (${Math.round(distanceM)}m away)`
        : 'Left home'
      : 'Check entry lock';

    const eyebrow = `LOCK ALERT - ${stateWord.toUpperCase()}`;
    const summary = `${lockName} ${stateWord}`;
    const headline = `${lockName} Left ${stateWord}`;
    const detail = durText ? `${stateWord} for ${durText} - ${awayNote}` : `${source} - ${awayNote}`;
    const secondary = `Source: ${source} - Tap to lock remotely`;

    return {
      id: 'smart_lock_open',
      domain: 'home_health_prod',
      tier: 'P0_URGENT',
      score: adjustScoreForWorldState(leftHome ? 0.97 : 0.9, worldState, { urgent: true }),
      accentStyle: 'urgent',
      sprite: SPRITE_SMART_LOCK_OPEN,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Lock Now | Hold: Dismiss',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [
          durText
            ? `${lockName} has been ${stateWord.toLowerCase()} for ${durText}`
            : `${lockName} reported ${stateWord.toLowerCase()}`,
          `${awayNote} - ${source}`,
        ],
        tapLabel: 'LOCK NOW',
        holdLabel: 'DISMISS',
      }),
      behavior: makeBehavior({
        tapCommand: 'home:lock_now',
        holdCommand: 'home:lock_dismiss',
        notifyUrgency: 'critical',
        notifyCooldownMs: 120_000,
        notifyTitle: `${lockName} ${stateWord}`,
        notifyDescription: `${headline}. ${detail}.`,
      }),
    };
  },
};

const CARD_SERVER_ALERT: PackCardSpec = {
  id: 'server_alert',
  domain: 'home_health_prod',
  name: 'Server & Homelab Alert',
  description: 'Homelab, Keep, Prometheus, or Uptime Kuma service outage and threshold alert.',
  tier: 'P0_URGENT',
  accentStyle: 'urgent',
  sprite: SPRITE_SERVER_ALERT,
  notifyUrgency: 'critical',
  notifyCooldownMs: 180_000,
  intakeKeywords: [
    'keep',
    'keephq',
    'prometheus',
    'alertmanager',
    'uptime kuma',
    'grafana',
    'pagerduty',
    'opsgenie',
    'homelab',
    'proxmox',
    'kubernetes',
    'k8s',
    'docker',
    'nginx',
    'postgres',
    'server down',
    'service alert',
    'incident',
    '5xx',
    'disk full',
    'cpu high',
    'oom',
    'systemd',
    'datadog',
    'sentry',
  ],
  sampleEvent: () => ({
    service: 'postgres-primary',
    host: 'pve-node-01',
    severity: 'critical',
    metric: 'Disk 96% full (/var/lib/pg)',
    source: 'Keep / Prometheus',
    firingMin: 4,
    alertId: 'alrt_pg_disk_96',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.server_alert;
    if (!isEventActive(ev, nowMs, 30 * 60_000)) return null;

    const severityRaw = readStr(ev, ['severity', 'level', 'priority'], 'critical').toLowerCase();
    const isWarning = severityRaw === 'warning' || severityRaw === 'warn';
    const sevTag = isWarning ? 'WARN' : 'CRIT';
    const urgency: PackNotifyUrgency = isWarning ? 'high' : 'critical';

    const service = readStr(ev, ['service', 'alertname', 'monitor', 'job', 'title'], 'Homelab Service');
    const host = readStr(ev, ['host', 'instance', 'node', 'cluster'], '');
    const metric = readStr(ev, ['metric', 'message', 'body', 'summary', 'description'], 'Service threshold exceeded');
    const source = readStr(ev, ['source', 'app', 'provider'], 'Keep');
    const firingMin = readNum(ev, ['firingMin', 'downMin', 'durationMin']);
    const ageText =
      firingMin !== null
        ? `Firing ${formatDurationMin(firingMin)}`
        : formatAgeText(ev, nowMs, ['ageMin']) ?? 'Firing now';

    const eyebrow = `ALERT ${sevTag} - ${source.split('/')[0]!.trim().toUpperCase()}`;
    const summary = `${sevTag}: ${service}`;
    const headline = host ? `${service} @ ${host}` : service;
    const detail = metric;
    const desktopNote = worldState.continuity.activeHostName
      ? `${ageText} - ${worldState.continuity.activeHostName} online`
      : `${ageText} - ${source}`;

    return {
      id: 'server_alert',
      domain: 'home_health_prod',
      tier: 'P0_URGENT',
      score: adjustScoreForWorldState(isWarning ? 0.87 : 0.96, worldState, { urgent: !isWarning }),
      accentStyle: 'urgent',
      sprite: SPRITE_SERVER_ALERT,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary: desktopNote,
        footer: 'Tap: Ack Alert | Hold: Mute 1H',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail: `${source} - ${ageText}`,
        bodyLines: [metric, desktopNote],
        tapLabel: 'ACK ALERT',
        holdLabel: 'MUTE 1H',
      }),
      behavior: makeBehavior({
        tapCommand: 'ops:alert_ack',
        holdCommand: 'ops:alert_mute_1h',
        notifyUrgency: urgency,
        notifyCooldownMs: 180_000,
        notifyTitle: `[${sevTag}] ${service}`,
        notifyDescription: `${headline}: ${metric} (${source}, ${ageText}).`,
      }),
    };
  },
};

const CARD_WASHER_DRYER_DONE: PackCardSpec = {
  id: 'washer_dryer_done',
  domain: 'home_health_prod',
  name: 'Appliance Cycle Done',
  description: 'Washing machine, dryer, or dishwasher cycle finished notification.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'ambient',
  sprite: SPRITE_WASHER_DRYER_DONE,
  notifyUrgency: 'normal',
  notifyCooldownMs: 900_000,
  intakeKeywords: [
    'washer',
    'washing machine',
    'dryer',
    'tumble dryer',
    'laundry',
    'dishwasher',
    'cycle complete',
    'cycle finished',
    'cycle done',
    'smartthings',
    'thinq',
    'lg thinq',
    'miele',
    'home connect',
    'bosch',
    'appliance',
    'home assistant',
  ],
  sampleEvent: () => ({
    appliance: 'Washing Machine',
    cycle: 'Cotton 40C',
    doneMinAgo: 3,
    room: 'Laundry',
    source: 'Home Assistant',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.washer_dryer_done;
    if (!isEventActive(ev, nowMs, 90 * 60_000)) return null;

    const appliance = readStr(ev, ['appliance', 'device', 'machine', 'title'], 'Washing Machine');
    const cycle = readStr(ev, ['cycle', 'program', 'mode', 'body'], 'Cycle finished');
    const room = readStr(ev, ['room', 'location'], '');
    const source = readStr(ev, ['source', 'app'], 'Home Assistant');
    const doneAge = formatAgeText(ev, nowMs, ['doneMinAgo', 'ageMin', 'finishedMinAgo']) ?? 'Just finished';
    const progressPct = readNum(ev, ['progressPct', 'progress']);
    const progressRatio = progressPct !== null ? clamp01(progressPct > 1 ? progressPct / 100 : progressPct) : 1;

    const isHome =
      worldState.place.currentPlaceCategory === 'HOME' ||
      worldState.dominantSituation === 'RELAXING_HOME' ||
      worldState.dominantSituation === 'MORNING_ROUTINE';

    const eyebrow = 'APPLIANCE DONE';
    const summary = `${appliance} Done`;
    const headline = `${appliance} Finished`;
    const detail = `${cycle} - ${doneAge}`;
    const secondary = isHome
      ? room
        ? `Ready to unload in ${room}`
        : 'Ready to unload at home'
      : `Away - Unload when back (${source})`;

    return {
      id: 'washer_dryer_done',
      domain: 'home_health_prod',
      tier: 'P2_TIMELY_CONTEXT',
      score: adjustScoreForWorldState(isHome ? 0.72 : 0.62, worldState, { ambient: true }),
      accentStyle: 'ambient',
      sprite: SPRITE_WASHER_DRYER_DONE,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Got It | Hold: Snooze 15M',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [secondary, `Source: ${source}`],
        tapLabel: 'GOT IT',
        holdLabel: 'SNOOZE 15M',
        progressRatio,
      }),
      behavior: makeBehavior({
        tapCommand: 'home:appliance_ack',
        holdCommand: 'home:appliance_snooze_15m',
        notifyUrgency: 'normal',
        notifyCooldownMs: 900_000,
        notifyTitle: `${appliance} Done`,
        notifyDescription: `${cycle} finished (${doneAge}). ${secondary}.`,
      }),
    };
  },
};

const CARD_HIGH_HR_STRESS: PackCardSpec = {
  id: 'high_hr_stress',
  domain: 'home_health_prod',
  name: 'Elevated HR & Stress',
  description: 'Elevated resting heart rate or Even R1 stress spike with guided 60-second breathing.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_HIGH_HR_STRESS,
  notifyUrgency: 'high',
  notifyCooldownMs: 1_200_000,
  intakeKeywords: [
    'heart rate',
    'high hr',
    'elevated hr',
    'bpm',
    'stress',
    'hrv',
    'r1 ring',
    'even r1',
    'apple health',
    'healthkit',
    'oura',
    'whoop',
    'garmin',
    'breathing',
    'calm',
    'resting hr',
    'biometrics',
  ],
  sampleEvent: () => ({
    heartRateBpm: 108,
    baselineBpm: 66,
    hrvMs: 24,
    sustainedMin: 10,
    resting: true,
    source: 'Even R1 Ring',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.high_hr_stress;
    if (!isEventActive(ev, nowMs, 20 * 60_000)) return null;

    const explicitlyResting = readBool(ev, ['resting', 'stressAlert', 'force']) === true;
    if (worldState.dominantSituation === 'WORKOUT' && !explicitlyResting) {
      return null;
    }

    const bpm = readNum(ev, ['heartRateBpm', 'bpm', 'hr', 'heartRate']);
    const baseline = readNum(ev, ['baselineBpm', 'restingBaselineBpm']) ?? 68;
    const hrvMs = readNum(ev, ['hrvMs', 'hrv']);
    const sustainedMin = readNum(ev, ['sustainedMin', 'durationMin']);
    const source = readStr(ev, ['source', 'app'], worldState.hardware.ringConnected ? 'Even R1 Ring' : 'Biometrics');
    const customMsg = readStr(ev, ['message', 'body', 'title'], '');

    const deltaBpm = bpm !== null ? Math.round(bpm - baseline) : null;
    const progressRatio =
      bpm !== null ? clamp01((bpm - baseline) / 55) : clamp01((readNum(ev, ['stressScore']) ?? 75) / 100);

    const eyebrow = bpm !== null ? `ELEVATED HR - ${Math.round(bpm)} BPM` : 'STRESS SPIKE';
    const summary = bpm !== null ? `HR ${Math.round(bpm)} bpm - Breathe` : 'Elevated Stress';
    const headline =
      bpm !== null ? `Resting HR ${Math.round(bpm)} bpm` : customMsg || 'Elevated Stress Detected';

    const detailParts: string[] = [];
    if (deltaBpm !== null && deltaBpm > 0) detailParts.push(`+${deltaBpm} above baseline`);
    if (hrvMs !== null) detailParts.push(`HRV ${Math.round(hrvMs)}ms`);
    if (sustainedMin !== null) detailParts.push(`${Math.round(sustainedMin)}m at rest`);
    const detail = detailParts.length > 0 ? detailParts.join(' - ') : customMsg || `${source} stress spike`;
    const secondary = '60s box breathing: 4s in, 4s hold, 4s out';

    return {
      id: 'high_hr_stress',
      domain: 'home_health_prod',
      tier: 'P1_ACTIVE_ACTION',
      score: adjustScoreForWorldState(bpm !== null && bpm >= 115 ? 0.9 : 0.85, worldState),
      accentStyle: 'active',
      sprite: SPRITE_HIGH_HR_STRESS,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: 60s Breath | Hold: Dismiss',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [secondary, `Sensor: ${source}`],
        tapLabel: '60S BREATH',
        holdLabel: 'DISMISS',
        progressRatio,
      }),
      behavior: makeBehavior({
        tapCommand: 'health:start_breath_60s',
        holdCommand: 'health:stress_dismiss',
        notifyUrgency: 'high',
        notifyCooldownMs: 1_200_000,
        notifyTitle: headline,
        notifyDescription: `${detail}. Tap to start 60s guided breathing.`,
      }),
    };
  },
};

const CARD_SLEEP_WIND_DOWN: PackCardSpec = {
  id: 'sleep_wind_down',
  domain: 'home_health_prod',
  name: 'Sleep Wind-Down',
  description: 'Bedtime wind-down window to dim G2 lenses and enter quiet sleep mode.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_SLEEP_WIND_DOWN,
  notifyUrgency: 'low',
  notifyCooldownMs: 1_800_000,
  intakeKeywords: [
    'wind down',
    'wind-down',
    'bedtime',
    'sleep schedule',
    'sleep mode',
    'sleep focus',
    'good night',
    'lights out',
    'circadian',
    'oura bedtime',
    'apple health sleep',
    'bedtime reminder',
  ],
  sampleEvent: () => ({
    bedtimeLabel: '23:00',
    bedtimeInMin: 25,
    targetSleepHrs: 8,
    wakeLabel: '07:00',
    source: 'Sleep Schedule',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.sleep_wind_down;
    const hasEvent = ev !== undefined;

    if (hasEvent) {
      if (!isEventActive(ev, nowMs, 180 * 60_000)) return null;
    } else {
      if (worldState.dominantSituation === 'SLEEPING') return null;
      const atHome =
        worldState.place.currentPlaceCategory === 'HOME' ||
        worldState.dominantSituation === 'RELAXING_HOME';
      const sleepFocus = Boolean(
        worldState.etiquetteAndSafety.focusModeName &&
          /sleep|wind/i.test(worldState.etiquetteAndSafety.focusModeName),
      );
      const localHour = new Date(nowMs).getHours();
      const inBedtimeWindow = localHour >= 22 || localHour < 1;
      if (!sleepFocus && !(atHome && inBedtimeWindow)) return null;
    }

    const d = new Date(nowMs);
    const defaultMinUntil23 = Math.max(0, 23 * 60 - (d.getHours() * 60 + d.getMinutes()));
    const bedtimeLabel = ev ? readStr(ev, ['bedtimeLabel', 'bedtime', 'targetTime'], '23:00') : '23:00';
    const wakeLabel = ev ? readStr(ev, ['wakeLabel', 'wakeTime'], '07:00') : '07:00';
    const bedtimeInMin =
      (ev ? readNum(ev, ['bedtimeInMin', 'minutesToBed', 'inMin']) : null) ?? defaultMinUntil23;
    const targetHrs = (ev ? readNum(ev, ['targetSleepHrs', 'goalHours']) : null) ?? 8;
    const source = ev ? readStr(ev, ['source', 'app'], 'Sleep Schedule') : 'Ambient Routine';

    const timingLabel =
      bedtimeInMin > 0 ? `Bedtime in ${Math.round(bedtimeInMin)}m (${bedtimeLabel})` : `Past bedtime (${bedtimeLabel})`;
    const progressRatio = clamp01(1 - bedtimeInMin / 60);

    const eyebrow = 'SLEEP WIND-DOWN';
    const summary = bedtimeInMin > 0 ? `Bedtime in ${Math.round(bedtimeInMin)}m` : `Bedtime ${bedtimeLabel}`;
    const headline = 'Time to Wind Down';
    const detail = `${timingLabel} - Goal ${targetHrs}h`;
    const secondary = `Wake ${wakeLabel} - Dim G2 & mute non-urgent`;

    return {
      id: 'sleep_wind_down',
      domain: 'home_health_prod',
      tier: 'P3_AMBIENT_STATUS',
      score: adjustScoreForWorldState(hasEvent ? 0.56 : 0.52, worldState, { ambient: true }),
      accentStyle: 'ambient',
      sprite: SPRITE_SLEEP_WIND_DOWN,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Sleep Mode | Hold: +30M',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [
          `Dim HUD & silence alerts until ${wakeLabel}`,
          `Source: ${source}`,
        ],
        tapLabel: 'SLEEP MODE',
        holdLabel: '+30M',
        progressRatio,
      }),
      behavior: makeBehavior({
        tapCommand: 'health:enable_sleep_mode',
        holdCommand: 'health:wind_down_delay_30m',
        notifyUrgency: 'low',
        notifyCooldownMs: 1_800_000,
        notifyTitle: 'Sleep Wind-Down',
        notifyDescription: `${timingLabel}. Enable Sleep Mode to quiet G2 until ${wakeLabel}.`,
      }),
    };
  },
};

const CARD_MEDICATION_HABIT: PackCardSpec = {
  id: 'medication_habit',
  domain: 'home_health_prod',
  name: 'Medication & Habit',
  description: 'Daily supplement, medication dose, or recurring health habit reminder.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_MEDICATION_HABIT,
  notifyUrgency: 'high',
  notifyCooldownMs: 1_200_000,
  intakeKeywords: [
    'medication',
    'medicine',
    'pill',
    'pills',
    'supplement',
    'vitamins',
    'vitamin d',
    'magnesium',
    'creatine',
    'prescription',
    'dose',
    'habit',
    'streaks',
    'apple health medications',
    'medisafe',
    'water',
    'hydrate',
  ],
  sampleEvent: () => ({
    item: 'Magnesium + Vitamin D3',
    dosage: '400mg + 2000 IU',
    scheduleLabel: 'Evening Stack',
    streakDays: 14,
    dueMinAgo: 5,
    dosesTakenToday: 1,
    dosesTotalToday: 2,
    source: 'Health Habits',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.medication_habit;
    if (!isEventActive(ev, nowMs, 4 * 60 * 60_000)) return null;

    const item = readStr(ev, ['item', 'medication', 'supplement', 'habit', 'name', 'title'], 'Daily Supplement');
    const dosage = readStr(ev, ['dosage', 'dose', 'amount', 'body'], '');
    const scheduleLabel = readStr(ev, ['scheduleLabel', 'window', 'slot'], 'Daily Dose');
    const streakDays = readNum(ev, ['streakDays', 'streak']);
    const taken = readNum(ev, ['dosesTakenToday', 'completedToday']);
    const total = readNum(ev, ['dosesTotalToday', 'totalToday']);
    const dueAge = formatAgeText(ev, nowMs, ['dueMinAgo', 'overdueMin', 'ageMin']);
    const source = readStr(ev, ['source', 'app'], 'Health');

    const progressRatio =
      taken !== null && total !== null && total > 0 ? clamp01(taken / total) : undefined;

    const eyebrow = `HEALTH - ${scheduleLabel.toUpperCase()}`;
    const summary = `Take ${item}`;
    const headline = item;
    const detailParts: string[] = [];
    if (dosage) detailParts.push(dosage);
    if (dueAge) detailParts.push(`Due ${dueAge}`);
    const detail = detailParts.length > 0 ? detailParts.join(' - ') : `${scheduleLabel} due now`;

    const secParts: string[] = [];
    if (streakDays !== null && streakDays > 0) secParts.push(`${Math.round(streakDays)}d streak`);
    if (taken !== null && total !== null && total > 0) {
      secParts.push(`${Math.round(taken)}/${Math.round(total)} logged today`);
    }
    const secondary = secParts.length > 0 ? secParts.join(' - ') : `Reminder via ${source}`;

    return {
      id: 'medication_habit',
      domain: 'home_health_prod',
      tier: 'P1_ACTIVE_ACTION',
      score: adjustScoreForWorldState(0.83, worldState),
      accentStyle: 'active',
      sprite: SPRITE_MEDICATION_HABIT,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Taken | Hold: Snooze 20M',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [secondary, 'Tap R1 to mark dose taken'],
        tapLabel: 'TAKEN',
        holdLabel: 'SNOOZE 20M',
        ...(progressRatio !== undefined ? { progressRatio } : {}),
      }),
      behavior: makeBehavior({
        tapCommand: 'health:med_taken',
        holdCommand: 'health:med_snooze_20m',
        notifyUrgency: 'high',
        notifyCooldownMs: 1_200_000,
        notifyTitle: `Dose Due: ${item}`,
        notifyDescription: `${detail}. ${secondary}.`,
      }),
    };
  },
};

const CARD_POMODORO_BREAK: PackCardSpec = {
  id: 'pomodoro_break',
  domain: 'home_health_prod',
  name: 'Pomodoro Eye Break',
  description: 'Focus block complete — 5-minute eye rest and posture stretch reminder.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'ambient',
  sprite: SPRITE_POMODORO_BREAK,
  notifyUrgency: 'normal',
  notifyCooldownMs: 900_000,
  intakeKeywords: [
    'pomodoro',
    'focus block',
    'focus complete',
    'break time',
    'eye rest',
    '20-20-20',
    'stretch',
    'stand up',
    'session complete',
    'timer done',
    'forest',
    'session app',
    'flow timer',
    'be focused',
    'deep work',
  ],
  sampleEvent: () => ({
    blockLabel: 'Deep Work #2',
    focusMin: 50,
    breakMin: 5,
    blocksCompleted: 2,
    blocksTarget: 4,
    source: 'Focus Timer',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.pomodoro_break;
    const hasEvent = ev !== undefined;

    if (hasEvent) {
      if (!isEventActive(ev, nowMs, 25 * 60_000)) return null;
    } else {
      const deepWorkDwellOk =
        worldState.dominantSituation === 'DEEP_WORK' &&
        worldState.continuity.atDeskActive &&
        worldState.situationDwellMs >= 50 * 60_000 &&
        !worldState.calendar.inActiveMeeting &&
        !worldState.continuity.desktopCallActive &&
        !worldState.etiquetteAndSafety.isOnPhoneCall;
      if (!deepWorkDwellOk) return null;
    }

    const dwellMin = Math.max(25, Math.round(worldState.situationDwellMs / 60_000));
    const blockLabel = ev
      ? readStr(ev, ['blockLabel', 'sessionName', 'title'], 'Focus Block')
      : 'Deep Work Block';
    const focusMin = (ev ? readNum(ev, ['focusMin', 'durationMin']) : null) ?? dwellMin;
    const breakMin = (ev ? readNum(ev, ['breakMin', 'restMin']) : null) ?? 5;
    const completed = ev ? readNum(ev, ['blocksCompleted', 'completed']) : null;
    const target = ev ? readNum(ev, ['blocksTarget', 'target']) : null;
    const host = worldState.continuity.activeHostName;
    const progressRatio =
      completed !== null && target !== null && target > 0 ? clamp01(completed / target) : 1;

    const eyebrow = 'FOCUS BLOCK DONE';
    const summary = `${Math.round(breakMin)}m Eye Rest Break`;
    const headline = `${Math.round(focusMin)}m Focus Complete`;
    const detail = `${blockLabel} - Take a ${Math.round(breakMin)}m eye break`;
    const secondary =
      completed !== null && target !== null
        ? `Block ${Math.round(completed)}/${Math.round(target)} - Look 20ft away`
        : host
          ? `Step away from ${host} - Look 20ft away`
          : '20-20-20 rule: look 20ft away & stretch';

    return {
      id: 'pomodoro_break',
      domain: 'home_health_prod',
      tier: 'P2_TIMELY_CONTEXT',
      score: adjustScoreForWorldState(hasEvent ? 0.74 : 0.69, worldState, { ambient: true }),
      accentStyle: 'ambient',
      sprite: SPRITE_POMODORO_BREAK,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Start 5M | Hold: +15M Work',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [secondary, 'Tap to start 5m break timer'],
        tapLabel: 'START 5M',
        holdLabel: '+15M WORK',
        progressRatio,
      }),
      behavior: makeBehavior({
        tapCommand: 'prod:break_start_5m',
        holdCommand: 'prod:focus_extend_15m',
        notifyUrgency: 'normal',
        notifyCooldownMs: 900_000,
        notifyTitle: `${Math.round(focusMin)}m Focus Complete`,
        notifyDescription: `Take a ${Math.round(breakMin)}m eye rest break or extend work +15m.`,
      }),
    };
  },
};

const CARD_PR_CI_STATUS: PackCardSpec = {
  id: 'pr_ci_status',
  domain: 'home_health_prod',
  name: 'GitHub PR & CI Status',
  description: 'GitHub pull request review requested or CI build passed/failed alert.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_PR_CI_STATUS,
  notifyUrgency: 'high',
  notifyCooldownMs: 300_000,
  intakeKeywords: [
    'github',
    'pull request',
    'pr #',
    'review requested',
    'ci failed',
    'ci passed',
    'build failed',
    'build passed',
    'github actions',
    'workflow failed',
    'workflow succeeded',
    'checks failed',
    'checks passed',
    'merge',
    'gitlab',
    'buildkite',
    'circleci',
    'vercel',
    'linear',
  ],
  sampleEvent: () => ({
    repo: 'even-contextos',
    prNumber: 142,
    prTitle: 'Add G2 ambient card deck',
    eventKind: 'ci_failed',
    author: 'alex',
    workflow: 'typecheck & vitest',
    checksPassed: 6,
    checksTotal: 7,
    source: 'GitHub',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.pr_ci_status;
    if (!isEventActive(ev, nowMs, 120 * 60_000)) return null;

    const repo = readStr(ev, ['repo', 'repository', 'project'], 'repo');
    const prNumber = readNum(ev, ['prNumber', 'number', 'pr']);
    const prTitle = readStr(ev, ['prTitle', 'title', 'subject'], 'Pull Request Update');
    const rawKind = readStr(
      ev,
      ['eventKind', 'ciStatus', 'status', 'action', 'body'],
      'review_requested',
    ).toLowerCase();
    const author = readStr(ev, ['author', 'sender', 'actor'], '');
    const workflow = readStr(ev, ['workflow', 'checkName', 'job'], '');
    const checksPassed = readNum(ev, ['checksPassed', 'passedChecks']);
    const checksTotal = readNum(ev, ['checksTotal', 'totalChecks']);
    const source = readStr(ev, ['source', 'app'], 'GitHub');

    const isFailed = /fail|error|broken|red/.test(rawKind);
    const isPassed = !isFailed && /pass|success|green|approved|merged/.test(rawKind);
    const isReview = !isFailed && !isPassed;

    const statusBadge = isFailed ? 'CI FAILED' : isPassed ? 'CI PASSED' : 'PR REVIEW';
    const urgency: PackNotifyUrgency = isPassed ? 'normal' : 'high';
    const prRef = prNumber !== null ? `${repo}#${Math.round(prNumber)}` : repo;
    const checksStr =
      checksPassed !== null && checksTotal !== null && checksTotal > 0
        ? `${Math.round(checksPassed)}/${Math.round(checksTotal)} checks`
        : null;
    const progressRatio =
      checksPassed !== null && checksTotal !== null && checksTotal > 0
        ? clamp01(checksPassed / checksTotal)
        : isPassed
          ? 1
          : isFailed
            ? 0.25
            : undefined;

    const eyebrow = `${statusBadge} - ${repo.toUpperCase()}`;
    const summary = prNumber !== null ? `${statusBadge} #${Math.round(prNumber)}` : `${statusBadge}: ${repo}`;
    const headline = prNumber !== null ? `#${Math.round(prNumber)} ${prTitle}` : prTitle;

    const detailParts: string[] = [];
    if (workflow) detailParts.push(workflow);
    if (checksStr) detailParts.push(checksStr);
    if (isReview && author) detailParts.push(`by @${author}`);
    if (detailParts.length === 0) detailParts.push(`${prRef} via ${source}`);
    const detail = detailParts.join(' - ');

    const host = worldState.continuity.activeHostName;
    const secondary = host
      ? `${prRef} - Open on ${host}`
      : author
        ? `${prRef} by @${author}`
        : `${prRef} - ${source}`;

    return {
      id: 'pr_ci_status',
      domain: 'home_health_prod',
      tier: 'P1_ACTIVE_ACTION',
      score: adjustScoreForWorldState(isFailed ? 0.87 : isReview ? 0.83 : 0.74, worldState),
      accentStyle: 'active',
      sprite: SPRITE_PR_CI_STATUS,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary,
        footer: 'Tap: Open/Ack | Hold: Snooze',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [
          secondary,
          isFailed ? 'Build failed - tap to open logs' : isReview ? 'Review requested on PR' : 'All CI checks green',
        ],
        tapLabel: 'OPEN/ACK',
        holdLabel: 'SNOOZE',
        ...(progressRatio !== undefined ? { progressRatio } : {}),
      }),
      behavior: makeBehavior({
        tapCommand: 'dev:pr_open_ack',
        holdCommand: 'dev:pr_snooze',
        notifyUrgency: urgency,
        notifyCooldownMs: 300_000,
        notifyTitle: `${statusBadge}: ${prRef}`,
        notifyDescription: `${prTitle} (${detail}).`,
      }),
    };
  },
};

const CARD_EXPENSE_RECEIPT: PackCardSpec = {
  id: 'expense_receipt',
  domain: 'home_health_prod',
  name: 'Card Tap & Expense',
  description: 'Card tap, Apple Pay purchase, or bank transaction alert with instant fraud flag.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'ambient',
  sprite: SPRITE_EXPENSE_RECEIPT,
  notifyUrgency: 'normal',
  notifyCooldownMs: 60_000,
  intakeKeywords: [
    'apple pay',
    'wallet',
    'card tap',
    'transaction',
    'purchase',
    'charged',
    'payment',
    'receipt',
    'bank',
    'amex',
    'chase',
    'visa',
    'mastercard',
    'up bank',
    'commbank',
    'monzo',
    'revolut',
    'wise',
    'stripe',
    'spent',
    'merchant',
  ],
  sampleEvent: () => ({
    merchant: 'Blue Bottle Coffee',
    amount: 6.5,
    currency: 'USD',
    cardLast4: '4821',
    category: 'Dining',
    method: 'Apple Pay',
    source: 'Wallet',
  }),
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = events.expense_receipt;
    if (!isEventActive(ev, nowMs, 30 * 60_000)) return null;

    const merchant = readStr(ev, ['merchant', 'payee', 'vendor', 'title'], 'Card Charge');
    const currency = readStr(ev, ['currency', 'currencyCode'], 'USD');
    const amountNum = readNum(ev, ['amount', 'total', 'value']);
    const rawBody = readStr(ev, ['amountText', 'body', 'message'], '');
    const extractedAmt = rawBody.match(/(?:A\$|C\$|NZ\$|S\$|USD |AUD |EUR |GBP |\$)\d+(?:,\d{3})*(?:\.\d{2})?/)?.[0] ?? null;
    const amountLabel =
      amountNum !== null ? formatCurrencyAscii(amountNum, currency) : extractedAmt ?? 'Charged';

    const cardLast4 = readStr(ev, ['cardLast4', 'last4', 'card'], '');
    const method = readStr(ev, ['method', 'paymentMethod', 'source', 'app'], 'Apple Pay');
    const category = readStr(ev, ['category'], '');
    const age = formatAgeText(ev, nowMs, ['ageMin']) ?? 'Just now';

    const eyebrow = method.toUpperCase().includes('PAY') ? 'APPLE PAY TAP' : 'CARD CHARGE';
    const summary = `${amountLabel} ${merchant}`;
    const headline = `${amountLabel} - ${merchant}`;
    const detailParts: string[] = [method];
    if (cardLast4) detailParts.push(`x${cardLast4}`);
    if (category) detailParts.push(category);
    const detail = detailParts.join(' - ');

    const placeHint =
      worldState.place.currentPlaceLabel && worldState.place.currentPlaceCategory !== 'UNKNOWN'
        ? `Near ${worldState.place.currentPlaceLabel} - ${age}`
        : `${age} - Hold to flag unknown charge`;

    return {
      id: 'expense_receipt',
      domain: 'home_health_prod',
      tier: 'P2_TIMELY_CONTEXT',
      score: adjustScoreForWorldState(amountNum !== null && amountNum >= 200 ? 0.82 : 0.75, worldState),
      accentStyle: 'ambient',
      sprite: SPRITE_EXPENSE_RECEIPT,
      widget: makeWidget({
        eyebrow,
        summary,
        headline,
        detail,
        secondary: placeHint,
        footer: 'Tap: OK | Hold: Flag',
      }),
      overlay: makeOverlay({
        eyebrow,
        headline,
        detail,
        bodyLines: [placeHint, 'Tap OK to confirm, hold to flag'],
        tapLabel: 'OK',
        holdLabel: 'FLAG',
      }),
      behavior: makeBehavior({
        tapCommand: 'finance:expense_ok',
        holdCommand: 'finance:expense_flag',
        notifyUrgency: 'normal',
        notifyCooldownMs: 60_000,
        notifyTitle: `${amountLabel} at ${merchant}`,
        notifyDescription: `${detail} (${age}). Tap OK or hold to flag.`,
      }),
    };
  },
};

// ============================================================================
// Exported Pack Registry (#31–40)
// ============================================================================

export const HOME_HEALTH_CARD_PACK: readonly PackCardSpec[] = [
  CARD_SMART_DOORBELL,
  CARD_SMART_LOCK_OPEN,
  CARD_SERVER_ALERT,
  CARD_WASHER_DRYER_DONE,
  CARD_HIGH_HR_STRESS,
  CARD_SLEEP_WIND_DOWN,
  CARD_MEDICATION_HABIT,
  CARD_POMODORO_BREAK,
  CARD_PR_CI_STATUS,
  CARD_EXPENSE_RECEIPT,
] as const;
