/**
 * Pure LVGL-safe text formatter for Even Realities G2 (576x288 monochrome green waveguide).
 *
 * Enforces every verified G2 firmware rendering constraint:
 *  - Invisible transparent standby uses a single space `' '` in a full-canvas 576x288 container
 *    (NEVER `"\n"` which triggers firmware's overflow scrollbar tick!).
 *  - No trailing `\n` on rendered card payloads.
 *  - Replaces/strips unsupported emoji & unmapped Unicode glyphs so nothing silently vanishes.
 *  - Uses verified G2 LVGL box-drawing (`╭─╮│╰─╯`) + symbols (`•`, `·`, `→`, `✓`, `♪`, `●`)
 *    inside a borderless text container so every transition stays ~83ms flicker-free via
 *    `textContainerUpgrade`.
 *  - Enforces strict UTF-8 byte caps: <= 999B page text, <= 63B list item, <= 32B menu item.
 */

import type {
  ActiveCardView,
  CardFamily,
  DayMapSnapshot,
  DecisionTrace,
  MicHandoffState,
  SituationState,
} from '@contextos/core';
import type { GlassesTelemetrySnapshot } from './glassesSensors.js';
import type { NewsBriefItem } from './relayTransport.js';

export const STANDBY_BLANK_CONTENT = ' ';
export const PAGE_TEXT_MAX_BYTES = 999;
export const LIST_ITEM_MAX_BYTES = 63;
export const MENU_ITEM_MAX_BYTES = 32;

// Inner box width calibrated for G2 proportional LVGL font inside 576px canvas
const BOX_INNER_COLS = 36;
const TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

const GLYPH_REPLACEMENTS: Array<[RegExp, string]> = [
  [/[\u{1F3B5}\u{1F3B6}]/gu, '♪'],
  [/[\u{1F44D}]/gu, '+'],
  [/[\u{1F44E}]/gu, '-'],
  [/[\u2705\u2714\u2611]/gu, '✓'],
  [/[\u279C\u27A1\u21D2]/gu, '→'],
  [/[\u2B05\u21D0]/gu, '←'],
  [/[\u{1F399}\u{1F3A4}]/gu, '●'],
  [/[\u{1F327}\u2614\u26C8]/gu, '*'],
  [/[\u{1F4CD}\u{1F9ED}]/gu, '@'],
  [/[\u26A0\u{1F6A8}]/gu, '!'],
  [/[\u201C\u201D\u00AB\u00BB]/g, '"'],
  [/[\u2018\u2019]/g, "'"],
  [/[\u2013\u2014]/g, '-'],
  [/\u2026/g, '...'],
  [/\u00A0/g, ' '],
];

// Verified glyphs present in Even G2 firmware's baked LVGL font
const ALLOWED_EXTRA_GLYPHS = new Set([
  '╭',
  '╮',
  '╰',
  '╯',
  '─',
  '│',
  '•',
  '·',
  '→',
  '←',
  '↗',
  '›',
  '✓',
  '√',
  '★',
  '▶',
  '♪',
  '●',
  '○',
  '°',
  '×',
  '±',
]);

export function utf8Bytes(value: string): number {
  if (TEXT_ENCODER) return TEXT_ENCODER.encode(value).length;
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

/**
 * Truncates `value` strictly within `maxBytes` UTF-8 bytes without splitting multi-byte codepoints.
 */
export function truncateUtf8Bytes(value: string, maxBytes: number, suffix = '...'): string {
  if (maxBytes <= 0) return '';
  if (utf8Bytes(value) <= maxBytes) return value;

  const suffixBytes = utf8Bytes(suffix);
  const useSuffix = suffixBytes < maxBytes;
  const budget = useSuffix ? maxBytes - suffixBytes : maxBytes;

  let out = '';
  let used = 0;
  for (const ch of value) {
    const chBytes = utf8Bytes(ch);
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return useSuffix ? `${out.trimEnd()}${suffix}` : out;
}

/**
 * Sanitizes arbitrary text into strictly LVGL-renderable G2 glyphs.
 * Strips emojis, U+2300 technical symbols, block/quadrant glyphs, and control chars.
 */
export function sanitizeLvglText(raw: string, preserveNewlines = false): string {
  let text = raw;
  for (const [pattern, replacement] of GLYPH_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === '\n' && preserveNewlines) {
      out += '\n';
      continue;
    }
    if (ch === '\r' || ch === '\t') {
      out += ' ';
      continue;
    }
    if (cp >= 0x20 && cp <= 0x7e) {
      out += ch;
      continue;
    }
    if (ALLOWED_EXTRA_GLYPHS.has(ch)) {
      out += ch;
    }
  }

  if (preserveNewlines) {
    return out
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trimEnd())
      .join('\n')
      .replace(/\n+$/g, '');
  }
  return out.replace(/\s+/g, ' ').trim();
}

