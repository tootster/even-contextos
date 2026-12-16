import type { WorldState } from '../types.js';

export type CommsCardId =
  | 'vip_email'
  | 'calendar_invite'
  | 'group_chat_burst'
  | 'voice_memo_ready'
  | 'slack_dm_mention'
  | 'birthday_reminder'
  | 'call_eta_callback'
  | 'shared_location_arrival'
  | 'contact_nearby'
  | 'social_check_in';

export type PackCardTier =
  | 'P0_URGENT'
  | 'P1_ACTIVE_ACTION'
  | 'P2_TIMELY_CONTEXT'
  | 'P3_AMBIENT_STATUS';

export type PackAccentStyle = 'urgent' | 'active' | 'ambient';

export type PackNotifyUrgency = 'critical' | 'high' | 'normal' | 'low' | 'none';

export interface PackEvaluatedCard {
  id: string;
  domain: string;
  tier: PackCardTier;
  score: number;
  accentStyle: PackAccentStyle;
  sprite: readonly string[];
  widget: {
    eyebrow: string;
    summary: string;
    headline: string;
    detail: string;
    secondary: string;
    footer: string;
  };
  overlay: {
    eyebrow: string;
    headline: string;
    detail: string;
    bodyLines: [string, string];
    tapLabel: string;
    holdLabel: string;
    progressRatio?: number;
  };
  behavior: {
    tapCommand: string;
    holdCommand: string;
    notifyUrgency: PackNotifyUrgency;
    notifyCooldownMs: number;
    notifyTitle: string;
    notifyDescription: string;
    quickReplies?: string[];
  };
}

export interface PackCardSpec {
  id: CommsCardId;
  domain: 'comms_social';
  name: string;
  description: string;
  tier: PackCardTier;
  accentStyle: PackAccentStyle;
  sprite: readonly string[];
  notifyUrgency: PackNotifyUrgency;
  notifyCooldownMs: number;
  intakeKeywords: readonly string[];
  evaluate: (ctx: {
    worldState: WorldState;
    events: Record<string, Record<string, unknown>>;
    nowMs: number;
  }) => PackEvaluatedCard | null;
  sampleEvent: () => Record<string, unknown>;
}

// ============================================================================
// Pure LVGL-Safe ASCII & UTF-8 Byte Helpers
// ============================================================================

const TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

const ASCII_NORMALIZATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u201C\u201D\u00AB\u00BB]/g, '"'],
  [/[\u2018\u2019\u2032]/g, "'"],
  [/[\u2013\u2014\u2212]/g, '-'],
  [/[\u2022\u00B7\u25CF\u25CB]/g, '|'],
  [/\u2026/g, '...'],
  [/\u2192/g, '->'],
  [/\u2190/g, '<-'],
  [/\u00A0/g, ' '],
];

