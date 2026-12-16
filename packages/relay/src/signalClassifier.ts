/**
 * Universal Signal & Notification Intake Classifier (`POST /api/context/intake`).
 *
 * Solves the "how do we pick up all 50 cards without 50 fragile one-off integrations?" problem:
 * Any source (iOS Shortcuts, Home Assistant, macOS Notifications, ntfy/Keep/Alertmanager,
 * GitHub webhooks, Gmail/Calendar webhooks, or explicit cardId triggers) posts a single normalized
 * JSON envelope `{ app?, title, body, source?, cardId?, metadata? }`.
 *
 * This classifier maps the raw event to the exact target ContextCardId (out of all 50 cards),
 * extracts structured entities (ETA minutes, flight number, gate, plate, dollar amount, sender,
 * platform, server/service name, percent, timer seconds), and returns a clean card event payload
 * ready for the unified 50-card ContextCardSelectorEngine!
 */

export interface RawContextIntake {
  cardId?: string;
  app?: string;
  source?: string;
  title?: string;
  body?: string;
  sender?: string;
  handle?: string;
  urgency?: 'critical' | 'high' | 'normal' | 'low';
  ttlMs?: number;
  metadata?: Record<string, unknown>;
}

export interface ClassifiedContextEvent {
  cardId: string;
  confidence: number;
  payload: Record<string, unknown>;
  ttlMs: number;
  receivedAtMs: number;
}