function familyGlyph(family: CardFamily): string {
  switch (family) {
    case 'music':
      return '♪';
    case 'walk_nav':
    case 'commute_eta':
      return '→';
    case 'weather_shift':
      return '*';
    case 'voice_ambient':
      return '●';
    case 'meeting_prep':
    case 'place_arrival':
    case 'focus_nudge':
    default:
      return '•';
  }
}

function fitCols(raw: string, maxCols: number): string {
  const clean = sanitizeLvglText(raw, false);
  const chars = Array.from(clean);
  if (chars.length <= maxCols) return clean;
  if (maxCols <= 3) return chars.slice(0, maxCols).join('');
  return `${chars.slice(0, maxCols - 3).join('').trimEnd()}...`;
}

function wrapLines(raw: string, maxCols: number, maxLines: number): string[] {
  const clean = sanitizeLvglText(raw, false);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let cur = '';

  for (const word of words) {
    if (!cur) {
      cur = word.length > maxCols ? fitCols(word, maxCols) : word;
      continue;
    }
    if (cur.length + 1 + word.length <= maxCols) {
      cur += ` ${word}`;
    } else {
      lines.push(cur);
      if (lines.length >= maxLines) break;
      cur = word.length > maxCols ? fitCols(word, maxCols) : word;
    }
  }

  if (lines.length < maxLines && cur) {
    lines.push(cur);
  } else if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = fitCols(lines[maxLines - 1], maxCols);
  }
  return lines;
}

function fitColsPreservingSpacing(raw: string, maxCols: number): string {
  const chars = Array.from(raw.trim());
  if (chars.length <= maxCols) return chars.join('');
  if (maxCols <= 3) return chars.slice(0, maxCols).join('');
  return `${chars.slice(0, maxCols - 3).join('').trimEnd()}...`;
}

function buildBoxFrame(innerLines: string[], leadingBlankLines = 2): string {
  const safeLines = innerLines.map((line) => fitColsPreservingSpacing(line, BOX_INNER_COLS));
  const width = Math.max(24, ...safeLines.map((l) => Array.from(l).length));
  const barWidth = Math.max(32, Math.min(BOX_INNER_COLS, width));
  const top = `╭${'─'.repeat(barWidth + 2)}╮`;
  const bottom = `╰${'─'.repeat(barWidth + 2)}╯`;
  const body = safeLines.map((l) => `│ ${l}`);
  const prefix = leadingBlankLines > 0 ? '\n'.repeat(leadingBlankLines) : '';
  const assembled = `${prefix}${top}\n${body.join('\n')}\n${bottom}`;
  return enforcePageByteCap(assembled);
}

export function enforcePageByteCap(content: string): string {
  const noTrailingNewline = content.replace(/\n+$/g, '');
  if (!noTrailingNewline) return STANDBY_BLANK_CONTENT;
  return truncateUtf8Bytes(noTrailingNewline, PAGE_TEXT_MAX_BYTES, '...');
}

export interface FormattedG2Frame {
  content: string;
  textColor: 0 | 1 | 2 | 3 | 4;
}

/**
 * Formats an ephemeral 3s ambient card (or its extended scrolled state with inline rating footer)
 * inside the lower-central reading band of the 576x288 G2 canvas.
 */