function cleanAscii(raw: string): string {
  let text = raw;
  for (const [pattern, replacement] of ASCII_NORMALIZATIONS) {
    text = text.replace(pattern, replacement);
  }
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += text[i];
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function utf8ByteLength(value: string): number {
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

function fitUtf8(raw: string, maxBytes: number): string {
  const cleaned = cleanAscii(raw);
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(cleaned) <= maxBytes) return cleaned;

  const suffix = maxBytes > 6 ? '...' : '';
  const budget = maxBytes - utf8ByteLength(suffix);
  let out = '';
  let used = 0;
  for (const ch of cleaned) {
    const chBytes = utf8ByteLength(ch);
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return `${out.trimEnd()}${suffix}`;
}

function splitTwoLines(raw: string, maxLineLen: number, fallbackSecond: string): [string, string] {
  const cleaned = cleanAscii(raw);
  if (!cleaned) {
    return [fitUtf8(fallbackSecond, maxLineLen), ''];
  }
  if (cleaned.length <= maxLineLen) {
    return [cleaned, fitUtf8(fallbackSecond, maxLineLen)];
  }
  const slice = cleaned.slice(0, maxLineLen + 1);
  const breakIdx = slice.lastIndexOf(' ');
  const splitAt = breakIdx >= Math.floor(maxLineLen * 0.45) ? breakIdx : maxLineLen;
  const line1 = cleaned.slice(0, splitAt).trim();
  const rest = cleaned.slice(splitAt).trim();
  return [fitUtf8(line1, maxLineLen), fitUtf8(rest || fallbackSecond, maxLineLen)];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 1000) / 1000;
}

// ============================================================================
// Event Extraction & Context Scoring Helpers
// ============================================================================

function getActiveEvent(
  events: Record<string, Record<string, unknown>>,
  id: CommsCardId,
  nowMs: number,
  maxTtlSec: number,
): Record<string, unknown> | null {
  const ev = events[id];
  if (!ev || typeof ev !== 'object' || Object.keys(ev).length === 0) {
    return null;
  }
  if (ev.dismissed === true || ev.active === false || ev.resolved === true) {
    return null;
  }
  const snoozedUntilMs = readNum(ev, ['snoozedUntilMs']);
  if (snoozedUntilMs !== null && nowMs < snoozedUntilMs) {
    return null;
  }
  const expiresAtMs = readNum(ev, ['expiresAtMs']);
  if (expiresAtMs !== null && expiresAtMs > 0 && nowMs > expiresAtMs) {
    return null;
  }
  const receivedAtMs = readNum(ev, ['receivedAtMs', 'timestampMs', 'updatedAtMs']);
  if (receivedAtMs !== null && nowMs >= receivedAtMs) {
    const ageSec = (nowMs - receivedAtMs) / 1000;
    if (ageSec > maxTtlSec) {
      return null;
    }
  }
  return ev;
}

function readStr(ev: Record<string, unknown>, keys: readonly string[], fallback = ''): string {
  for (const key of keys) {
    const value = ev[key];
    if (typeof value === 'string') {
      const cleaned = cleanAscii(value);
      if (cleaned.length > 0) return cleaned;
    }
  }
  return cleanAscii(fallback);
}

function readNum(ev: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = ev[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

function readBool(ev: Record<string, unknown>, keys: readonly string[], fallback = false): boolean {
  for (const key of keys) {
    const value = ev[key];
    if (typeof value === 'boolean') return value;
  }
  return fallback;
}

function readStrList(ev: Record<string, unknown>, keys: readonly string[]): string[] {
  for (const key of keys) {
    const value = ev[key];
    if (Array.isArray(value)) {
      const cleaned = value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => fitUtf8(item, 48))
        .filter((item) => item.length > 0);
      if (cleaned.length > 0) return cleaned;
    }
  }
  return [];
}

function resolveAgeSec(ev: Record<string, unknown>, nowMs: number, defaultAgeSec = 60): number {
  const explicitAge = readNum(ev, ['ageSec', 'elapsedSec']);
  if (explicitAge !== null && explicitAge >= 0) return explicitAge;
  const receivedAtMs = readNum(ev, ['receivedAtMs', 'timestampMs', 'updatedAtMs']);
  if (receivedAtMs !== null && nowMs >= receivedAtMs) {
    return Math.max(0, Math.floor((nowMs - receivedAtMs) / 1000));
  }
  return defaultAgeSec;
}

function formatAgeLabel(ageSec: number): string {
  if (ageSec < 60) return 'just now';
  const mins = Math.floor(ageSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function formatDurationSec(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m === 0) return `${rem}s`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatDistanceM(distanceM: number): string {
  const d = Math.max(10, Math.round(distanceM));
  if (d < 1000) return `${d}m`;
  return `${(d / 1000).toFixed(1)}km`;
}

function firstNameOf(fullName: string): string {
  const trimmed = cleanAscii(fullName);
  const parts = trimmed.split(' ');
  return parts[0] || trimmed;
}

function applyCommsWorldStateMod(
  baseScore: number,
  ws: WorldState,
  opts: {
    urgent?: boolean;
    ambient?: boolean;
    preferWalk?: boolean;
    preferEveningHome?: boolean;
    preferDesk?: boolean;
    nowMs?: number;
  } = {},
): number {
  let score = baseScore;
  const es = ws.etiquetteAndSafety;

  if (es.isCinemaMode || ws.dominantSituation === 'SLEEPING') {
    score -= opts.urgent ? 0.42 : 0.36;
  }
  if (es.isDrivingSafetyLock) {
    score -= opts.urgent ? 0.25 : 0.32;
  }
  if (es.isCrossingStreet) {
    score -= 0.14;
  }
  if (ws.calendar.inActiveMeeting || es.isSpeakingOrInConversation) {
    score -= opts.urgent ? 0.12 : 0.18;
  }
  if (es.isFocusModeActive) {
    score -= opts.urgent ? 0.06 : 0.11;
  }
  if (opts.ambient && ws.dominantSituation === 'DEEP_WORK') {
    score -= 0.12;
  }
  if (
    opts.preferWalk &&
    (ws.motion.outdoorWalkActive ||
      ws.dominantSituation === 'ERRAND_WALK' ||
      ws.dominantSituation === 'COMMUTING_WALK' ||
      ws.dominantSituation === 'SOCIAL_OUTING' ||
      ws.dominantSituation === 'TRAVELING_NEW_CITY')
  ) {
    score += 0.1;
  }
  if (
    opts.preferDesk &&
    ws.continuity.atDeskActive &&
    !ws.calendar.inActiveMeeting &&
    !es.isSpeakingOrInConversation
  ) {
    score += 0.03;
  }
  if (opts.preferEveningHome) {
    if (
      ws.dominantSituation === 'RELAXING_HOME' ||
      ws.dominantSituation === 'TRANSITIONING' ||
      ws.place.currentPlaceCategory === 'HOME'
    ) {
      score += 0.08;
    }
    if (typeof opts.nowMs === 'number') {
      const hour = new Date(opts.nowMs).getHours();
      if (hour >= 17 && hour <= 22) {
        score += 0.08;
      }
    }
  }
  if (ws.breakpointScore >= 0.65 && !es.isDrivingSafetyLock && !es.isCinemaMode) {
    score += 0.04;
  }

  score += (ws.interruptibilityScore - 0.5) * (opts.ambient ? 0.12 : 0.08);
  return clamp01(score);
}

// ============================================================================
// 11x11 Pixel-Art Sprites (# = bright, + = mid, . = off)
// ============================================================================

const SPRITE_VIP_EMAIL: readonly string[] = [
  '..#..#..#..',
  '..#######..',
  '...........',
  '###########',
  '##.......##',
  '#.#.....#.#',
  '#..#...#..#',
  '#...#.#...#',
  '#..+.#.+..#',
  '#.+.....+.#',
  '###########',
];

const SPRITE_CALENDAR_INVITE: readonly string[] = [
  '..#.....#..',
  '.#########.',
  '.##+++++##.',
  '.#.......#.',
  '.#...#...#.',
  '.#...#...#.',
  '.#.#####.#.',
  '.#...#...#.',
  '.#...#...#.',
  '.#########.',
  '...........',
];

const SPRITE_GROUP_CHAT_BURST: readonly string[] = [
  '...........',
  '.+++++.....',
  '+.....+....',
  '+..#######.',
  '++#.......#',
  '.+#.#.#.#.#',
  '..#.......#',
  '...#######.',
  '........##.',
  '.........#.',
  '...........',
];

const SPRITE_VOICE_MEMO_READY: readonly string[] = [
  '.....#.....',
  '...+.#.+...',
  '.#.+.#.+.#.',
  '.#.+.#.+.#.',
  '...+.#.+...',
  '.....#.....',
  '...........',
  '.#########.',
  '.+++++++...',
  '.#####.....',
  '...........',
];

const SPRITE_SLACK_DM_MENTION: readonly string[] = [
  '...........',
  '...#####...',
  '..#.....#..',
  '.#..###..#.',
  '.#.#...#.#.',
  '.#.#...#.#.',
  '.#..###.##.',
  '..#........',
  '...#####+..',
  '...........',
  '...........',
];

const SPRITE_BIRTHDAY_REMINDER: readonly string[] = [
  '..#..#..#..',
  '..+..+..+..',
  '..+..+..+..',
  '.#########.',
  '.#.#.#.#.#.',
  '.#########.',
  '.#+++++++#.',
  '.#+++++++#.',
  '.#########.',
  '###########',
  '...........',
];

const SPRITE_CALL_ETA_CALLBACK: readonly string[] = [
  '......#....',
  '.##..##++..',
  '####..#..+.',
  '###......+.',
  '.##......+.',
  '..##.......',
  '...##.##...',
  '....#####..',
  '.....#####.',
  '......###..',
  '...........',
];

const SPRITE_SHARED_LOCATION_ARRIVAL: readonly string[] = [
  '...#####...',
  '..##...##..',
  '.##.....##.',
  '.##..+..##.',
  '..##...##..',
  '...##.##...',
  '....###....',
  '.....#.....',
  '..++...++..',
  '.+.......+.',
  '..+++++++..',
];

const SPRITE_CONTACT_NEARBY: readonly string[] = [
  '........+..',
  '.###.....+.',
  '.###..#..+.',
  '.###...#..+',
  '.......#..+',
  '.###...#..+',
  '#####.#..+.',
  '#####....+.',
  '#####...+..',
  '#####......',
  '...........',
];

const SPRITE_SOCIAL_CHECK_IN: readonly string[] = [
  '...........',
  '..##...##..',
  '.#..#.#..#.',
  '#....#....#',
  '#..++.....#',
  '#..+......#',
  '.#.......#.',
  '..#.....#..',
  '...#...#...',
  '....#.#....',
  '.....#.....',
];

// ============================================================================
// Pack 2: Comms & Social (Cards #21-#30)
// ============================================================================

const VIP_EMAIL_CARD: PackCardSpec = {
  id: 'vip_email',
  domain: 'comms_social',
  name: 'VIP Email',
  description: 'Urgent or VIP email arrived requiring quick acknowledgment or snooze.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'urgent',
  sprite: SPRITE_VIP_EMAIL,
  notifyUrgency: 'high',
  notifyCooldownMs: 5 * 60_000,
  intakeKeywords: [
    'vip_email',
    'mail',
    'gmail',
    'outlook',
    'superhuman',
    'spark',
    'fastmail',
    'hey mail',
    'email',
    'urgent email',
    'vip sender',
    'subject:',
    'inbox',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'vip_email', nowMs, 4 * 3600);
    if (!ev) return null;

    const sender = readStr(ev, ['sender', 'from', 'senderName', 'title'], 'VIP Sender');
    const senderEmail = readStr(ev, ['senderEmail', 'fromEmail', 'handle'], '');
    const subject = readStr(ev, ['subject', 'subtitle', 'headline'], 'Urgent email');
    const snippet = readStr(ev, ['snippet', 'preview', 'body', 'message', 'text'], '');
    const app = readStr(ev, ['app', 'source', 'client'], 'Mail');
    const isUrgent = readBool(ev, ['urgent', 'isUrgent'], true);
    const isVip = readBool(ev, ['isVip', 'vip'], true);
    const ageSec = resolveAgeSec(ev, nowMs, 60);
    const ageLabel = formatAgeLabel(ageSec);
    const quickReplies = readStrList(ev, ['quickReplies']);

    let base = 0.76;
    if (isUrgent) base += 0.06;
    if (isVip) base += 0.03;
    if (ageSec <= 300) base += 0.03;
    else if (ageSec > 3600) base -= 0.08;

    const score = applyCommsWorldStateMod(base, worldState, {
      urgent: isUrgent,
      preferDesk: true,
    });

    const eyebrowText = isUrgent ? 'VIP EMAIL' : 'PRIORITY MAIL';
    const [line1, line2] = splitTwoLines(
      snippet || subject,
      44,
      senderEmail ? `${app} | ${senderEmail}` : `${app} | VIP Inbox`,
    );

    return {
      id: 'vip_email',
      domain: 'comms_social',
      tier: 'P1_ACTIVE_ACTION',
      score,
      accentStyle: isUrgent ? 'urgent' : 'active',
      sprite: SPRITE_VIP_EMAIL,
      widget: {
        eyebrow: fitUtf8(eyebrowText, 32),
        summary: fitUtf8(`${firstNameOf(sender)}: ${subject}`, 32),
        headline: fitUtf8(sender, 42),
        detail: fitUtf8(subject, 48),
        secondary: fitUtf8(snippet || `${app} | ${ageLabel}`, 48),
        footer: 'TAP: QUICK ACK | HOLD: SNOOZE',
      },
      overlay: {
        eyebrow: fitUtf8(`${eyebrowText} | ${ageLabel.toUpperCase()}`, 32),
        headline: fitUtf8(sender, 36),
        detail: fitUtf8(subject, 46),
        bodyLines: [line1, line2],
        tapLabel: 'QUICK ACK',
        holdLabel: 'SNOOZE',
      },
      behavior: {
        tapCommand: 'email_quick_ack',
        holdCommand: 'snooze_card',
        notifyUrgency: isUrgent ? 'high' : 'normal',
        notifyCooldownMs: 5 * 60_000,
        notifyTitle: fitUtf8(`VIP Email: ${sender}`, 48),
        notifyDescription: fitUtf8(snippet ? `${subject} - ${snippet}` : subject, 96),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : [
                'Got it, reviewing now',
                'On it shortly',
                'Will reply after this meeting',
                'Sounds good, thanks!',
              ],
      },
    };
  },
  sampleEvent: () => ({
    sender: 'Elena Vance',
    senderEmail: 'elena@sequoia.example',
    subject: 'Q4 Board Deck Sign-Off',
    snippet: 'Need your final numbers before 3 PM partner review.',
    app: 'Superhuman',
    isVip: true,
    urgent: true,
    ageSec: 45,
  }),
};

const CALENDAR_INVITE_CARD: PackCardSpec = {
  id: 'calendar_invite',
  domain: 'comms_social',
  name: 'Calendar Invite',
  description: 'New calendar invitation awaiting your RSVP response.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_CALENDAR_INVITE,
  notifyUrgency: 'normal',
  notifyCooldownMs: 15 * 60_000,
  intakeKeywords: [
    'calendar_invite',
    'calendar',
    'google calendar',
    'apple calendar',
    'fantastical',
    'notion calendar',
    'invitation',
    'invited you',
    'rsvp',
    'new event',
    'meeting invite',
    'ics',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'calendar_invite', nowMs, 12 * 3600);
    if (!ev) return null;

    const rsvpStatus = readStr(ev, ['rsvpStatus', 'selfResponse', 'status'], 'pending').toLowerCase();
    if (rsvpStatus === 'accepted' || rsvpStatus === 'declined' || rsvpStatus === 'canceled') {
      return null;
    }

    const eventTitle = readStr(ev, ['eventTitle', 'title', 'subject'], 'New Meeting Invite');
    const organizer = readStr(ev, ['organizer', 'sender', 'from'], 'Organizer');
    const whenLabel = readStr(ev, ['whenLabel', 'timeLabel', 'startTimeLabel', 'subtitle'], 'Upcoming');
    const durationMin = readNum(ev, ['durationMin', 'lengthMin']);
    const location = readStr(ev, ['location', 'where', 'conferenceApp'], 'Virtual');
    const attendeeCount = readNum(ev, ['attendeeCount', 'guests']);
    const hasConflict = readBool(ev, ['hasConflict', 'conflict'], false);
    const conflictTitle = readStr(ev, ['conflictTitle'], '');
    const startsInMin = readNum(ev, ['startsInMin']);

    let base = 0.62;
    if (startsInMin !== null && startsInMin <= 180) base += 0.07;
    if (hasConflict) base += 0.05;

    const score = applyCommsWorldStateMod(base, worldState, {
      preferDesk: true,
    });

    const durPart = durationMin !== null && durationMin > 0 ? ` (${Math.round(durationMin)}m)` : '';
    const guestPart =
      attendeeCount !== null && attendeeCount > 0 ? ` | ${Math.round(attendeeCount)} guests` : '';
    const conflictLine = hasConflict
      ? `Conflict: ${conflictTitle || 'Overlaps existing block'}`
      : 'Schedule is open for this slot';
    const compactWhen = whenLabel.replace(/^Tomorrow\b/i, 'Tmrw').replace(/:00\s*/g, '');

    return {
      id: 'calendar_invite',
      domain: 'comms_social',
      tier: 'P2_TIMELY_CONTEXT',
      score,
      accentStyle: 'active',
      sprite: SPRITE_CALENDAR_INVITE,
      widget: {
        eyebrow: fitUtf8(hasConflict ? 'INVITE | CONFLICT' : 'CALENDAR INVITE', 32),
        summary: fitUtf8(`${compactWhen}: ${eventTitle}`, 32),
        headline: fitUtf8(eventTitle, 42),
        detail: fitUtf8(`${whenLabel}${durPart} | ${organizer}`, 48),
        secondary: fitUtf8(hasConflict ? conflictLine : `${location}${guestPart}`, 48),
        footer: 'TAP: ACCEPT | HOLD: MAYBE',
      },
      overlay: {
        eyebrow: fitUtf8(hasConflict ? 'RSVP | CONFLICT' : 'NEW INVITE | RSVP', 32),
        headline: fitUtf8(eventTitle, 36),
        detail: fitUtf8(`${whenLabel}${durPart} | ${location}`, 46),
        bodyLines: [
          fitUtf8(`From: ${organizer}${guestPart}`, 44),
          fitUtf8(conflictLine, 44),
        ],
        tapLabel: 'ACCEPT',
        holdLabel: 'MAYBE',
      },
      behavior: {
        tapCommand: 'calendar_rsvp_accept',
        holdCommand: 'calendar_rsvp_maybe',
        notifyUrgency: 'normal',
        notifyCooldownMs: 15 * 60_000,
        notifyTitle: fitUtf8(`Invite: ${eventTitle}`, 48),
        notifyDescription: fitUtf8(
          `${organizer} for ${whenLabel}${hasConflict ? ' (conflict)' : ''}`,
          96,
        ),
      },
    };
  },
  sampleEvent: () => ({
    eventTitle: 'G2 Optics Architecture Sync',
    organizer: 'Marcus Chen',
    whenLabel: 'Tomorrow 2:00 PM',
    durationMin: 30,
    location: 'Google Meet',
    attendeeCount: 5,
    hasConflict: false,
    rsvpStatus: 'pending',
    startsInMin: 1140,
    ageSec: 180,
  }),
};

const GROUP_CHAT_BURST_CARD: PackCardSpec = {
  id: 'group_chat_burst',
  domain: 'comms_social',
  name: 'Group Chat Burst',
  description: 'Active group chat spike (>4 messages in 2 minutes) with summary and mute controls.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_GROUP_CHAT_BURST,
  notifyUrgency: 'normal',
  notifyCooldownMs: 10 * 60_000,
  intakeKeywords: [
    'group_chat_burst',
    'whatsapp',
    'imessage group',
    'telegram',
    'signal',
    'messenger',
    'group chat',
    'chat spike',
    'chat burst',
    'active thread',
    'family chat',
    'messages in',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'group_chat_burst', nowMs, 20 * 60);
    if (!ev) return null;

    if (readBool(ev, ['muted', 'isMuted'], false)) return null;

    const explicitCount = readNum(ev, ['messageCount', 'count', 'burstCount']);
    const windowSec = readNum(ev, ['windowSec', 'burstWindowSec']) ?? 120;
    const messageCount = explicitCount ?? 5;

    // Require >4 messages within ~2 minutes (allow small tolerance up to 180s for burst batching)
    if (messageCount <= 4 || windowSec > 180) {
      return null;
    }

    const groupName = readStr(ev, ['groupName', 'chatName', 'channelName', 'title'], 'Group Chat');
    const app = readStr(ev, ['app', 'source', 'platform'], 'Messages');
    const participants = readStrList(ev, ['participants', 'senders']);
    const participantCount = readNum(ev, ['participantCount']) ?? participants.length;
    const latestSender = readStr(
      ev,
      ['latestSender', 'sender', 'from'],
      participants[0] ?? '',
    );
    const latestMessage = readStr(
      ev,
      ['latestMessage', 'snippet', 'summary', 'body', 'message', 'text', 'subtitle'],
      'Active conversation right now',
    );
    const topicHint = readStr(ev, ['topicHint', 'topic'], '');
    const ageSec = resolveAgeSec(ev, nowMs, 45);
    const windowMinLabel = windowSec < 90 ? `${Math.max(1, Math.round(windowSec))}s` : `${Math.max(1, Math.round(windowSec / 60))}m`;

    let base = 0.6 + Math.min(0.11, (messageCount - 4) * 0.02);
    if (ageSec <= 120) base += 0.03;
    else if (ageSec > 600) base -= 0.12;

    const score = applyCommsWorldStateMod(base, worldState);

    const activeSpeakersLabel =
      participants.length > 0
        ? `${participants.slice(0, 3).join(', ')}${participants.length > 3 ? ` +${participants.length - 3}` : ''}`
        : participantCount > 0
          ? `${Math.round(participantCount)} people active`
          : 'Multiple people active';

    const latestLine = latestSender ? `${latestSender}: ${latestMessage}` : latestMessage;

    return {
      id: 'group_chat_burst',
      domain: 'comms_social',
      tier: 'P2_TIMELY_CONTEXT',
      score,
      accentStyle: 'active',
      sprite: SPRITE_GROUP_CHAT_BURST,
      widget: {
        eyebrow: fitUtf8(`GROUP CHAT | +${Math.round(messageCount)}`, 32),
        summary: fitUtf8(`${groupName}: ${Math.round(messageCount)} msgs`, 32),
        headline: fitUtf8(groupName, 42),
        detail: fitUtf8(`${Math.round(messageCount)} msgs in ${windowMinLabel} | ${app}`, 48),
        secondary: fitUtf8(latestLine, 48),
        footer: 'TAP: SUMMARIZE | HOLD: MUTE 1H',
      },
      overlay: {
        eyebrow: fitUtf8(`${app.toUpperCase()} BURST | ${Math.round(messageCount)}/${windowMinLabel}`, 32),
        headline: fitUtf8(groupName, 36),
        detail: fitUtf8(activeSpeakersLabel, 46),
        bodyLines: [
          fitUtf8(latestLine, 44),
          fitUtf8(topicHint ? `Topic: ${topicHint}` : 'Tap for AI recap or hold to mute 1h', 44),
        ],
        tapLabel: 'SUMMARIZE',
        holdLabel: 'MUTE 1H',
        progressRatio: clamp01(messageCount / 15),
      },
      behavior: {
        tapCommand: 'chat_summarize_burst',
        holdCommand: 'chat_mute_1h',
        notifyUrgency: 'normal',
        notifyCooldownMs: 10 * 60_000,
        notifyTitle: fitUtf8(`${groupName} (${Math.round(messageCount)} msgs)`, 48),
        notifyDescription: fitUtf8(latestLine, 96),
      },
    };
  },
  sampleEvent: () => ({
    groupName: 'Weekend Ski Crew',
    app: 'WhatsApp',
    messageCount: 9,
    windowSec: 95,
    participants: ['Sam', 'Priya', 'Devon', 'Alex'],
    latestSender: 'Priya',
    latestMessage: 'Leaving at 6:30 AM sharp, who has roof rack space?',
    topicHint: 'Carpool departure time & gear split',
    ageSec: 30,
  }),
};

const VOICE_MEMO_READY_CARD: PackCardSpec = {
  id: 'voice_memo_ready',
  domain: 'comms_social',
  name: 'Voice Memo Ready',
  description: 'Recent voice note or audio message has been transcribed and is ready to read.',
  tier: 'P2_TIMELY_CONTEXT',
  accentStyle: 'active',
  sprite: SPRITE_VOICE_MEMO_READY,
  notifyUrgency: 'low',
  notifyCooldownMs: 10 * 60_000,
  intakeKeywords: [
    'voice_memo_ready',
    'voice memo',
    'voice note',
    'audio message',
    'transcript ready',
    'transcribed',
    'voicemail',
    'voice memos',
    'whisper',
    'otter',
    'audio note',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'voice_memo_ready', nowMs, 6 * 3600);
    if (!ev) return null;

    const sender = readStr(ev, ['sender', 'from', 'author'], '');
    const title = readStr(ev, ['title', 'label', 'subtitle'], 'Voice Note Transcript');
    const transcript = readStr(
      ev,
      ['transcript', 'summary', 'body', 'text', 'snippet', 'message'],
      'Transcription ready to read.',
    );
    const durationSec = readNum(ev, ['durationSec', 'lengthSec']) ?? 30;
    const wordCount = readNum(ev, ['wordCount']);
    const app = readStr(ev, ['app', 'source'], 'Voice Memos');
    const actionItem = readStr(ev, ['actionItem', 'nextStep'], '');
    const ageSec = resolveAgeSec(ev, nowMs, 90);
    const ageLabel = formatAgeLabel(ageSec);
    const durLabel = formatDurationSec(durationSec);
    const isFromOther = sender.length > 0 && sender.toLowerCase() !== 'self';

    let base = 0.58;
    if (isFromOther) base += 0.04;
    if (actionItem.length > 0) base += 0.03;
    if (ageSec <= 300) base += 0.03;
    else if (ageSec > 7200) base -= 0.08;

    const score = applyCommsWorldStateMod(base, worldState, {
      preferWalk: true,
    });

    const primaryTitle = isFromOther ? sender : title;
    const [line1, line2] = splitTwoLines(
      transcript,
      44,
      actionItem ? `Action: ${actionItem}` : 'Tap to read full transcript',
    );

    return {
      id: 'voice_memo_ready',
      domain: 'comms_social',
      tier: 'P2_TIMELY_CONTEXT',
      score,
      accentStyle: 'active',
      sprite: SPRITE_VOICE_MEMO_READY,
      widget: {
        eyebrow: fitUtf8('VOICE MEMO READY', 32),
        summary: fitUtf8(`${primaryTitle} (${durLabel})`, 32),
        headline: fitUtf8(`${primaryTitle} (${durLabel})`, 42),
        detail: fitUtf8(transcript, 48),
        secondary: fitUtf8(
          actionItem ? `Next: ${actionItem}` : `${app} | Transcribed ${ageLabel}`,
          48,
        ),
        footer: 'TAP: READ | HOLD: DISMISS',
      },
      overlay: {
        eyebrow: fitUtf8(`TRANSCRIPT | ${durLabel.toUpperCase()}`, 32),
        headline: fitUtf8(isFromOther ? `Voice note: ${sender}` : title, 36),
        detail: fitUtf8(
          `${app}${wordCount !== null ? ` | ${Math.round(wordCount)} words` : ''} | ${ageLabel}`,
          46,
        ),
        bodyLines: [line1, line2],
        tapLabel: 'READ',
        holdLabel: 'DISMISS',
        progressRatio: 1,
      },
      behavior: {
        tapCommand: 'voice_memo_read',
        holdCommand: 'dismiss_card',
        notifyUrgency: 'low',
        notifyCooldownMs: 10 * 60_000,
        notifyTitle: fitUtf8(`Voice Memo: ${primaryTitle}`, 48),
        notifyDescription: fitUtf8(transcript, 96),
      },
    };
  },
  sampleEvent: () => ({
    sender: 'Maya Lin',
    title: 'Design Review Thoughts',
    app: 'WhatsApp Voice',
    durationSec: 47,
    wordCount: 94,
    transcript:
      'Hey, love the chamfered G2 frame! Can we bump headline contrast before Thursday demo?',
    actionItem: 'Bump headline contrast before Thu demo',
    ageSec: 65,
  }),
};