function extractMinutes(text: string): number | null {
  const m = text.match(/\b(\d{1,3})\s*(?:min|mins|minute|minutes|m)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function extractPercent(text: string): number | null {
  const m = text.match(/\b(\d{1,3})\s*%/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

function extractAmount(text: string): string | null {
  const m = text.match(/(?:A\$|US\$|\$|€|£)\s?\d+(?:[.,]\d{2})?/);
  return m ? m[0] : null;
}

function extractFlight(text: string): string | null {
  const m = text.match(/\b([A-Z]{2}\s?\d{2,4})\b/);
  return m ? m[1]!.replace(/\s+/g, '') : null;
}

function extractGate(text: string): string | null {
  const m = text.match(/\bgate\s+([A-Z]?\d{1,3}[A-Z]?)\b/i);
  return m ? m[1]!.toUpperCase() : null;
}

function extractPlate(text: string): string | null {
  const m = text.match(/\b([A-Z]{2,3}[-\s]?\d{2,4}[A-Z]{0,2}|\d[A-Z]{2,3}\d{2,3})\b/);
  return m ? m[1]! : null;
}

interface ClassificationRule {
  cardId: string;
  ttlMs: number;
  match: (haystack: string, app: string, raw: RawContextIntake) => number;
  extract: (raw: RawContextIntake, combined: string, nowMs: number) => Record<string, unknown>;
}

const RULES: readonly ClassificationRule[] = [
  {
    cardId: 'smart_doorbell',
    ttlMs: 5 * 60_000,
    match: (h, a) => (/doorbell|front door|ring\.com|unifi protect|person at (?:the )?door|visitor/i.test(`${a} ${h}`) ? 0.96 : 0),
    extract: (r, c, nowMs) => ({
      camera: r.title || 'Front Door',
      detail: r.body || 'Person detected at front door',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'smart_lock_open',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/(?:door|garage|lock).*(?:unlocked|left open|ajar)|unlocked.*(?:door|garage)/i.test(`${a} ${h}`) ? 0.95 : 0),
    extract: (r, _c, nowMs) => ({
      doorName: r.title || 'Front Door',
      detail: r.body || 'Left unlocked',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'server_alert',
    ttlMs: 20 * 60_000,
    match: (h, a) => (/keep|alertmanager|prometheus|uptime kuma|grafana|ntfy|homelab|server down|container.*down|high cpu|disk full/i.test(`${a} ${h}`) ? 0.95 : 0),
    extract: (r, _c, nowMs) => ({
      service: r.title || 'Homelab',
      summary: r.body || 'Alert triggered',
      severity: r.urgency ?? 'high',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'rideshare_arriving',
    ttlMs: 12 * 60_000,
    match: (h, a) => (/uber(?!\s*eats)|lyft|didi|ola|rideshare|driver.*arriving|pickup/i.test(`${a} ${h}`) ? 0.95 : 0),
    extract: (r, c, nowMs) => ({
      provider: /lyft/i.test(c) ? 'Lyft' : /didi/i.test(c) ? 'DiDi' : 'Uber',
      driver: r.sender || r.title || 'Driver',
      plate: extractPlate(c) || 'ABC-123',
      etaMin: extractMinutes(c) ?? 3,
      detail: r.body || 'Arriving soon',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'package_delivery',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/uber\s*eats|doordash|deliveroo|menulog|auspost|fedex|ups|dhl|amazon.*deliver|parcel|package.*(?:arriving|delivered|door)/i.test(`${a} ${h}`) ? 0.94 : 0),
    extract: (r, c, nowMs) => ({
      carrier: r.app || r.title || 'Delivery',
      status: r.body || r.title || 'Arriving soon',
      etaMin: extractMinutes(c),
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'boarding_pass_gate_change',
    ttlMs: 60 * 60_000,
    match: (h, a) => (/(?:gate\s+(?:change|changed|moved)|flight.*delay|delayed|boarding\s+now)/i.test(`${a} ${h}`) ? 0.96 : 0),
    extract: (r, c, nowMs) => ({
      flight: extractFlight(c) || r.title || 'Flight',
      gate: extractGate(c) || 'B12',
      detail: r.body || 'Check updated departure gate',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'flight_gate',
    ttlMs: 90 * 60_000,
    match: (h, a) => (/\bflight\b|boarding|qantas|virgin|delta|united|airlines|gate\s+[a-z]?\d/i.test(`${a} ${h}`) ? 0.9 : 0),
    extract: (r, c, nowMs) => ({
      flight: extractFlight(c) || r.title || 'Flight',
      gate: extractGate(c) || '14',
      boardsInMin: extractMinutes(c) ?? 20,
      detail: r.body || 'Boarding soon',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'missed_call',
    ttlMs: 20 * 60_000,
    match: (h, a) => (/missed\s+(?:call|facetime|whatsapp call)|unanswered call/i.test(`${a} ${h}`) ? 0.96 : 0),
    extract: (r, _c, nowMs) => ({
      caller: r.sender || r.title?.replace(/missed call[:\s-]*/i, '').trim() || 'Caller',
      handle: r.handle || r.sender || '',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'slack_dm_mention',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/slack|discord|microsoft teams|^teams$/i.test(a) || /mentioned you in|slack dm/i.test(h) ? 0.93 : 0),
    extract: (r, _c, nowMs) => ({
      app: r.app || 'Slack',
      sender: r.sender || r.title || 'Teammate',
      channel: r.title || 'Direct Message',
      body: r.body || 'Mentioned you',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'pr_ci_status',
    ttlMs: 30 * 60_000,
    match: (h, a) => (/github|gitlab|forgejo|pull request|workflow.*(?:failed|passed)|ci\s+(?:failed|green|red)|build failed/i.test(`${a} ${h}`) ? 0.93 : 0),
    extract: (r, c, nowMs) => ({
      repo: r.title || 'GitHub',
      summary: r.body || r.title || 'PR/CI update',
      status: /fail|error|red/i.test(c) ? 'failed' : /pass|merged|approved|green/i.test(c) ? 'passed' : 'review',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'vip_email',
    ttlMs: 30 * 60_000,
    match: (h, a) => (/mail|gmail|outlook|fastmail|spark|superhuman/i.test(a) || /\bvip\b.*email|urgent email/i.test(h) ? 0.88 : 0),
    extract: (r, _c, nowMs) => ({
      sender: r.sender || r.title || 'VIP',
      subject: r.title || 'Urgent Email',
      snippet: r.body || '',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'calendar_invite',
    ttlMs: 60 * 60_000,
    match: (h, a) => (/invitation:|invited you to|calendar invite|rsvp/i.test(`${a} ${h}`) ? 0.9 : 0),
    extract: (r, _c, nowMs) => ({
      title: r.title || 'Meeting Invite',
      organizer: r.sender || 'Organizer',
      when: r.body || 'Needs RSVP',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'washer_dryer_done',
    ttlMs: 25 * 60_000,
    match: (h, a) => (/(?:washer|washing machine|dryer|dishwasher|laundry).*(?:done|finished|complete)/i.test(`${a} ${h}`) ? 0.95 : 0),
    extract: (r, c, nowMs) => ({
      appliance: /dryer/i.test(c) ? 'Dryer' : /dishwasher/i.test(c) ? 'Dishwasher' : 'Washer',
      detail: r.body || 'Cycle finished',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'ev_charge_complete',
    ttlMs: 30 * 60_000,
    match: (h, a) => (/tesla|rivian|ev\s+charg|supercharg|charging complete|idle fee/i.test(`${a} ${h}`) ? 0.94 : 0),
    extract: (r, c, nowMs) => ({
      vehicle: r.title || 'EV',
      batteryPct: extractPercent(c) ?? 80,
      detail: r.body || 'Charging complete',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'expense_receipt',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/apple pay|wallet|amex|commbank|up bank|wise|revolut|stripe|spent\s+\$|charged\s+\$/i.test(`${a} ${h}`) ? 0.91 : 0),
    extract: (r, c, nowMs) => ({
      merchant: r.title || 'Card Payment',
      amount: extractAmount(c) || '$0.00',
      detail: r.body || 'Approved',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'transit_departure',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/train|tram|bus|ferry|platform\s+\d|departs in|citymapper|tripview/i.test(`${a} ${h}`) ? 0.9 : 0),
    extract: (r, c, nowMs) => ({
      line: r.title || 'Transit',
      departsInMin: extractMinutes(c) ?? 5,
      detail: r.body || 'Departing soon',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'traffic_delay',
    ttlMs: 25 * 60_000,
    match: (h, a) => (/traffic|congestion|accident ahead|\+\d+\s*min delay|waze|google maps/i.test(`${a} ${h}`) ? 0.89 : 0),
    extract: (r, c, nowMs) => ({
      route: r.title || 'Commute',
      delayMin: extractMinutes(c) ?? 12,
      detail: r.body || 'Heavy traffic ahead',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'smart_timer',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/\btimer\b|alarm|countdown|pomodoro/i.test(`${a} ${h}`) ? 0.9 : 0),
    extract: (r, c, nowMs) => {
      const mins = extractMinutes(c) ?? 1;
      return {
        label: r.title || 'Timer',
        remainingSec: mins * 60,
        endsAtMs: nowMs + mins * 60_000,
        receivedAtMs: nowMs,
        ...(r.metadata ?? {}),
      };
    },
  },
  {
    cardId: 'parking_pin',
    ttlMs: 8 * 3600_000,
    match: (h, a) => (/parked|parking|carplay disconnected|saved car/i.test(`${a} ${h}`) ? 0.92 : 0),
    extract: (r, _c, nowMs) => ({
      label: r.title || 'Parked Car',
      detail: r.body || 'Spot saved',
      parkedAtMs: nowMs,
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'hotel_checkin',
    ttlMs: 4 * 3600_000,
    match: (h, a) => (/hotel|airbnb|check-?in|check-?out|room\s+\d|door code/i.test(`${a} ${h}`) ? 0.9 : 0),
    extract: (r, _c, nowMs) => ({
      property: r.title || 'Hotel Stay',
      detail: r.body || 'Check-in ready',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'medication_habit',
    ttlMs: 45 * 60_000,
    match: (h, a) => (/medication|meds|vitamins|supplement|pill|take your/i.test(`${a} ${h}`) ? 0.92 : 0),
    extract: (r, _c, nowMs) => ({
      label: r.title || 'Daily Supplement',
      detail: r.body || 'Scheduled now',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'shared_location_arrival',
    ttlMs: 15 * 60_000,
    match: (h, a) => (/arrived at|just got to|find my|left work/i.test(`${a} ${h}`) ? 0.88 : 0),
    extract: (r, _c, nowMs) => ({
      person: r.sender || r.title || 'Contact',
      place: r.body || 'Arrived',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'birthday_reminder',
    ttlMs: 12 * 3600_000,
    match: (h, a) => (/birthday|bday/i.test(`${a} ${h}`) ? 0.92 : 0),
    extract: (r, _c, nowMs) => ({
      person: r.sender || r.title || 'Friend',
      detail: r.body || 'Birthday today',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'group_chat_burst',
    ttlMs: 10 * 60_000,
    match: (h, a) => (/group chat|\d+\s+new messages|messages in/i.test(`${a} ${h}`) ? 0.87 : 0),
    extract: (r, _c, nowMs) => ({
      group: r.title || 'Group Chat',
      summary: r.body || 'Active conversation',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
  {
    cardId: 'incoming_text',
    ttlMs: 15 * 60_000,
    match: (h, a, r) => (/messages|imessage|sms|whatsapp|telegram|signal|messenger/i.test(a) || Boolean(r.sender && r.body) ? 0.8 : 0),
    extract: (r, _c, nowMs) => ({
      sender: r.sender || r.title || 'Text',
      handle: r.handle || r.sender || r.title || 'unknown',
      body: r.body || r.title || '',
      channel: /whatsapp/i.test(r.app ?? '') ? 'whatsapp' : /sms/i.test(r.app ?? '') ? 'sms' : 'imessage',
      receivedAtMs: nowMs,
      ...(r.metadata ?? {}),
    }),
  },
];

/**
 * Classifies any raw notification / webhook / Shortcut / Home Assistant event into one of the 50 ContextOS cards.
 */
export function classifyContextIntake(raw: RawContextIntake, nowMs = Date.now()): ClassifiedContextEvent {
  // 1. Explicit cardId bypass (direct structured event for any of the 50 cards!)
  if (raw.cardId && raw.cardId.trim()) {
    return {
      cardId: raw.cardId.trim(),
      confidence: 1.0,
      payload: {
        title: raw.title,
        body: raw.body,
        sender: raw.sender,
        handle: raw.handle,
        app: raw.app,
        receivedAtMs: nowMs,
        ...(raw.metadata ?? {}),
      },
      ttlMs: typeof raw.ttlMs === 'number' && raw.ttlMs > 0 ? raw.ttlMs : 20 * 60_000,
      receivedAtMs: nowMs,
    };
  }

  const app = (raw.app ?? raw.source ?? '').trim();
  const combined = `${raw.title ?? ''} ${raw.body ?? ''} ${raw.sender ?? ''}`.trim();

  let bestRule: ClassificationRule | null = null;
  let bestScore = 0;

  for (const rule of RULES) {
    const score = rule.match(combined, app, raw);
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  if (bestRule && bestScore > 0) {
    return {
      cardId: bestRule.cardId,
      confidence: bestScore,
      payload: bestRule.extract(raw, combined, nowMs),
      ttlMs: typeof raw.ttlMs === 'number' && raw.ttlMs > 0 ? raw.ttlMs : bestRule.ttlMs,
      receivedAtMs: nowMs,
    };
  }

  // Safe default fallback: route unrecognized text notifications to breaking_news_brief or incoming_text
  return {
    cardId: raw.sender ? 'incoming_text' : 'breaking_news_brief',
    confidence: 0.55,
    payload: {
      headline: raw.title || 'Update',
      title: raw.title || 'Update',
      body: raw.body || raw.title || '',
      sender: raw.sender || raw.app || 'ContextOS',
      handle: raw.handle || raw.sender || '',
      source: raw.app || raw.source || 'Webhook',
      receivedAtMs: nowMs,
      ...(raw.metadata ?? {}),
    },
    ttlMs: typeof raw.ttlMs === 'number' && raw.ttlMs > 0 ? raw.ttlMs : 15 * 60_000,
    receivedAtMs: nowMs,
  };
}