export function formatCardForG2(active: ActiveCardView): FormattedG2Frame {
  const color = clampTextColor(active.textColor);

  // Brief confirmation pill after an action or explicit feedback
  if (active.ackMessage) {
    const ack = fitCols(active.ackMessage, BOX_INNER_COLS);
    return {
      content: buildBoxFrame([ack], 3),
      textColor: color,
    };
  }

  const glyph = familyGlyph(active.card.family);
  const cleanEyebrow = sanitizeLvglText(active.card.eyebrow, false).toUpperCase();
  const eyebrow = cleanEyebrow.includes(glyph) ? cleanEyebrow : `${glyph} ${cleanEyebrow}`;
  const headlineLines = wrapLines(active.card.headline, BOX_INNER_COLS, 2);
  const detail = fitCols(active.card.detail, BOX_INNER_COLS);

  const lines: string[] = [eyebrow, ...headlineLines];
  if (detail) lines.push(detail);

  if (active.showInlineRating) {
    // Extended view: show selectable actions + inline rating footer [+ Good] [- Less] [Mute]
    const actions = active.card.actions;
    const sel = active.selectedActionIndex;

    const actionChips = actions.slice(0, 3).map((act, idx) => {
      const label = fitCols(act.label, 12);
      return idx === sel ? `[>${label}]` : `[${label}]`;
    });
    if (actionChips.length > 0) {
      lines.push(actionChips.join(' '));
    }

    const ratingLabels = ['+ Good', '- Less', 'Mute'];
    const ratingStart = actions.length;
    const ratingFooter = ratingLabels
      .map((lbl, idx) => {
        const activeIdx = ratingStart + idx;
        return activeIdx === sel ? `[>${lbl}]` : `[${lbl}]`;
      })
      .join('  ');
    lines.push(ratingFooter);
  } else {
    // Standard concise 3s glance action bar
    const primaryHint = sanitizeLvglText(active.inputHint, false) || 'Ring tap: OK';
    lines.push(`${primaryHint}  •  Scroll: More`);
  }

  return {
    content: buildBoxFrame(lines, 2),
    textColor: color,
  };
}

/**
 * Formats the G2 4-Mic -> Mac/PC Live Dictation Capture Pill.
 * Displays target host + live elapsed timer, strictly the last 6 rolling words, and tap hints.
 */
export function formatDictationPill(params: {
  hostName: string;
  elapsedSec: number;
  partialTranscript: string;
  state: MicHandoffState;
  noisyWarning?: boolean;
}): FormattedG2Frame {
  const sec = Math.max(0, Math.floor(params.elapsedSec));
  const mins = Math.floor(sec / 60);
  const rem = String(sec % 60).padStart(2, '0');
  const host = fitCols(params.hostName || 'Mac', 16);
  const noiseTag = params.noisyWarning ? ' !Noise' : '';
  const header = `● Mic -> ${host}  ${mins}:${rem}${noiseTag}`;

  let transcriptLine = 'Listening...';
  if (params.state === 'ARMING_BLE_MIC' || params.state === 'REQUESTED') {
    transcriptLine = 'Arming G2 4-mic array...';
  } else if (params.state === 'FINALIZING') {
    transcriptLine = 'Sending to cursor...';
  } else {
    const clean = sanitizeLvglText(params.partialTranscript, false);
    if (clean) {
      const words = clean.split(' ').filter(Boolean);
      const lastSix = words.slice(-6).join(' ');
      transcriptLine = words.length > 6 ? `... ${lastSix}` : lastSix;
    }
  }

  const lines = [header, fitCols(transcriptLine, BOX_INNER_COLS), 'Tap: Send · 2xTap: Cancel'];
  return {
    content: buildBoxFrame(lines, 2),
    textColor: 4,
  };
}

/**
 * Enforces G2 ListContainerProperty item constraints: single line, LVGL-safe, <= 63 UTF-8 bytes.
 */
export function formatListItem(label: string): string {
  const clean = sanitizeLvglText(label, false);
  return truncateUtf8Bytes(clean || '-', LIST_ITEM_MAX_BYTES, '...');
}

/**
 * Enforces SDK 0.0.16 MenuContainerProperty item constraints: single line, LVGL-safe, <= 32 UTF-8 bytes.
 */
export function formatMenuItem(label: string): string {
  const clean = sanitizeLvglText(label, false);
  return truncateUtf8Bytes(clean || '-', MENU_ITEM_MAX_BYTES, '...');
}

/**
 * Builds native ListContainerProperty items for the interactive Today Summary view (max 20 items, <= 63B each).
 */