const SLACK_DM_MENTION_CARD: PackCardSpec = {
  id: 'slack_dm_mention',
  domain: 'comms_social',
  name: 'Slack / Teams / Discord DM',
  description: 'Direct message or @mention on Slack, Microsoft Teams, or Discord.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_SLACK_DM_MENTION,
  notifyUrgency: 'high',
  notifyCooldownMs: 3 * 60_000,
  intakeKeywords: [
    'slack_dm_mention',
    'slack',
    'microsoft teams',
    'ms teams',
    'teams',
    'discord',
    'direct message',
    '@mention',
    'mentioned you',
    'huddle',
    'zulip',
    'mattermost',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'slack_dm_mention', nowMs, 2 * 3600);
    if (!ev) return null;

    const platform = readStr(ev, ['platform', 'app', 'source'], 'Slack');
    const sender = readStr(ev, ['sender', 'from', 'author', 'title'], 'Teammate');
    const channel = readStr(ev, ['channel', 'channelName', 'room'], 'DM');
    const isDm = readBool(ev, ['isDm', 'isDirectMessage'], channel.toUpperCase() === 'DM');
    const isMention = readBool(ev, ['isMention', 'mention'], !isDm);
    const isUrgent = readBool(ev, ['urgent', 'isUrgent'], false);
    const message = readStr(
      ev,
      ['message', 'body', 'text', 'snippet', 'subtitle'],
      'Sent you a message',
    );
    const ageSec = resolveAgeSec(ev, nowMs, 30);
    const ageLabel = formatAgeLabel(ageSec);
    const quickReplies = readStrList(ev, ['quickReplies']);

    let base = 0.74;
    if (isDm) base += 0.05;
    if (isMention) base += 0.03;
    if (isUrgent) base += 0.06;
    if (ageSec <= 180) base += 0.03;
    else if (ageSec > 1800) base -= 0.1;

    const score = applyCommsWorldStateMod(base, worldState, {
      urgent: isUrgent || isDm,
      preferDesk: true,
    });

    const kindTag = isDm ? 'DM' : 'MENTION';
    const summaryMsg = message.replace(/^@(you|me|here|channel)\s+/i, '');
    const [line1, line2] = splitTwoLines(
      message,
      44,
      'Tap for voice reply or hold for quick reply',
    );

    return {
      id: 'slack_dm_mention',
      domain: 'comms_social',
      tier: 'P1_ACTIVE_ACTION',
      score,
      accentStyle: isUrgent ? 'urgent' : 'active',
      sprite: SPRITE_SLACK_DM_MENTION,
      widget: {
        eyebrow: fitUtf8(`${platform.toUpperCase()} ${kindTag}`, 32),
        summary: fitUtf8(`${firstNameOf(sender)}: ${summaryMsg}`, 32),
        headline: fitUtf8(isDm ? sender : `${sender} in ${channel}`, 42),
        detail: fitUtf8(message, 48),
        secondary: fitUtf8(`${platform} | ${isDm ? 'Direct message' : channel} | ${ageLabel}`, 48),
        footer: 'TAP: VOICE REPLY | HOLD: QUICK',
      },
      overlay: {
        eyebrow: fitUtf8(`${platform.toUpperCase()} | ${isDm ? 'DIRECT MSG' : channel.toUpperCase()}`, 32),
        headline: fitUtf8(sender, 36),
        detail: fitUtf8(
          `${isDm ? 'Direct message' : `Mentioned you in ${channel}`} | ${ageLabel}`,
          46,
        ),
        bodyLines: [line1, line2],
        tapLabel: 'VOICE REPLY',
        holdLabel: 'QUICK',
      },
      behavior: {
        tapCommand: 'comms_voice_reply',
        holdCommand: 'comms_quick_reply',
        notifyUrgency: 'high',
        notifyCooldownMs: 3 * 60_000,
        notifyTitle: fitUtf8(`${platform} ${isDm ? 'DM' : '@'}: ${sender}`, 48),
        notifyDescription: fitUtf8(!isDm ? `${channel}: ${message}` : message, 96),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : ['On it now', 'Can chat in 10 min', 'Looks good to me', 'Checking right now'],
      },
    };
  },
  sampleEvent: () => ({
    platform: 'Slack',
    sender: 'Devon Park',
    channel: '#g2-firmware',
    isDm: false,
    isMention: true,
    urgent: false,
    message: '@you Can you approve the BLE keepalive PR before we cut 2.4.1?',
    ageSec: 25,
  }),
};

const BIRTHDAY_REMINDER_CARD: PackCardSpec = {
  id: 'birthday_reminder',
  domain: 'comms_social',
  name: 'Birthday Reminder',
  description: 'Friend or family member birthday today with one-tap greeting.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_BIRTHDAY_REMINDER,
  notifyUrgency: 'low',
  notifyCooldownMs: 4 * 60 * 60_000,
  intakeKeywords: [
    'birthday_reminder',
    'birthday',
    'bday',
    'happy birthday',
    'born today',
    'contacts birthday',
    'turning ',
    'turns ',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'birthday_reminder', nowMs, 24 * 3600);
    if (!ev) return null;

    if (readBool(ev, ['wished', 'sent', 'completed'], false)) {
      return null;
    }

    const person = readStr(ev, ['person', 'name', 'contactName', 'sender', 'title'], 'Friend');
    const relationship = readStr(ev, ['relationship', 'relation', 'group'], 'Close friend');
    const turningAge = readNum(ev, ['turningAge', 'age']);
    const channel = readStr(ev, ['channel', 'preferredChannel', 'app'], 'iMessage');
    const note = readStr(ev, ['note', 'giftIdea', 'body', 'subtitle', 'message'], '');
    const quickReplies = readStrList(ev, ['quickReplies']);

    const isInnerCircle = /\b(mom|dad|mother|father|sister|brother|partner|wife|husband|best|family|close)\b/i.test(
      relationship,
    );
    let base = isInnerCircle ? 0.48 : 0.42;
    if (
      worldState.dominantSituation === 'MORNING_ROUTINE' ||
      worldState.dominantSituation === 'RELAXING_HOME' ||
      worldState.dominantSituation === 'TRANSITIONING'
    ) {
      base += 0.04;
    }

    const score = applyCommsWorldStateMod(base, worldState, {
      ambient: true,
    });

    const ageSuffix = turningAge !== null && turningAge > 0 ? ` (${Math.round(turningAge)})` : '';
    const turnsText =
      turningAge !== null && turningAge > 0 ? `turns ${Math.round(turningAge)}` : 'Birthday today';

    return {
      id: 'birthday_reminder',
      domain: 'comms_social',
      tier: 'P3_AMBIENT_STATUS',
      score,
      accentStyle: 'ambient',
      sprite: SPRITE_BIRTHDAY_REMINDER,
      widget: {
        eyebrow: 'BIRTHDAY TODAY',
        summary: fitUtf8(`${person} B-Day${ageSuffix}`, 32),
        headline: fitUtf8(`${person} - ${turnsText}`, 42),
        detail: fitUtf8(`${relationship} | Send via ${channel}`, 48),
        secondary: fitUtf8(note || 'Tap to send a quick birthday wish', 48),
        footer: 'TAP: SEND WISH | HOLD: SNOOZE',
      },
      overlay: {
        eyebrow: 'BIRTHDAY TODAY',
        headline: fitUtf8(person, 36),
        detail: fitUtf8(
          `${relationship}${turningAge !== null && turningAge > 0 ? ` | Turning ${Math.round(turningAge)}` : ''}`,
          46,
        ),
        bodyLines: [
          fitUtf8(note || `Send a birthday wish via ${channel}`, 44),
          fitUtf8(`Preferred channel: ${channel}`, 44),
        ],
        tapLabel: 'SEND WISH',
        holdLabel: 'SNOOZE',
      },
      behavior: {
        tapCommand: 'comms_send_wish',
        holdCommand: 'snooze_card',
        notifyUrgency: 'low',
        notifyCooldownMs: 4 * 60 * 60_000,
        notifyTitle: fitUtf8(`Birthday: ${person}`, 48),
        notifyDescription: fitUtf8(
          `${person} ${turnsText} (${relationship})`,
          96,
        ),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : [
                'Happy Birthday! Hope your day is awesome!',
                'Happy Birthday! Let us celebrate soon!',
                'Wishing you the very best year ahead!',
              ],
      },
    };
  },
  sampleEvent: () => ({
    person: 'Hannah Brooks',
    relationship: 'Sister',
    turningAge: 31,
    channel: 'iMessage',
    note: 'Loves matcha & ceramic mugs - dinner Saturday',
    wished: false,
  }),
};