export function formatSummaryListItems(snapshot: DayMapSnapshot): string[] {
  const ws = snapshot.worldState;
  const items: string[] = [];

  items.push(formatListItem('← Back to Dashboard'));
  const sit = formatSituationName(ws.dominantSituation);
  const place = ws.place.currentPlaceLabel ?? ws.place.currentPlaceCategory;
  items.push(formatListItem(`Now: ${sit} · ${place}`));

  const interPct = Math.round(ws.interruptibilityScore * 100);
  items.push(
    formatListItem(
      `Budget: ${snapshot.attentionBudget.shortTokens.toFixed(1)}/${snapshot.attentionBudget.shortCap} · I=${interPct}%`,
    ),
  );

  if (ws.calendar.nextMeetingTitle && ws.calendar.nextMeetingStartsInSec !== null) {
    const mins = Math.max(0, Math.round(ws.calendar.nextMeetingStartsInSec / 60));
    items.push(formatListItem(`Next: ${ws.calendar.nextMeetingTitle} (${mins}m)`));
  }

  if (ws.media.isPlaying && ws.media.title) {
    items.push(formatListItem(`♪ ${ws.media.title}${ws.media.artist ? ` - ${ws.media.artist}` : ''}`));
  }

  if (ws.continuity.activeHostName) {
    items.push(formatListItem(`Desk: ${ws.continuity.activeHostName} (${ws.continuity.primarySurface})`));
  }

  items.push(formatListItem('● Start G2 Mic Dictation'));

  const recentPresented = snapshot.decisions.filter((d) => d.decision === 'PRESENTED').slice(0, 6);
  for (const dec of recentPresented) {
    const badge = dec.explicitRating === 'up' ? '+' : dec.explicitRating === 'down' ? '-' : '•';
    items.push(formatListItem(`${badge} ${dec.headline}`));
  }

  items.push(formatListItem('○ Hide to Clear Glass'));
  items.push(formatListItem('Exit ContextOS'));
  return items.slice(0, 20);
}

export type DashboardRowAction =
  | 'held_suggestion'
  | 'music'
  | 'news'
  | 'route'
  | 'calendar'
  | 'dictate'
  | 'summary'
  | 'trainer'
  | 'test_cards'
  | 'calibrate_lookup'
  | 'clear_glass';

export interface DashboardRenderPayload {
  mainText: string;
  statText: string;
  items: string[];
  rowActions: DashboardRowAction[];
  heldDecision: DecisionTrace | null;
}

export function formatSituationName(sit: SituationState): string {
  switch (sit) {
    case 'SLEEPING':
      return 'Sleeping';
    case 'MORNING_ROUTINE':
      return 'Morning';
    case 'COMMUTING_WALK':
      return 'Walking';
    case 'COMMUTING_TRANSIT':
      return 'Transit';
    case 'DRIVING':
      return 'Driving';
    case 'DEEP_WORK':
      return 'Deep Work';
    case 'IN_MEETING':
      return 'In Meeting';
    case 'IN_CONVERSATION':
      return 'Conversation';
    case 'ERRAND_WALK':
      return 'Errand Walk';
    case 'WORKOUT':
      return 'Workout';
    case 'RELAXING_HOME':
      return 'Home Relax';
    case 'SOCIAL_OUTING':
      return 'Out & About';
    case 'TRAVELING_NEW_CITY':
      return 'Traveling';
    case 'TRANSITIONING':
    default:
      return 'Ambient Ready';
  }
}