const CALL_ETA_CALLBACK_CARD: PackCardSpec = {
  id: 'call_eta_callback',
  domain: 'comms_social',
  name: 'Callback Reminder',
  description: 'Promised callback or follow-up reminder that is due now or approaching.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'urgent',
  sprite: SPRITE_CALL_ETA_CALLBACK,
  notifyUrgency: 'high',
  notifyCooldownMs: 5 * 60_000,
  intakeKeywords: [
    'call_eta_callback',
    'call back',
    'callback',
    'missed call',
    'return call',
    'follow up call',
    'promised call',
    'facetime',
    'ring back',
    'call eta',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'call_eta_callback', nowMs, 8 * 3600);
    if (!ev) return null;

    if (readBool(ev, ['completed', 'calledBack'], false)) {
      return null;
    }

    const contact = readStr(ev, ['contact', 'person', 'name', 'sender', 'from', 'title'], 'Contact');
    const handle = readStr(ev, ['handle', 'phone'], '');
    const reason = readStr(ev, ['reason', 'topic', 'context', 'body', 'subtitle', 'message'], 'Promised callback');
    const missedCount = readNum(ev, ['missedCount']) ?? 0;
    const dueAtMs = readNum(ev, ['dueAtMs']);
    const explicitDueInMin = readNum(ev, ['dueInMin']);
    const dueInMin =
      explicitDueInMin !== null
        ? Math.round(explicitDueInMin)
        : dueAtMs !== null
          ? Math.round((dueAtMs - nowMs) / 60_000)
          : 0;
    const quickReplies = readStrList(ev, ['quickReplies']);

    const isOverdue = dueInMin <= 0;
    let base = 0.76;
    if (isOverdue) base += 0.07;
    else if (dueInMin > 30) base -= 0.1;
    if (missedCount >= 2) base += 0.03;

    if (worldState.etiquetteAndSafety.isOnPhoneCall || worldState.continuity.desktopCallActive) {
      base -= 0.25;
    }

    const score = applyCommsWorldStateMod(base, worldState, {
      urgent: isOverdue,
      preferWalk: true,
    });

    const dueEyebrow =
      dueInMin < 0
        ? `CALLBACK | ${Math.abs(dueInMin)}M LATE`
        : dueInMin === 0
          ? 'CALLBACK DUE NOW'
          : `CALLBACK IN ${dueInMin}M`;
    const dueLabel =
      dueInMin < 0
        ? `${Math.abs(dueInMin)}m overdue`
        : dueInMin === 0
          ? 'Due now'
          : `Due in ${dueInMin}m`;
    const missedLine =
      missedCount > 0
        ? `${Math.round(missedCount)} missed call${missedCount > 1 ? 's' : ''}${handle ? ` | ${handle}` : ''}`
        : handle || 'Tap to call or text quick ETA';

    return {
      id: 'call_eta_callback',
      domain: 'comms_social',
      tier: 'P1_ACTIVE_ACTION',
      score,
      accentStyle: isOverdue ? 'urgent' : 'active',
      sprite: SPRITE_CALL_ETA_CALLBACK,
      widget: {
        eyebrow: fitUtf8(dueEyebrow, 32),
        summary: fitUtf8(
          `Call ${firstNameOf(contact)}${dueInMin < 0 ? ` (${Math.abs(dueInMin)}m late)` : ''}`,
          32,
        ),
        headline: fitUtf8(contact, 42),
        detail: fitUtf8(`${dueLabel} | ${reason}`, 48),
        secondary: fitUtf8(missedLine, 48),
        footer: 'TAP: CALL/TEXT | HOLD: +15M',
      },
      overlay: {
        eyebrow: fitUtf8(dueEyebrow, 32),
        headline: fitUtf8(contact, 36),
        detail: fitUtf8(reason, 46),
        bodyLines: [
          fitUtf8(missedLine, 44),
          fitUtf8(
            worldState.etiquetteAndSafety.isOnPhoneCall
              ? 'On a call - hold to snooze +15m'
              : 'Tap to call back or text ETA',
            44,
          ),
        ],
        tapLabel: 'CALL/TEXT',
        holdLabel: '+15M',
        progressRatio: dueInMin <= 0 ? 1 : clamp01(1 - dueInMin / 60),
      },
      behavior: {
        tapCommand: 'comms_call_or_text',
        holdCommand: 'snooze_15m',
        notifyUrgency: isOverdue ? 'high' : 'normal',
        notifyCooldownMs: 5 * 60_000,
        notifyTitle: fitUtf8(`Callback: ${contact}`, 48),
        notifyDescription: fitUtf8(`${dueLabel} - ${reason}`, 96),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : [
                'Calling you in 2 min',
                'Still tied up, can I call in 15m?',
                'Free to talk now?',
              ],
      },
    };
  },
  sampleEvent: () => ({
    contact: 'Jordan Reyes',
    handle: '+1 (415) 555-0194',
    reason: 'Contract redlines before 5 PM',
    dueInMin: -3,
    missedCount: 1,
    completed: false,
  }),
};

const SHARED_LOCATION_ARRIVAL_CARD: PackCardSpec = {
  id: 'shared_location_arrival',
  domain: 'comms_social',
  name: 'Shared Location Arrival',
  description: 'Partner or friend arrived at a shared destination via live location sharing.',
  tier: 'P1_ACTIVE_ACTION',
  accentStyle: 'active',
  sprite: SPRITE_SHARED_LOCATION_ARRIVAL,
  notifyUrgency: 'high',
  notifyCooldownMs: 10 * 60_000,
  intakeKeywords: [
    'shared_location_arrival',
    'find my',
    'life360',
    'arrived at',
    'has arrived',
    'just arrived',
    'shared eta',
    'share eta',
    'location share',
    'apple maps eta',
    'google maps eta',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'shared_location_arrival', nowMs, 45 * 60);
    if (!ev) return null;

    const person = readStr(ev, ['person', 'name', 'sender', 'from', 'title'], 'Friend');
    const destination = readStr(
      ev,
      ['destination', 'place', 'location', 'subtitle'],
      'Shared destination',
    );
    const source = readStr(ev, ['source', 'app'], 'Find My');
    const etaNote = readStr(ev, ['etaNote', 'note', 'body', 'message', 'text'], '');
    const distanceM = readNum(ev, ['distanceM']);
    const ageSec = resolveAgeSec(ev, nowMs, 60);
    const arrivedMinAgo = readNum(ev, ['arrivedMinAgo']) ?? Math.max(0, Math.floor(ageSec / 60));
    const arrivedLabel = arrivedMinAgo <= 0 ? 'just now' : `${Math.round(arrivedMinAgo)}m ago`;
    const quickReplies = readStrList(ev, ['quickReplies']);

    let base = 0.78;
    if (arrivedMinAgo <= 3) base += 0.05;
    else if (arrivedMinAgo > 15) base -= 0.12;

    if (
      worldState.place.currentPlaceLabel &&
      destination.toLowerCase().includes(worldState.place.currentPlaceLabel.toLowerCase())
    ) {
      base += 0.06;
    }

    const score = applyCommsWorldStateMod(base, worldState, {
      urgent: true,
    });

    const distText = distanceM !== null ? `${formatDistanceM(distanceM)} away` : '';

    return {
      id: 'shared_location_arrival',
      domain: 'comms_social',
      tier: 'P1_ACTIVE_ACTION',
      score,
      accentStyle: 'active',
      sprite: SPRITE_SHARED_LOCATION_ARRIVAL,
      widget: {
        eyebrow: 'LOCATION ARRIVAL',
        summary: fitUtf8(`${firstNameOf(person)} at ${destination}`, 32),
        headline: fitUtf8(`${person} arrived`, 42),
        detail: fitUtf8(`${destination} | ${arrivedLabel}`, 48),
        secondary: fitUtf8(
          etaNote || `Via ${source}${distText ? ` | ${distText}` : ''}`,
          48,
        ),
        footer: 'TAP: TEXT | HOLD: DISMISS',
      },
      overlay: {
        eyebrow: fitUtf8(`${source.toUpperCase()} | ARRIVED`, 32),
        headline: fitUtf8(`${person} arrived`, 36),
        detail: fitUtf8(`${destination} | ${arrivedLabel}`, 46),
        bodyLines: [
          fitUtf8(etaNote || `${person} reached ${destination}`, 44),
          fitUtf8(distText ? `Distance from you: ${distText}` : 'Tap to send a quick text', 44),
        ],
        tapLabel: 'TEXT',
        holdLabel: 'DISMISS',
        progressRatio: 1,
      },
      behavior: {
        tapCommand: 'comms_send_text',
        holdCommand: 'dismiss_card',
        notifyUrgency: 'high',
        notifyCooldownMs: 10 * 60_000,
        notifyTitle: fitUtf8(`${person} arrived`, 48),
        notifyDescription: fitUtf8(`At ${destination} (${arrivedLabel})`, 96),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : ['Heading right out!', 'See you in 2 min!', 'Glad you made it safely!'],
      },
    };
  },
  sampleEvent: () => ({
    person: 'Chloe',
    destination: 'Tartine Manufactory',
    arrivedMinAgo: 1,
    source: 'Find My',
    distanceM: 120,
    etaNote: 'Grabbed a table near the patio window',
    ageSec: 50,
  }),
};