function formatClockLine(nowMs: number): string {
  const d = new Date(nowMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${hh}:${mm}  ${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`;
}

function formatPlaceName(snapshot: DayMapSnapshot): string {
  const raw =
    snapshot.worldState.place.currentPlaceLabel ?? snapshot.worldState.place.currentPlaceCategory ?? 'Here';
  if (!raw || raw.toLowerCase() === 'unknown') return 'Ambient';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Finds the best context card that ContextOS evaluated recently and held back (e.g., quiet/focus/budget)
 * so when the user proactively taps or looks up, the Dashboard surfaces what they most likely wanted!
 */
export function pickHeldBackSuggestion(snapshot: DayMapSnapshot, nowMs: number): DecisionTrace | null {
  const cutoffMs = nowMs - 30 * 60_000;
  let best: DecisionTrace | null = null;
  let bestScore = -Infinity;

  for (const dec of snapshot.decisions) {
    if (dec.timestampMs < cutoffMs) continue;
    if (dec.decision !== 'SUPPRESSED') continue;
    if (dec.explicitRating === 'down') continue;
    if (dec.reasonCode === 'EXPLICIT_USER_NEVER_RULE' || dec.reasonCode === 'HARD_SUPPRESS_CROSSING') {
      continue;
    }
    const recencyBonus = Math.max(0, 1 - (nowMs - dec.timestampMs) / (30 * 60_000)) * 0.25;
    const score = dec.banditScore + recencyBonus;
    if (score > bestScore) {
      bestScore = score;
      best = dec;
    }
  }
  return best;
}

/**
 * Formats the 3-container Context-Aware Native Even G2 Dashboard:
 *  - Top-Left (`dash_main`, 368x98): Clock + Date, Dynamic Context Spotlight (Music / Held Card /
 *    Meeting / Weather / Situation), Secondary Live Glance (News / Place / Host) — strictly 3 lines!
 *  - Top-Right (`dash_stat`, 184x98): G2/R1 Battery, Interruptibility, Look-Up/Pin mode — strictly 3 lines!
 *  - Bottom (`dash_list`, 560x176): Native scrollable context-ranked tiles (Music, For You held suggestion,
 *    Live News Briefs, Route, Next Meeting, Dictate, Behavior Map, Brain Trainer, 3s Cards, Calibrate, Clear)
 */
export function formatDashboardPayload(params: {
  snapshot: DayMapSnapshot;
  telemetry: GlassesTelemetrySnapshot;
  news?: NewsBriefItem[];
  nowMs?: number;
  pinned: boolean;
  bannerAlert?: string | null;
}): DashboardRenderPayload {
  const nowMs = params.nowMs ?? Date.now();
  const ws = params.snapshot.worldState;
  const tel = params.telemetry;
  const news = params.news ?? [];
  const topNews = news[0] ?? null;
  const heldDecision = pickHeldBackSuggestion(params.snapshot, nowMs);

  const place = formatPlaceName(params.snapshot);
  const sit = formatSituationName(ws.dominantSituation);
  const meetingSoonMins =
    ws.calendar.nextMeetingTitle && ws.calendar.nextMeetingStartsInSec !== null
      ? Math.max(0, Math.round(ws.calendar.nextMeetingStartsInSec / 60))
      : null;
  const rainSoon =
    ws.weather.precipNext15mMmPerHr > 0.5 && ws.weather.rainStartsInMin !== null
      ? ws.weather.rainStartsInMin
      : null;

  // Top-Left Card (368px wide -> ~26 cols max, strictly 3 lines so zero overflow scrollbar!)
  const line1 = fitCols(formatClockLine(nowMs), 26);

  let line2Raw = `${place} · ${sit}`;
  let line2Kind: 'alert' | 'music' | 'held' | 'meeting' | 'rain' | 'place' = 'place';

  if (params.bannerAlert) {
    line2Raw = params.bannerAlert;
    line2Kind = 'alert';
  } else if (ws.media.isPlaying && ws.media.title) {
    line2Raw = `♪ ${ws.media.title}${ws.media.artist ? ` - ${ws.media.artist}` : ''}`;
    line2Kind = 'music';
  } else if (heldDecision) {
    line2Raw = `• ${heldDecision.headline}`;
    line2Kind = 'held';
  } else if (meetingSoonMins !== null && meetingSoonMins <= 25 && ws.calendar.nextMeetingTitle) {
    line2Raw = `• ${meetingSoonMins}m: ${ws.calendar.nextMeetingTitle}`;
    line2Kind = 'meeting';
  } else if (rainSoon !== null) {
    line2Raw = `* Rain in ${rainSoon}m · ${ws.weather.precipNext15mMmPerHr.toFixed(1)}mm`;
    line2Kind = 'rain';
  }

  let line3Raw = '';
  if (line2Kind !== 'rain' && rainSoon !== null) {
    line3Raw = `* Rain in ${rainSoon}m`;
  } else if (line2Kind !== 'meeting' && meetingSoonMins !== null && ws.calendar.nextMeetingTitle) {
    line3Raw = `Next ${meetingSoonMins}m: ${ws.calendar.nextMeetingTitle}`;
  } else if (line2Kind !== 'held' && heldDecision) {
    line3Raw = `Held: ${heldDecision.headline}`;
  } else if (topNews) {
    line3Raw = `News: ${topNews.title}`;
  } else if (line2Kind !== 'place') {
    line3Raw = `${place} · ${sit}`;
  } else if (ws.continuity.activeHostName) {
    line3Raw = `● ${ws.continuity.activeHostName} ready`;
  } else {
    line3Raw = 'Clear · Context ready';
  }

  const line2 = fitCols(line2Raw, 26);
  const line3 = fitCols(line3Raw, 26);
  const mainText = enforcePageByteCap(`${line1}\n${line2}\n${line3}`);

  // Top-Right Card (184px wide -> ~13 cols max, strictly 3 lines!)
  const battLine = fitCols(`G2 ${tel.batteryLevel}%${tel.ringConnected ? ' · R1' : ''}`, 13);
  const interPct = Math.round(ws.interruptibilityScore * 100);
  const focusLabel = interPct >= 65 ? 'Open' : interPct >= 35 ? 'Light' : 'Focus';
  const focusLine = fitCols(`${focusLabel} · ${interPct}%`, 13);
  let modeLine = 'LookUp: OFF';
  if (tel.isLookingUp && !params.pinned) {
    modeLine = '• GLANCE UP';
  } else if (params.pinned) {
    modeLine = '● PINNED';
  } else if (tel.lookUpConfig.enabled) {
    modeLine = tel.lookUpConfig.calibratedLookUp ? 'LookUp: CAL' : 'LookUp: ON';
  }
  const statText = enforcePageByteCap(`${battLine}\n${focusLine}\n${fitCols(modeLine, 13)}`);

  // Dynamic Context-Aware Intent Ranking for Scrollable Dashboard Tiles
  const hour = new Date(nowMs).getHours();
  const isNewsPrimeTime =
    ws.dominantSituation === 'RELAXING_HOME' ||
    ws.dominantSituation === 'MORNING_ROUTINE' ||
    ws.dominantSituation === 'TRANSITIONING' ||
    ws.dominantSituation === 'COMMUTING_TRANSIT' ||
    hour < 10 ||
    hour >= 17;
  const isWalking =
    ws.dominantSituation === 'COMMUTING_WALK' ||
    ws.dominantSituation === 'ERRAND_WALK' ||
    ws.dominantSituation === 'COMMUTING_TRANSIT' ||
    ws.dominantSituation === 'TRAVELING_NEW_CITY';

  const musicLabel =
    ws.media.isPlaying && ws.media.title
      ? `♪ Now: ${ws.media.title}${ws.media.artist ? ` - ${ws.media.artist}` : ''}`
      : ws.media.title
        ? `♪ Paused: ${ws.media.title}`
        : '♪ Music Controls (Skip / Pause)';

  const newsLabel = topNews
    ? `• News (${topNews.source}): ${topNews.title}`
    : '• News Briefs (World & Tech)';

  const predicted = ws.place.predictedNextPlaces[0];
  const topPlace = predicted?.label ?? params.snapshot.places[0]?.label;
  const etaSuffix =
    predicted?.etaSeconds != null ? ` (${Math.max(1, Math.round(predicted.etaSeconds / 60))}m)` : '';
  const routeLabel = isWalking
    ? `→ Walk Nav: ${topPlace ?? 'Suggested Route'}${etaSuffix}`
    : `→ Route ETA: ${topPlace ?? 'Commute Preview'}${etaSuffix}`;

  const calLabel =
    meetingSoonMins !== null && ws.calendar.nextMeetingTitle
      ? `• Next (${meetingSoonMins}m): ${ws.calendar.nextMeetingTitle}`
      : '• Schedule: Calendar Clear';

  const hostName = ws.continuity.activeHostName ?? 'MacBook Pro';
  const dictateLabel = `● Dictate to ${hostName} (G2 Mic)`;

  const recentCount = params.snapshot.decisions.length;
  const trainerLabel =
    recentCount > 0 ? `✓ Train Brain (${recentCount} cards: + / -)` : '✓ Train Brain (+ / - Feedback)';

  const calStatus = tel.lookUpConfig.calibratedLookUp ? 'Recalibrate' : 'Calibrate';
  const lookUpCalLabel = `○ ${calStatus} Look-Up Angle`;

  const entries: Array<{ action: DashboardRowAction; label: string; priority: number }> = [
    {
      action: 'music',
      label: musicLabel,
      priority: ws.media.isPlaying ? 120 : ws.media.title ? 74 : 58,
    },
    {
      action: 'news',
      label: newsLabel,
      priority: isNewsPrimeTime ? 96 : 76,
    },
    {
      action: 'route',
      label: routeLabel,
      priority: isWalking ? 105 : 64,
    },
    {
      action: 'calendar',
      label: calLabel,
      priority: meetingSoonMins !== null && meetingSoonMins <= 30 ? 112 : 62,
    },
    {
      action: 'dictate',
      label: dictateLabel,
      priority: ws.dominantSituation === 'DEEP_WORK' ? 98 : 56,
    },
    { action: 'summary', label: "• Today's Behavior Map & Budget", priority: 50 },
    { action: 'trainer', label: trainerLabel, priority: 45 },
    { action: 'test_cards', label: '→ Preview 3s Proactive Cards', priority: 38 },
    { action: 'calibrate_lookup', label: lookUpCalLabel, priority: 28 },
    { action: 'clear_glass', label: '○ Hide to Clear Glass (2xTap)', priority: 10 },
  ];

  // If ContextOS quietly held back a relevant suggestion while lenses stayed clear,
  // proactively surface it right at the top when the user opens the Dashboard!
  if (heldDecision) {
    entries.push({
      action: 'held_suggestion',
      label: `• For You: ${heldDecision.headline} (${heldDecision.family})`,
      priority: 115,
    });
  }

  entries.sort((a, b) => b.priority - a.priority);

  return {
    mainText,
    statText,
    items: entries.map((e) => formatListItem(e.label)),
    rowActions: entries.map((e) => e.action),
    heldDecision,
  };
}

export function formatNewsListItems(news: NewsBriefItem[], live: boolean): string[] {
  const items: string[] = [
    formatListItem('← Back to Dashboard'),
    formatListItem(live ? '• Refresh Live Headlines' : '• Retry Live News Fetch'),
  ];
  for (const item of news.slice(0, 10)) {
    items.push(formatListItem(`${item.source}: ${item.title}`));
  }
  items.push(formatListItem('○ Hide to Clear Glass'));
  return items.slice(0, 20);
}

export function formatNewsReaderFrame(
  item: NewsBriefItem,
  index: number,
  total: number,
): FormattedG2Frame {
  const header = `NEWS ${index + 1}/${total} · ${sanitizeLvglText(item.source, false).toUpperCase()}`;
  const titleLines = wrapLines(item.title, BOX_INNER_COLS, 2);
  const summaryLines =
    item.summary && item.summary.toLowerCase() !== item.title.toLowerCase()
      ? wrapLines(item.summary, BOX_INNER_COLS, 2)
      : [];
  const lines = [
    fitCols(header, BOX_INNER_COLS),
    ...titleLines,
    ...summaryLines,
    'Tap: Next Story · 2xTap: Back',
  ];
  return {
    content: buildBoxFrame(lines, 1),
    textColor: 4,
  };
}

export function formatMusicListItems(snapshot: DayMapSnapshot): string[] {
  const m = snapshot.worldState.media;
  const nowLine = m.title
    ? `♪ ${m.title}${m.artist ? ` - ${m.artist}` : ''}`
    : '♪ No active track synced';
  return [
    formatListItem('← Back to Dashboard'),
    formatListItem(nowLine),
    formatListItem('→ Next Track'),
    formatListItem(m.isPlaying ? '• Pause Playback' : '• Resume Playback'),
    formatListItem('← Previous Track'),
    formatListItem('+ More Music Cards (Train Up)'),
    formatListItem('- Fewer Music Cards (Train Down)'),
    formatListItem('○ Hide to Clear Glass'),
  ];
}

export function formatCalendarListItems(snapshot: DayMapSnapshot): string[] {
  const cal = snapshot.worldState.calendar;
  const items: string[] = [formatListItem('← Back to Dashboard')];
  if (cal.nextMeetingTitle && cal.nextMeetingStartsInSec !== null) {
    const mins = Math.max(0, Math.round(cal.nextMeetingStartsInSec / 60));
    items.push(formatListItem(`• ${cal.nextMeetingTitle}`));
    items.push(formatListItem(`Starts in ${mins} min${cal.nextMeetingIsInPerson ? ' · In-Person' : ''}`));
    if (cal.nextMeetingBrief) items.push(formatListItem(cal.nextMeetingBrief));
    items.push(formatListItem('→ Pop 3s Meeting Prep Card'));
  } else {
    items.push(formatListItem('✓ No upcoming meetings right now'));
    items.push(formatListItem('→ Pop Sample Meeting Prep Card'));
  }
  items.push(formatListItem('● Dictate Note to Mac'));
  items.push(formatListItem('○ Hide to Clear Glass'));
  return items;
}

export function formatTrainerListItems(decisions: DecisionTrace[]): string[] {
  const items: string[] = [formatListItem('← Back to Dashboard')];
  if (decisions.length === 0) {
    items.push(formatListItem('No cards yet - try Preview 3s Cards'));
    return items;
  }
  for (const dec of decisions.slice(0, 14)) {
    const badge =
      dec.explicitRating === 'up'
        ? '+'
        : dec.explicitRating === 'down'
          ? '-'
          : dec.decision === 'PRESENTED'
            ? '•'
            : 'x';
    items.push(formatListItem(`${badge} ${dec.headline} (${dec.family})`));
  }
  return items;
}

export function formatTrainerRateItems(decision: DecisionTrace): string[] {
  const sit = formatSituationName(decision.situation);
  const items: string[] = [
    formatListItem('← Back to Brain Trainer'),
    formatListItem(`+ Helpful: ${decision.headline}`),
    formatListItem('- Less like this'),
    formatListItem(`x Mute ${decision.family} in ${sit}`),
  ];
  if (decision.explicitRating) {
    items.push(formatListItem('← Undo previous rating'));
  }
  return items;
}

export function formatTestCardListItems(): string[] {
  return [
    formatListItem('← Back to Dashboard'),
    formatListItem('♪ Pop 3s Card: New Song Playing'),
    formatListItem('→ Pop 3s Card: Walk Route ETA'),
    formatListItem('• Pop 3s Card: Meeting in 10m'),
    formatListItem('* Pop 3s Card: Rain Shift Alert'),
  ];
}

export function formatCalibrationFrame(
  step: 'neutral' | 'lookup' | 'done' | 'error',
  telemetry: GlassesTelemetrySnapshot,
): FormattedG2Frame {
  const imuStr = telemetry.lastImu
    ? `IMU ${telemetry.lastImu.x.toFixed(1)}, ${telemetry.lastImu.y.toFixed(1)}, ${telemetry.lastImu.z.toFixed(1)}`
    : 'Waiting for G2 IMU stream...';

  if (step === 'neutral') {
    return {
      content: buildBoxFrame(
        [
          'LOOK-UP CALIBRATION (1/2)',
          'Look straight ahead naturally',
          imuStr,
          'Ring Tap: Save Level · 2xTap: Back',
        ],
        2,
      ),
      textColor: 4,
    };
  }
  if (step === 'lookup') {
    return {
      content: buildBoxFrame(
        [
          'LOOK-UP CALIBRATION (2/2)',
          'Tilt head UP to glance position',
          imuStr,
          'Ring Tap: Save Look-Up · 2xTap: Back',
        ],
        2,
      ),
      textColor: 4,
    };
  }
  if (step === 'error') {
    return {
      content: buildBoxFrame(
        [
          'CALIBRATION NEEDS MORE TILT',
          'Tilt head higher or wait for IMU',
          imuStr,
          'Tap: Retry · 2xTap: Back',
        ],
        2,
      ),
      textColor: 4,
    };
  }
  return {
    content: buildBoxFrame(
      ['✓ LOOK-UP ANGLE SAVED', 'Glance up anytime from Clear Glass', 'Returning to Dashboard...'],
      2,
    ),
    textColor: 4,
  };
}

export function clampTextColor(value: number | undefined): 0 | 1 | 2 | 3 | 4 {
  if (value === undefined || !Number.isFinite(value)) return 4;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  if (rounded === 1) return 1;
  if (rounded === 2) return 2;
  if (rounded === 3) return 3;
  return 4;
}