const CONTACT_NEARBY_CARD: PackCardSpec = {
  id: 'contact_nearby',
  domain: 'comms_social',
  name: 'Contact Nearby',
  description: 'Close friend checked in or detected nearby for a spontaneous hello.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_CONTACT_NEARBY,
  notifyUrgency: 'low',
  notifyCooldownMs: 45 * 60_000,
  intakeKeywords: [
    'contact_nearby',
    'nearby',
    'checked in',
    'swarm',
    'foursquare',
    'snap map',
    'find my friends',
    'close by',
    'around the corner',
    'blocks away',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'contact_nearby', nowMs, 90 * 60);
    if (!ev) return null;

    const person = readStr(ev, ['person', 'name', 'friend', 'sender', 'title'], 'Close Friend');
    const place = readStr(ev, ['place', 'venue', 'neighborhood', 'location', 'subtitle'], 'Nearby');
    const distanceM = readNum(ev, ['distanceM']) ?? 300;
    const walkMin = readNum(ev, ['walkMin']) ?? Math.max(1, Math.round(distanceM / 80));
    const statusText = readStr(ev, ['statusText', 'note', 'body', 'message', 'text'], '');
    const source = readStr(ev, ['source', 'app'], 'Check-in');
    const ageSec = resolveAgeSec(ev, nowMs, 180);
    const ageLabel = formatAgeLabel(ageSec);
    const distShort = formatDistanceM(distanceM);
    const quickReplies = readStrList(ev, ['quickReplies']);

    let base = 0.43;
    if (distanceM <= 300) base += 0.06;
    else if (distanceM <= 800) base += 0.03;

    const score = applyCommsWorldStateMod(base, worldState, {
      ambient: true,
      preferWalk: true,
    });

    return {
      id: 'contact_nearby',
      domain: 'comms_social',
      tier: 'P3_AMBIENT_STATUS',
      score,
      accentStyle: 'ambient',
      sprite: SPRITE_CONTACT_NEARBY,
      widget: {
        eyebrow: 'CONTACT NEARBY',
        summary: fitUtf8(`${firstNameOf(person)} (${distShort})`, 32),
        headline: fitUtf8(`${person} is nearby`, 42),
        detail: fitUtf8(`${place} | ${distShort} (${Math.round(walkMin)}m walk)`, 48),
        secondary: fitUtf8(statusText || `Via ${source} | ${ageLabel}`, 48),
        footer: 'TAP: PING | HOLD: DISMISS',
      },
      overlay: {
        eyebrow: fitUtf8(`NEARBY | ${distShort.toUpperCase()}`, 32),
        headline: fitUtf8(person, 36),
        detail: fitUtf8(`${place} | ${Math.round(walkMin)}m walk`, 46),
        bodyLines: [
          fitUtf8(statusText || `Checked in at ${place} (${ageLabel})`, 44),
          fitUtf8(`Source: ${source} | Tap to send quick ping`, 44),
        ],
        tapLabel: 'PING',
        holdLabel: 'DISMISS',
      },
      behavior: {
        tapCommand: 'comms_ping_nearby',
        holdCommand: 'dismiss_card',
        notifyUrgency: 'low',
        notifyCooldownMs: 45 * 60_000,
        notifyTitle: fitUtf8(`${person} nearby`, 48),
        notifyDescription: fitUtf8(`${place} (${distShort}, ${Math.round(walkMin)}m walk)`, 96),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : [
                'Hey! Grab a quick coffee?',
                'Saw you are nearby - free for 10m?',
                'Wave hello! Catch up soon!',
              ],
      },
    };
  },
  sampleEvent: () => ({
    person: 'Liam OConnor',
    place: 'Sightglass Coffee, 7th St',
    distanceM: 220,
    walkMin: 3,
    statusText: 'Working here for the next hour',
    source: 'Find My',
    ageSec: 240,
  }),
};

const SOCIAL_CHECK_IN_CARD: PackCardSpec = {
  id: 'social_check_in',
  domain: 'comms_social',
  name: 'Social Check-In',
  description: 'Gentle evening catch-up nudge for a neglected VIP contact.',
  tier: 'P3_AMBIENT_STATUS',
  accentStyle: 'ambient',
  sprite: SPRITE_SOCIAL_CHECK_IN,
  notifyUrgency: 'low',
  notifyCooldownMs: 6 * 60 * 60_000,
  intakeKeywords: [
    'social_check_in',
    'check in',
    'catch up',
    'reach out',
    'reconnect',
    'keep in touch',
    'clay crm',
    'dex',
    'monica',
    'vip contact',
    'neglected contact',
  ],
  evaluate: ({ worldState, events, nowMs }) => {
    const ev = getActiveEvent(events, 'social_check_in', nowMs, 24 * 3600);
    if (!ev) return null;

    if (readBool(ev, ['sent', 'completed'], false)) {
      return null;
    }

    const person = readStr(ev, ['person', 'name', 'contact', 'sender', 'title'], 'VIP Contact');
    const relationship = readStr(ev, ['relationship', 'relation', 'group'], 'Close friend');
    const daysSinceContact = Math.max(1, Math.round(readNum(ev, ['daysSinceContact', 'daysSince']) ?? 14));
    const lastTopic = readStr(ev, ['lastTopic', 'note', 'memory', 'body', 'subtitle', 'message'], '');
    const channel = readStr(ev, ['channel', 'preferredChannel', 'app'], 'iMessage');
    const quickReplies = readStrList(ev, ['quickReplies']);

    let base = 0.38;
    if (daysSinceContact >= 14) base += 0.05;
    if (daysSinceContact >= 30) base += 0.04;

    const score = applyCommsWorldStateMod(base, worldState, {
      ambient: true,
      preferEveningHome: true,
      nowMs,
    });

    return {
      id: 'social_check_in',
      domain: 'comms_social',
      tier: 'P3_AMBIENT_STATUS',
      score,
      accentStyle: 'ambient',
      sprite: SPRITE_SOCIAL_CHECK_IN,
      widget: {
        eyebrow: 'EVENING CHECK-IN',
        summary: fitUtf8(`Say hi to ${person}`, 32),
        headline: fitUtf8(`Catch up: ${person}`, 42),
        detail: fitUtf8(`${daysSinceContact}d since last chat | ${relationship}`, 48),
        secondary: fitUtf8(
          lastTopic ? `Last: ${lastTopic}` : `Send a quick note on ${channel}`,
          48,
        ),
        footer: 'TAP: SEND HI | HOLD: LATER',
      },
      overlay: {
        eyebrow: fitUtf8(`CATCH UP | ${daysSinceContact}D AGO`, 32),
        headline: fitUtf8(person, 36),
        detail: fitUtf8(`${relationship} | ${channel}`, 46),
        bodyLines: [
          fitUtf8(
            lastTopic ? `Last talked: ${lastTopic}` : `${daysSinceContact} days since last chat`,
            44,
          ),
          fitUtf8('Tap to send a quick hello or hold for later', 44),
        ],
        tapLabel: 'SEND HI',
        holdLabel: 'LATER',
      },
      behavior: {
        tapCommand: 'comms_send_checkin',
        holdCommand: 'snooze_later',
        notifyUrgency: 'low',
        notifyCooldownMs: 6 * 60 * 60_000,
        notifyTitle: fitUtf8(`Check in with ${person}`, 48),
        notifyDescription: fitUtf8(
          `${daysSinceContact}d since last chat${lastTopic ? ` - ${lastTopic}` : ''}`,
          96,
        ),
        quickReplies:
          quickReplies.length > 0
            ? quickReplies
            : [
                'Hey! Been too long - how are you?',
                'Thinking of you! Free to catch up this week?',
                'Hey! Would love to grab dinner soon!',
              ],
      },
    };
  },
  sampleEvent: () => ({
    person: 'Noah Alvarez',
    relationship: 'Mentor & friend',
    daysSinceContact: 23,
    lastTopic: 'His Tokyo marathon prep',
    channel: 'iMessage',
  }),
};

export const COMMS_CARD_PACK: readonly PackCardSpec[] = [
  VIP_EMAIL_CARD,
  CALENDAR_INVITE_CARD,
  GROUP_CHAT_BURST_CARD,
  VOICE_MEMO_READY_CARD,
  SLACK_DM_MENTION_CARD,
  BIRTHDAY_REMINDER_CARD,
  CALL_ETA_CALLBACK_CARD,
  SHARED_LOCATION_ARRIVAL_CARD,
  CONTACT_NEARBY_CARD,
  SOCIAL_CHECK_IN_CARD,
] as const;
