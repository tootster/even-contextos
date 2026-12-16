/**
 * Pure deterministic consumer email-to-card extractor for ContextOS Relay.
 *
 * Works identically with Gmail API & Microsoft Outlook Graph message metadata
 * (no LLM calls, zero external dependencies — same deterministic parser model as Shop & TripIt).
 *
 * Extracts structured, `@contextos/core` 50-card-compatible payloads for:
 *   1. `boarding_pass_gate_change` (gate change / flight delay / boarding now)
 *   2. `flight_gate`               (flight confirmation / check-in open within 24h)
 *   3. `hotel_checkin`             (Booking.com / Airbnb / Hilton / Marriott / Hyatt / hotel check-in)
 *   4. `package_delivery`          (Amazon / AusPost / FedEx / UPS / DHL / DoorDash / Uber Eats)
 *   5. `expense_receipt`           (Apple Pay / Stripe / Amex / CommBank / Wise / bank charge)
 *   6. `vip_email`                 (unread + important/direct human email, skipping newsletters/noreply)
 */

export interface EmailMessageMeta {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAtMs: number;
  isUnread: boolean;
  isImportant: boolean;
}

export interface ExtractedEmailCard {
  cardId: string;
  payload: Record<string, unknown>;
  ttlMs: number;
  confidence: number;
}

const HOUR_MS = 60 * 60_000;
const FUTURE_SKEW_MS = 10 * 60_000;

const MAX_AGE_GATE_CHANGE_MS = 12 * HOUR_MS;
const MAX_AGE_FLIGHT_GATE_MS = 24 * HOUR_MS;
const MAX_AGE_HOTEL_MS = 48 * HOUR_MS;
const MAX_AGE_DELIVERY_MS = 24 * HOUR_MS;
const MAX_AGE_EXPENSE_MS = 24 * HOUR_MS;
const MAX_AGE_VIP_EMAIL_MS = 6 * HOUR_MS;

const NON_AIRLINE_TWO_LETTER = new Set([
  'AM', 'PM', 'AT', 'BY', 'IN', 'IS', 'IT', 'NO', 'OF', 'ON', 'OR', 'TO', 'UP', 'US',
  'ID', 'PO', 'ST', 'RD', 'RM', 'DR', 'MR', 'MS', 'TX', 'CA', 'NY', 'UK', 'EU', 'AU',
  'NZ', 'HK', 'SG', 'JP', 'DE', 'FR', 'ET', 'PT', 'CT', 'MT', 'UT', 'HR', 'YR', 'WK',
  'MO', 'KB', 'MB', 'GB', 'TB', 'IP', 'OS', 'UI', 'UX', 'AI', 'ML', 'PR', 'CI', 'CD',
  'DB', 'QA', 'VP', 'TV', 'AC', 'DC', 'UV', 'EV', 'FX', 'GO', 'DO', 'SO', 'AN', 'AS',
  'BE', 'HE', 'ME', 'MY', 'WE', 'IF', 'OK',
]);

const PAYMENT_SENDER_RE =
  /\b(?:apple\s*pay|email\.apple\.com|stripe|amex|american\s*express|commbank|commonwealth\s*bank|wise|transferwise|revolut|up\s*bank|chase|citibank|citi|anz|nab|westpac|monzo|paypal|square|bank\s*of\s*america|capital\s*one|wells\s*fargo)\b/i;

const AUTOMATED_LOCAL_PART_RE =
  /(?:^|[._+-])(?:no[-_]?reply|do[-_]?not[-_]?reply|noreply|donotreply|mailer[-_]?daemon|postmaster|bounce|bounces|newsletter|newsletters|digest|notifications?|notify|marketing|promo|promotions|offers|deals|updates?|news|automated|auto|robot|bot|alerts?|billing|receipts?|invoices?|info|support|feedback|survey|campaign|mailer|editorial|hello)(?:$|[._+-])/i;

const NEWSLETTER_DOMAIN_RE =
  /(?:^|\.)(?:substack\.com|beehiiv\.com|mailchimp\.com|list-manage\.com|sendgrid\.net|klaviyo\.com|hubspot(?:email)?\.(?:com|net)|constantcontact\.com|convertkit\.com|campaignmonitor\.com|mailgun\.org|amazonses\.com|facebookmail\.com|mail\.beehiiv\.com|email\.medium\.com|e\.linkedin\.com)$/i;

const NEWSLETTER_CONTENT_RE =
  /\b(?:unsubscribe|view\s+in\s+(?:your\s+)?browser|view\s+as\s+a\s+web\s*page|manage\s+(?:your\s+)?(?:email\s+)?preferences|manage\s+your\s+subscription|opt[\s-]?out|weekly\s+digest|daily\s+digest|monthly\s+(?:digest|newsletter)|newsletter|limited[\s-]time\s+offer|flash\s+sale|\d{1,2}%\s*off|verification\s+code|one[\s-]time\s+(?:passcode|code|password)|\botp\b|reset\s+your\s+password|verify\s+your\s+email|confirm\s+your\s+email)\b/i;

const PROMO_SPAM_RE =
  /\b(?:unsubscribe|weekly\s+deals|cheap\s+flights|save\s+up\s+to|\d{1,2}%\s*off|flash\s+sale|limited[\s-]time\s+offer|promo\s+code|coupon|black\s+friday|cyber\s+monday|review\s+your\s+recent\s+purchase)\b/i;

const AIRLINE_CUE_RE =
  /\b(?:qantas|united|delta|american\s+airlines|virgin\s+australia|virgin\s+atlantic|jetstar|singapore\s+airlines|emirates|etihad|qatar\s+airways|british\s+airways|lufthansa|air\s+france|klm|ana|all\s+nippon|jal|japan\s+airlines|cathay\s+pacific|air\s+new\s+zealand|air\s+canada|southwest|alaska\s+airlines|jetblue|easyjet|ryanair|scoot|airasia|tripit|flighty|flight|boarding\s+pass|departure\s+gate|terminal)\b/i;

const HOTEL_BRAND_RE =
  /\b(?:booking\.com|airbnb|vrbo|hilton|marriott|bonvoy|hyatt|ihg|accor|expedia|agoda|sonder|four\s+seasons|sheraton|westin|ritz[\s-]?carlton|intercontinental|crowne\s+plaza|novotel|sofitel|radisson|fairmont|st\.?\s*regis|waldorf|conrad|kimpton|ace\s+hotel|langham|shangri[\s-]?la)\b/i;

const URGENT_HUMAN_RE =
  /\b(?:urgent|asap|action\s+required|sign[\s-]?off|deadline|eod|today|quick\s+question|please\s+review|can\s+you|need\s+your|blocking|approved\?|waiting\s+on)\b/i;

// ============================================================================
// Shared Parsing Helpers
// ============================================================================

function parseFromHeader(rawFrom: string): { displayName: string; email: string; localPart: string; domain: string } {
  const trimmed = (rawFrom ?? '').trim();
  const angleMatch = trimmed.match(/^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>$/);
  let displayName = '';
  let email = '';

  if (angleMatch) {
    displayName = (angleMatch[1] ?? '').trim().replace(/^["']|["']$/g, '').trim();
    email = (angleMatch[2] ?? '').trim().toLowerCase();
  } else {
    const bareMatch = trimmed.match(/([^\s<>@]+@[^\s<>@]+)/);
    if (bareMatch) {
      email = bareMatch[1]!.toLowerCase();
      displayName = trimmed.replace(bareMatch[0], '').replace(/[<>"]/g, '').trim();
    } else {
      displayName = trimmed.replace(/^["']|["']$/g, '').trim();
    }
  }

  const atIdx = email.indexOf('@');
  const localPart = atIdx > 0 ? email.slice(0, atIdx) : '';
  const domain = atIdx > 0 ? email.slice(atIdx + 1) : '';
  return { displayName, email, localPart, domain };
}

function isWithinAge(receivedAtMs: number, nowMs: number, maxAgeMs: number): boolean {
  if (!Number.isFinite(receivedAtMs)) return false;
  const ageMs = nowMs - receivedAtMs;
  return ageMs >= -FUTURE_SKEW_MS && ageMs <= maxAgeMs;
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function isNewsletterOrAutomated(email: EmailMessageMeta): boolean {
  const fromInfo = parseFromHeader(email.from);
  if (fromInfo.localPart && AUTOMATED_LOCAL_PART_RE.test(fromInfo.localPart)) {
    return true;
  }
  if (fromInfo.domain && NEWSLETTER_DOMAIN_RE.test(fromInfo.domain)) {
    return true;
  }
  if (/\b(?:no[-_]?reply|noreply|newsletter|digest|automated|notifications?)\b/i.test(email.from)) {
    return true;
  }
  const combined = `${email.subject} ${email.snippet}`;
  if (NEWSLETTER_CONTENT_RE.test(combined)) {
    return true;
  }
  return false;
}

function looksLikeDirectHuman(email: EmailMessageMeta): boolean {
  const fromInfo = parseFromHeader(email.from);
  if (!fromInfo.email || !fromInfo.localPart || !fromInfo.domain) return false;
  if (AUTOMATED_LOCAL_PART_RE.test(fromInfo.localPart)) return false;
  if (NEWSLETTER_DOMAIN_RE.test(fromInfo.domain)) return false;

  // Two-word human display name (e.g. "Elena Vance") or clean human local part (e.g. "elena.vance", "alex")
  const hasHumanDisplayName = /^[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,2}$/.test(fromInfo.displayName);
  const hasCleanLocalPart = /^[a-z][a-z0-9._-]{1,28}$/i.test(fromInfo.localPart) && !/\d{4,}/.test(fromInfo.localPart);
  return hasHumanDisplayName || (hasCleanLocalPart && !/\b(?:team|store|shop|service|admin|system|cloud)\b/i.test(fromInfo.localPart));
}

// ============================================================================
// Entity Extractors
// ============================================================================

function extractFlightCode(text: string): string | null {
  // 1. Explicit "Flight QF1" / "Flight UA 875" / "Flight B6 415"
  const explicit = text.match(/\bflight\s+#?([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/i);
  if (explicit) {
    const prefix = explicit[1]!.toUpperCase();
    const num = explicit[2]!;
    if (!NON_AIRLINE_TWO_LETTER.has(prefix)) {
      return `${prefix}${num}`;
    }
  }

  // 2. Case-sensitive IATA 2-letter airline designator + 1..4 digits (e.g. QF1, UA875, SQ 221)
  const re = /\b([A-Z]{2})\s?(\d{1,4})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const prefix = match[1]!;
    const num = match[2]!;
    if (NON_AIRLINE_TWO_LETTER.has(prefix)) continue;

    // Skip tokens immediately preceded by gate/terminal/room/seat/order markers
    const before = text.slice(Math.max(0, match.index - 14), match.index);
    if (/(?:gate|terminal|room|suite|unit|seat|order|track(?:ing)?|ref|#)\s*$/i.test(before)) {
      continue;
    }
    return `${prefix}${num}`;
  }

  return null;
}

function isValidGateToken(token: string | undefined): token is string {
  if (!token) return false;
  return /^[A-Z]?\d{1,3}[A-Z]?$/i.test(token) && /\d/.test(token);
}

function extractGateTransition(text: string): { newGate: string | null; previousGate: string | null } {
  // Pattern 1: "gate changed/moved from A4 to B12" or "gate A4 -> B12"
  const transition = text.match(
    /\bgate(?:\s+(?:changed|moved|updated|reassigned))?\s+(?:from\s+)?(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\s*(?:to|->|→|=>)\s*(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\b/i,
  );
  if (transition && isValidGateToken(transition[1]) && isValidGateToken(transition[2])) {
    return {
      previousGate: transition[1].toUpperCase(),
      newGate: transition[2].toUpperCase(),
    };
  }

  // Pattern 2: "new gate B12 (was A4 / previously Gate A4)"
  const newThenPrev = text.match(
    /\b(?:new\s+gate|now(?:\s+departing)?(?:\s+at|\s+from)?\s+gate)\s*[:#-]?\s*([A-Z]?\d{1,3}[A-Z]?)\b[\s\S]{0,40}?\b(?:was|previously|from|old\s+gate)\s+(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\b/i,
  );
  if (newThenPrev && isValidGateToken(newThenPrev[1]) && isValidGateToken(newThenPrev[2])) {
    return {
      newGate: newThenPrev[1].toUpperCase(),
      previousGate: newThenPrev[2].toUpperCase(),
    };
  }

  // Pattern 3: "was Gate A4, now Gate B12"
  const prevThenNew = text.match(
    /\b(?:was|previously|old\s+gate)\s+(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\b[\s\S]{0,30}?\b(?:now|new\s+gate)\s*(?:is\s+)?(?:gate\s+)?([A-Z]?\d{1,3}[A-Z]?)\b/i,
  );
  if (prevThenNew && isValidGateToken(prevThenNew[1]) && isValidGateToken(prevThenNew[2])) {
    return {
      previousGate: prevThenNew[1].toUpperCase(),
      newGate: prevThenNew[2].toUpperCase(),
    };
  }

  // Pattern 4: Explicit "new gate: B12"
  const newOnly = text.match(/\bnew\s+gate\s*(?:is\s*)?[:#-]?\s*([A-Z]?\d{1,3}[A-Z]?)\b/i);
  if (newOnly && isValidGateToken(newOnly[1])) {
    return { newGate: newOnly[1].toUpperCase(), previousGate: null };
  }

  // Pattern 5: Generic "Gate B12"
  const generic = text.match(/\bgate\s*[:#-]?\s*([A-Z]?\d{1,3}[A-Z]?)\b/i);
  if (generic && isValidGateToken(generic[1])) {
    return { newGate: generic[1].toUpperCase(), previousGate: null };
  }

  return { newGate: null, previousGate: null };
}

function extractTerminal(text: string): string | null {
  const full = text.match(/\b(international|domestic)\s+terminal\b/i);
  if (full) {
    const kind = full[1]!;
    return `${kind[0]!.toUpperCase()}${kind.slice(1).toLowerCase()} Terminal`;
  }
  const named = text.match(/\bterminal\s+([A-Z0-9]{1,3})\b/i);
  if (named) return `Terminal ${named[1]!.toUpperCase()}`;
  const short = text.match(/\b(T[1-9][A-Z]?)\b/);
  if (short) return short[1]!;
  return null;
}

function extractDelayMinutes(text: string): number | null {
  const hrMin = text.match(/\bdelay(?:ed)?(?:\s+by)?\s+(\d{1,2})\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d{1,2})\s*(?:m|min|mins|minutes))?/i);
  if (hrMin) {
    const hrs = Number(hrMin[1]);
    const mins = Number(hrMin[2] ?? 0);
    if (Number.isFinite(hrs) && Number.isFinite(mins)) {
      return hrs * 60 + mins;
    }
  }
  const minsMatch = text.match(/\bdelay(?:ed)?(?:\s+by)?\s+(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/i);
  if (minsMatch) {
    const mins = Number(minsMatch[1]);
    if (Number.isFinite(mins) && mins > 0) return mins;
  }
  const plusMins = text.match(/\+(\d{1,3})\s*(?:m|min|mins)\b/i);
  if (plusMins && /delay/i.test(text)) {
    const mins = Number(plusMins[1]);
    if (Number.isFinite(mins) && mins > 0) return mins;
  }
  return null;
}

function extractFlightDestination(text: string): string | null {
  // 1. Airport route "SYD -> LAX" / "SYD → NRT" / "SYD to SFO"
  const route = text.match(/\b([A-Z]{3})\s*(?:->|→|to|-)\s*([A-Z]{3})\b/);
  if (route && route[1] !== route[2]) {
    return route[2]!;
  }

  // 2. "to Tokyo (NRT)" / "to London Heathrow" / "to San Francisco"
  const toCity = text.match(
    /\bto\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2}(?:\s*\([A-Z]{3}\))?)(?=$|[\s,.;:!|—–-]|\s+(?:is|has|departs?|departing|leaves?|at|on|from|gate|terminal|check-?in)\b)/,
  );
  if (toCity) {
    const dest = cleanText(toCity[1]!);
    if (!/^(?:Gate|Terminal|Check|Confirm|View|Manage|Your|Board|Airport)$/i.test(dest)) {
      return dest;
    }
  }

  return null;
}

function extractAirline(from: string, text: string): string | null {
  const m = `${from} ${text}`.match(
    /\b(Qantas|United|Delta|American Airlines|Virgin Australia|Virgin Atlantic|Jetstar|Singapore Airlines|Emirates|Qatar Airways|British Airways|Lufthansa|Air France|KLM|ANA|JAL|Japan Airlines|Cathay Pacific|Air New Zealand|Air Canada|Southwest|Alaska Airlines|JetBlue|EasyJet|Ryanair)\b/i,
  );
  return m ? m[1]! : null;
}

function extractHotelProperty(email: EmailMessageMeta): string {
  const candidates = [email.subject, email.snippet];
  for (const src of candidates) {
    const patterns = [
      /\b(?:check[\s-]?in(?:\s+instructions)?|stay|reservation|booking|welcome)\s+(?:at|for|to)\s+([A-Z][A-Za-z0-9&'’.\- ]{2,48}?)(?=\s+(?:is|starts?|opens?|tomorrow|today|on|from|check[\s-]?in|room|door|pin|code)\b|[|—–,!.;:]|$)/i,
      /\b(?:hotel|property)\s*[:\-–—]\s*([A-Z][A-Za-z0-9&'’.\- ]{2,48}?)(?=[|—–,!.;:]|$)/i,
      /[—–\-|:]\s*((?:Park Hyatt|Grand Hyatt|Hyatt|Hilton|Marriott|Sheraton|Westin|Ritz[\s-]?Carlton|Four Seasons|The Langham|InterContinental|Novotel|Sofitel|Sonder|W Hotel|Waldorf|Conrad)[A-Za-z0-9&'’.\- ]{0,36})(?=[|—–,!.;:]|$)/i,
    ];
    for (const pattern of patterns) {
      const m = src.match(pattern);
      if (m && m[1]) {
        const cleaned = cleanText(m[1]).replace(/[\s\-–—:,|]+$/, '');
        if (cleaned.length >= 3 && !/^(?:your|the|our|a)\s+stay$/i.test(cleaned)) {
          return cleaned;
        }
      }
    }
  }

  const brand = `${email.subject} ${email.snippet}`.match(
    /\b((?:Park Hyatt|Grand Hyatt|Hyatt Regency|Hyatt|Hilton|Marriott|Sheraton|Westin|Ritz[\s-]?Carlton|Four Seasons|The Langham|InterContinental|Novotel|Sofitel|Sonder)[A-Za-z0-9&'’.\- ]{0,28})/i,
  );
  if (brand && brand[1]) {
    return cleanText(brand[1]).replace(/\b(?:is|for|at|on|in|check[\s-]?in)$/i, '').trim();
  }

  const fromInfo = parseFromHeader(email.from);
  return cleanText(email.subject).slice(0, 48) || fromInfo.displayName || 'Hotel Stay';
}

function extractHotelRoom(text: string): string | null {
  const m = text.match(/\b(?:room|rm|suite|unit|apt|apartment)\s*#?\s*([A-Z]?\d{1,5}[A-Z]?)\b/i);
  return m && m[1] ? m[1].toUpperCase() : null;
}

function extractHotelDoorPin(text: string): string | null {
  const patterns = [
    /\b(?:door\s*(?:code|pin)|keypad(?:\s*(?:code|pin))?|access\s*(?:code|pin)|entry\s*(?:code|pin)|lock\s*(?:code|pin)|room\s*pin|check[\s-]?in\s*pin)\s*(?:is\s*)?[:#-]?\s*([0-9A-Z#*]{3,10})(?=$|[\s,.;)!?])/i,
    /\bpin\s*(?:is\s*)?[:#-]\s*([0-9A-Z#*]{3,10})(?=$|[\s,.;)!?])/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1] && /\d/.test(m[1])) {
      return m[1].toUpperCase();
    }
  }
  return null;
}

function extractCheckInTime(text: string): string | null {
  const m = text.match(
    /\bcheck[\s-]?(?:in|out)(?:\s+(?:starts|opens|begins|is))?(?:\s+(?:after|at|from|by))?\s+(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i,
  );
  return m && m[1] ? m[1].toUpperCase().replace(/\s+/g, ' ') : null;
}

function detectDeliveryCarrier(from: string, text: string): string | null {
  const hay = `${from} ${text}`;
  const carriers: ReadonlyArray<readonly [RegExp, string]> = [
    [/\buber\s*eats\b/i, 'Uber Eats'],
    [/\bdoordash\b/i, 'DoorDash'],
    [/\bdeliveroo\b/i, 'Deliveroo'],
    [/\bmenulog\b/i, 'Menulog'],
    [/\binstacart\b/i, 'Instacart'],
    [/\b(?:auspost|australia\s*post)\b/i, 'AusPost'],
    [/\bstartrack\b/i, 'StarTrack'],
    [/\bfedex\b/i, 'FedEx'],
    [/\bups\b|ups\.com/i, 'UPS'],
    [/\bdhl\b/i, 'DHL'],
    [/\busps\b/i, 'USPS'],
    [/\bamazon\b/i, 'Amazon'],
    [/\bdpd\b/i, 'DPD'],
    [/\broyal\s*mail\b/i, 'Royal Mail'],
    [/\baramex\b/i, 'Aramex'],
  ];
  for (const [re, label] of carriers) {
    if (re.test(hay)) return label;
  }
  return null;
}

function extractDeliveryItem(email: EmailMessageMeta, carrier: string): string {
  // "Out for delivery: Sony WH-1000XM5 Headphones"
  const colonSubject = email.subject.match(
    /(?:out\s+for\s+delivery|arriving\s+(?:today|soon|now)|delivered|on\s+its\s+way|shipment\s+update)\s*[:\-–—]\s*(.+)$/i,
  );
  if (colonSubject && colonSubject[1]) {
    const item = cleanText(colonSubject[1]);
    if (item.length >= 2 && !/^your\s+(?:package|parcel|order)$/i.test(item)) {
      return item.slice(0, 64);
    }
  }

  // "Your DoorDash order from Din Tai Fung is arriving"
  const fromVendor = `${email.subject} ${email.snippet}`.match(
    /\b(?:order|delivery|parcel|package|shipment)\s+from\s+([A-Z][A-Za-z0-9&'’.\- ]{1,40}?)(?=\s+(?:is|has|was|will|arriving|out|delivered)\b|\s+-\s+|[,.;:!|—–]|$)/i,
  );
  if (fromVendor && fromVendor[1]) {
    const vendor = cleanText(fromVendor[1]);
    if (vendor.length >= 2) return vendor;
  }

  // "Dropped off at your front door from Messina Gelato"
  const droppedFrom = email.snippet.match(/\bfrom\s+([A-Z][A-Za-z0-9&'’.\- ]{1,40}?)(?=[,.;:!|]|$)/);
  if (droppedFrom && droppedFrom[1]) {
    const vendor = cleanText(droppedFrom[1]);
    if (vendor.length >= 2 && vendor.toLowerCase() !== carrier.toLowerCase()) {
      return vendor;
    }
  }

  return cleanText(email.subject).slice(0, 64) || `${carrier} Delivery`;
}

function extractDeliveryEta(text: string): { eta: string | null; etaMin: number | null } {
  const minsMatch = text.match(/\b(?:in|arriving\s+in|eta|about|approx\.?)\s+(\d{1,3})\s*(?:min|mins|minute|minutes|m)\b/i);
  if (minsMatch) {
    const etaMin = Number(minsMatch[1]);
    if (Number.isFinite(etaMin) && etaMin >= 0 && etaMin <= 240) {
      return { eta: `${etaMin} min`, etaMin };
    }
  }

  const windowMatch = text.match(
    /\b(\d{1,2}(?::\d{2})?\s*(?:AM|PM)\s*[-–—to]+\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i,
  );
  if (windowMatch) {
    return { eta: cleanText(windowMatch[1]!).toUpperCase(), etaMin: null };
  }

  const byTime = text.match(/\b((?:by|before|around|at)\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i);
  if (byTime) {
    return { eta: cleanText(byTime[1]!), etaMin: null };
  }

  if (/\btoday\b/i.test(text)) {
    return { eta: 'Today', etaMin: null };
  }
  return { eta: null, etaMin: null };
}

interface ExtractedCurrencyAmount {
  amount: number;
  currency: string;
  amountText: string;
}

function formatAmountAscii(amount: number, currency: string): string {
  const formatted = currency === 'JPY' ? String(Math.round(amount)) : amount.toFixed(2);
  switch (currency) {
    case 'USD':
      return `$${formatted}`;
    case 'AUD':
      return `A$${formatted}`;
    case 'CAD':
      return `C$${formatted}`;
    case 'NZD':
      return `NZ$${formatted}`;
    case 'SGD':
      return `S$${formatted}`;
    default:
      return `${currency} ${formatted}`;
  }
}

function extractCurrencyAmount(text: string, defaultCurrency: string): ExtractedCurrencyAmount | null {
  const patterns: ReadonlyArray<{
    re: RegExp;
    parse: (m: RegExpMatchArray) => { amount: number; currency: string } | null;
  }> = [
    // Explicit multi-char symbol prefix: A$18.90, US$42.00, C$12.00, NZ$15.00, S$20.00
    {
      re: /\b(A|AU|US|C|CA|NZ|S|SG|HK)\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/i,
      parse: (m) => {
        const prefix = m[1]!.toUpperCase();
        const map: Record<string, string> = {
          A: 'AUD', AU: 'AUD', US: 'USD', C: 'CAD', CA: 'CAD',
          NZ: 'NZD', S: 'SGD', SG: 'SGD', HK: 'HKD',
        };
        const amount = Number(m[2]!.replace(/,/g, ''));
        return Number.isFinite(amount) && amount > 0 ? { amount, currency: map[prefix] ?? defaultCurrency } : null;
      },
    },
    // ISO code before amount: AUD 18.90, USD $20.00, EUR 34.20, GBP 14.50, JPY 1500
    {
      re: /\b(USD|AUD|EUR|GBP|CAD|NZD|SGD|JPY|CHF|HKD)\s*(?:\$|€|£|¥)?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/i,
      parse: (m) => {
        const amount = Number(m[2]!.replace(/,/g, ''));
        return Number.isFinite(amount) && amount > 0 ? { amount, currency: m[1]!.toUpperCase() } : null;
      },
    },
    // Symbol + amount + trailing ISO code: $20.00 USD, $18.90 AUD
    {
      re: /(\$|€|£|¥)\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(USD|AUD|EUR|GBP|CAD|NZD|SGD|JPY|CHF|HKD)\b/i,
      parse: (m) => {
        const amount = Number(m[2]!.replace(/,/g, ''));
        return Number.isFinite(amount) && amount > 0 ? { amount, currency: m[3]!.toUpperCase() } : null;
      },
    },
    // Amount + trailing ISO code: 34.20 EUR
    {
      re: /\b(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(USD|AUD|EUR|GBP|CAD|NZD|SGD|JPY|CHF|HKD)\b/i,
      parse: (m) => {
        const amount = Number(m[1]!.replace(/,/g, ''));
        return Number.isFinite(amount) && amount > 0 ? { amount, currency: m[2]!.toUpperCase() } : null;
      },
    },
    // Single-symbol prefix: €34.20, £14.20, ¥1500, $6.50
    {
      re: /(€|£|¥|\$)\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\b/,
      parse: (m) => {
        const sym = m[1]!;
        const amount = Number(m[2]!.replace(/,/g, ''));
        const currency =
          sym === '€' ? 'EUR' : sym === '£' ? 'GBP' : sym === '¥' ? 'JPY' : defaultCurrency;
        return Number.isFinite(amount) && amount > 0 ? { amount, currency } : null;
      },
    },
  ];

  for (const { re, parse } of patterns) {
    const m = text.match(re);
    if (!m) continue;
    const parsed = parse(m);
    if (parsed) {
      return {
        amount: parsed.amount,
        currency: parsed.currency,
        amountText: formatAmountAscii(parsed.amount, parsed.currency),
      };
    }
  }
  return null;
}

function detectPaymentMethod(from: string, text: string): string {
  const hay = `${from} ${text}`;
  if (/\bapple\s*pay\b/i.test(hay)) return 'Apple Pay';
  if (/\bstripe\b/i.test(hay)) return 'Stripe';
  if (/\b(?:amex|american\s*express)\b/i.test(hay)) return 'Amex';
  if (/\b(?:commbank|commonwealth\s*bank)\b/i.test(hay)) return 'CommBank';
  if (/\b(?:wise|transferwise)\b/i.test(hay)) return 'Wise';
  if (/\brevolut\b/i.test(hay)) return 'Revolut';
  if (/\bup\s*bank\b/i.test(hay)) return 'Up Bank';
  if (/\bchase\b/i.test(hay)) return 'Chase';
  if (/\bpaypal\b/i.test(hay)) return 'PayPal';
  if (/\bmonzo\b/i.test(hay)) return 'Monzo';
  return 'Card';
}

function extractMerchant(email: EmailMessageMeta, method: string): string {
  const sources = [email.subject, email.snippet];
  const patterns = [
    /\b(?:receipt|invoice|payment)\s+from\s+([A-Z][A-Za-z0-9&'’.\- ]{1,42}?)(?=\s*(?:#|\(|for\b|on\b|using\b|via\b|was\b|of\b)|\s+-\s+|[,.;:!|—–]|$)/i,
    /\b(?:purchase|charge|transaction|spent(?:\s+[^\s]+)?|paid(?:\s+[^\s]+)?|payment(?:\s+of\s+[^\s]+(?:\s+[A-Z]{3})?)?)\s+(?:at|to|with|by)\s+([A-Z][A-Za-z0-9&'’.\- ]{1,42}?)(?=\s+(?:on|using|via|was|with|for|ending|card|apple\s*pay)\b|\s+-\s+|[,.;:!|—–()]|$)/i,
    /\bat\s+([A-Z][A-Za-z0-9&'’.\- ]{1,42}?)(?=\s+(?:on\s+your|using|via|was\s+approved|card|ending)\b|\s+-\s+|[,.;:!|—–()]|$)/i,
  ];

  for (const src of sources) {
    for (const p of patterns) {
      const m = src.match(p);
      if (m && m[1]) {
        const cleaned = cleanText(m[1]).replace(/[\s#\-–—:,|]+$/, '');
        if (cleaned.length >= 2 && cleaned.toLowerCase() !== method.toLowerCase()) {
          return cleaned;
        }
      }
    }
  }

  const fromInfo = parseFromHeader(email.from);
  if (fromInfo.displayName && !PAYMENT_SENDER_RE.test(fromInfo.displayName)) {
    return fromInfo.displayName;
  }
  return 'Card Payment';
}

function extractCardLast4(text: string): string | null {
  const m = text.match(/\b(?:ending(?:\s+in)?|x|\*{2,4})\s*(\d{4})\b/i);
  return m ? m[1]! : null;
}

// ============================================================================
// Card Rule Matchers (Priority Order)
// ============================================================================

function tryExtractGateChange(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_GATE_CHANGE_MS)) return null;
  if (PAYMENT_SENDER_RE.test(email.from)) return null;

  const combined = `${email.subject} ${email.snippet}`;
  const hasGateChangePhrase =
    /\bgate\s*(?:change|changed|moved|update|updated|reassigned)\b|\bnew\s+gate\b|\bgate\s+[A-Z]?\d{1,3}[A-Z]?\s*(?:to|->|→)\s*(?:gate\s+)?[A-Z]?\d{1,3}[A-Z]?\b/i.test(
      combined,
    );
  const hasFlightDelayPhrase =
    /\bflight(?:\s+[A-Z0-9]{2,6})?\s+(?:is\s+)?delayed\b|\bdeparture\s+delay(?:ed)?\b|\bdelayed\s+(?:by\s+)?\d+\s*(?:m|min|mins|h|hr|hrs|hour|hours)\b/i.test(
      combined,
    );
  const hasBoardingNowPhrase =
    /\b(?:boarding\s+now|now\s+boarding|final\s+call|last\s+call|gate\s+closing)\b/i.test(combined);

  if (!hasGateChangePhrase && !hasFlightDelayPhrase && !hasBoardingNowPhrase) {
    return null;
  }

  const flight = extractFlightCode(combined);
  const { newGate, previousGate } = extractGateTransition(combined);
  const hasAirlineContext = Boolean(flight || newGate || AIRLINE_CUE_RE.test(`${email.from} ${combined}`));
  if (!hasAirlineContext) return null;

  const terminal = extractTerminal(combined);
  const delayMin = extractDelayMinutes(combined);
  const destination = extractFlightDestination(combined);
  const airline = extractAirline(email.from, combined);

  const status = hasGateChangePhrase
    ? 'GATE CHANGE'
    : /\bfinal\s+call|last\s+call\b/i.test(combined)
      ? 'FINAL CALL'
      : hasBoardingNowPhrase
        ? 'BOARDING'
        : 'DELAYED';

  const payload: Record<string, unknown> = {
    flight: flight ?? 'FLIGHT',
    flightNumber: flight ?? 'FLIGHT',
    status,
    detail: cleanText(email.snippet || email.subject),
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };
  if (newGate) {
    payload.newGate = newGate;
    payload.gate = newGate;
  }
  if (previousGate) {
    payload.previousGate = previousGate;
    payload.oldGate = previousGate;
  }
  if (terminal) payload.terminal = terminal;
  if (delayMin !== null) payload.delayMin = delayMin;
  if (destination) payload.destination = destination;
  if (airline) payload.airline = airline;
  if (hasBoardingNowPhrase) payload.boardingInMin = 0;

  const confidence =
    0.84 +
    (flight ? 0.06 : 0) +
    (newGate ? 0.05 : 0) +
    (previousGate ? 0.03 : 0);

  return {
    cardId: 'boarding_pass_gate_change',
    payload,
    ttlMs: 90 * 60_000,
    confidence: Math.min(0.99, Number(confidence.toFixed(2))),
  };
}

function tryExtractFlightGate(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_FLIGHT_GATE_MS)) return null;
  if (PAYMENT_SENDER_RE.test(email.from)) return null;

  const combined = `${email.subject} ${email.snippet}`;
  if (PROMO_SPAM_RE.test(combined) && !/\b(?:confirmation|check[\s-]?in\s+(?:is\s+)?(?:now\s+)?open|boarding\s+pass|e[\s-]?ticket|booking\s+ref)\b/i.test(combined)) {
    return null;
  }

  const hasFlightAction =
    /\b(?:check[\s-]?in\s+(?:is\s+)?(?:now\s+)?open|online\s+check[\s-]?in|mobile\s+check[\s-]?in|time\s+to\s+check[\s-]?in|boarding\s+pass|flight\s+confirmation|booking\s+confirmed|flight\s+itinerary|e[\s-]?ticket|ready\s+to\s+board|upcoming\s+flight)\b/i.test(
      combined,
    );
  const flight = extractFlightCode(combined);
  const { newGate: gate } = extractGateTransition(combined);
  const terminal = extractTerminal(combined);
  const airline = extractAirline(email.from, combined);
  const hasAirlineCue = Boolean(airline || AIRLINE_CUE_RE.test(`${email.from} ${combined}`));

  if (!hasFlightAction && !(flight && (gate || terminal || hasAirlineCue))) {
    return null;
  }
  if (!flight && !hasAirlineCue) return null;

  const destination = extractFlightDestination(combined);

  const payload: Record<string, unknown> = {
    flight: flight ?? 'FLIGHT',
    flightNumber: flight ?? 'FLIGHT',
    destination: destination ?? 'Upcoming Flight',
    status: 'on_time',
    detail: cleanText(email.snippet || email.subject),
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };
  if (gate) payload.gate = gate;
  if (terminal) payload.terminal = terminal;
  if (airline) payload.airline = airline;

  const confidence =
    0.8 +
    (flight ? 0.08 : 0) +
    (destination ? 0.04 : 0) +
    (gate || terminal ? 0.04 : 0);

  return {
    cardId: 'flight_gate',
    payload,
    ttlMs: 6 * HOUR_MS,
    confidence: Math.min(0.97, Number(confidence.toFixed(2))),
  };
}

function tryExtractHotelCheckin(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_HOTEL_MS)) return null;
  if (PAYMENT_SENDER_RE.test(email.from)) return null;

  const combined = `${email.subject} ${email.snippet}`;
  const fullText = `${email.from} ${combined}`;
  const hasHotelBrand = HOTEL_BRAND_RE.test(fullText);
  const hasCheckinCue =
    /\b(?:check[\s-]?in|check[\s-]?out|room\s+(?:is\s+)?ready|digital\s+key|mobile\s+key|door\s*(?:code|pin)|keypad\s*(?:code|pin)?|access\s*code|arrival\s+instructions|your\s+stay\s+at|hotel\s+(?:confirmation|reservation|booking))\b/i.test(
      combined,
    );

  if (!hasCheckinCue) return null;
  if (!hasHotelBrand && !/\b(?:hotel|resort|hostel|inn|suites?|lodge|motel|stay|room\s*#?\d+|door\s*(?:code|pin)|keypad)\b/i.test(combined)) {
    return null;
  }
  if (PROMO_SPAM_RE.test(combined) && !/\b(?:room\s*#?\d+|door\s*(?:code|pin)|keypad|reservation|confirmation|check[\s-]?in\s+(?:instructions|starts|opens|at|is))\b/i.test(combined)) {
    return null;
  }

  const property = extractHotelProperty(email);
  const room = extractHotelRoom(combined);
  const doorPin = extractHotelDoorPin(combined);
  const checkInTime = extractCheckInTime(combined);

  const mode: 'checkin' | 'checkout' | 'door_code' = /\bcheck[\s-]?out\b/i.test(combined) && !/\bcheck[\s-]?in\b/i.test(combined)
    ? 'checkout'
    : doorPin && !/\bcheck[\s-]?in\b/i.test(combined)
      ? 'door_code'
      : 'checkin';

  const payload: Record<string, unknown> = {
    property,
    hotelName: property,
    mode,
    detail: cleanText(email.snippet || email.subject),
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };
  if (room) {
    payload.room = room;
    payload.roomNumber = room;
  }
  if (doorPin) {
    payload.doorPin = doorPin;
    payload.pin = doorPin;
  }
  if (checkInTime) {
    payload.checkInTime = checkInTime;
    payload.windowTime = checkInTime;
  }

  const confidence =
    0.82 +
    (hasHotelBrand ? 0.06 : 0) +
    (doorPin ? 0.05 : 0) +
    (room ? 0.04 : 0);

  return {
    cardId: 'hotel_checkin',
    payload,
    ttlMs: 6 * HOUR_MS,
    confidence: Math.min(0.97, Number(confidence.toFixed(2))),
  };
}

function tryExtractPackageDelivery(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_DELIVERY_MS)) return null;
  if (PAYMENT_SENDER_RE.test(email.from)) return null;

  const combined = `${email.subject} ${email.snippet}`;
  const carrier = detectDeliveryCarrier(email.from, combined);

  const isOutForDelivery =
    /\b(?:out\s+for\s+delivery|on\s+board\s+(?:for\s+delivery|with\s+(?:the\s+)?driver)|with\s+(?:our\s+)?courier\s+for\s+delivery)\b/i.test(
      combined,
    );
  const isAtDoor =
    /\b(?:left\s+at\s+(?:your\s+)?(?:front\s+)?(?:door|porch)|dropped\s+off\s+at\s+(?:your\s+)?(?:front\s+)?door|at\s+your\s+door)\b/i.test(
      combined,
    );
  const isDelivered =
    !isOutForDelivery &&
    /\b(?:has\s+been\s+delivered|was\s+delivered|package\s+delivered|parcel\s+delivered|order\s+delivered|delivered\s*:|delivered\s+at|delivered\s+today|dropped\s+off)\b/i.test(
      combined,
    );
  const isArriving =
    /\b(?:arriving\s+(?:today|soon|now|in\s+\d+|by\s+\d+)|on\s+(?:its|the)\s+way|driver\s+is\s+(?:nearby|approaching|arriving)|order\s+is\s+(?:nearby|almost\s+there))\b/i.test(
      combined,
    );

  if (!isOutForDelivery && !isAtDoor && !isDelivered && !isArriving) {
    return null;
  }

  if (!carrier && !/\b(?:parcel|package|shipment|courier|tracking|delivery)\b/i.test(combined)) {
    return null;
  }
  if (PROMO_SPAM_RE.test(combined)) {
    return null;
  }

  const resolvedCarrier = carrier ?? 'Delivery';
  const status = isOutForDelivery
    ? 'out_for_delivery'
    : isDelivered
      ? 'delivered'
      : isAtDoor
        ? 'at_door'
        : 'arriving';

  const statusLabel =
    status === 'out_for_delivery'
      ? 'Out for delivery'
      : status === 'delivered'
        ? 'Delivered'
        : status === 'at_door'
          ? 'At front door'
          : 'Arriving soon';

  const itemLabel = extractDeliveryItem(email, resolvedCarrier);
  const { eta, etaMin } = extractDeliveryEta(combined);

  const isFoodCarrier = resolvedCarrier === 'DoorDash' || resolvedCarrier === 'Uber Eats' || resolvedCarrier === 'Deliveroo' || resolvedCarrier === 'Menulog';

  const payload: Record<string, unknown> = {
    carrier: resolvedCarrier,
    carrierOrVendor: resolvedCarrier,
    itemLabel,
    status,
    statusLabel,
    detail: cleanText(email.snippet || email.subject),
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };
  if (eta) payload.eta = eta;
  if (etaMin !== null) payload.etaMin = etaMin;

  const confidence =
    0.84 +
    (carrier ? 0.07 : 0) +
    (eta ? 0.04 : 0);

  return {
    cardId: 'package_delivery',
    payload,
    ttlMs: isFoodCarrier ? 30 * 60_000 : 2 * HOUR_MS,
    confidence: Math.min(0.97, Number(confidence.toFixed(2))),
  };
}

function tryExtractExpenseReceipt(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_EXPENSE_MS)) return null;

  const combined = `${email.subject} ${email.snippet}`;
  const fullText = `${email.from} ${combined}`;
  const hasPaymentProvider = PAYMENT_SENDER_RE.test(fullText);
  const hasChargeCue =
    /\b(?:your\s+receipt|payment\s+receipt|card\s+(?:purchase|charge|payment)|transaction\s+alert|purchase\s+approved|large\s+purchase|you\s+spent|you\s+paid|charged\s+(?:to\s+)?your|amount\s+paid|payment\s+of|purchase\s+at|card\s+ending)\b/i.test(
      combined,
    );

  if (!hasPaymentProvider && !hasChargeCue) return null;
  if (PROMO_SPAM_RE.test(combined) && !hasChargeCue) return null;

  const defaultCurrency = /\b(?:commbank|commonwealth\s*bank|up\s*bank|anz|nab|westpac|\.com\.au)\b/i.test(fullText)
    ? 'AUD'
    : 'USD';

  const extracted = extractCurrencyAmount(combined, defaultCurrency);
  if (!extracted) return null;

  const method = detectPaymentMethod(email.from, combined);
  const merchant = extractMerchant(email, method);
  const cardLast4 = extractCardLast4(combined);

  const payload: Record<string, unknown> = {
    merchant,
    amount: extracted.amount,
    currency: extracted.currency,
    amountText: extracted.amountText,
    method,
    detail: cleanText(email.snippet || email.subject),
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };
  if (cardLast4) payload.cardLast4 = cardLast4;

  const confidence =
    0.82 +
    (hasPaymentProvider ? 0.07 : 0) +
    (hasChargeCue ? 0.05 : 0) +
    (cardLast4 ? 0.02 : 0);

  return {
    cardId: 'expense_receipt',
    payload,
    ttlMs: 30 * 60_000,
    confidence: Math.min(0.97, Number(confidence.toFixed(2))),
  };
}

function tryExtractVipEmail(email: EmailMessageMeta, nowMs: number): ExtractedEmailCard | null {
  if (!email.isUnread) return null;
  if (!isWithinAge(email.receivedAtMs, nowMs, MAX_AGE_VIP_EMAIL_MS)) return null;
  if (isNewsletterOrAutomated(email)) return null;

  const isDirectHuman = looksLikeDirectHuman(email);
  if (!email.isImportant && !isDirectHuman) {
    return null;
  }

  const fromInfo = parseFromHeader(email.from);
  const sender = fromInfo.displayName || fromInfo.localPart || email.from.trim() || 'VIP Sender';
  const subject = cleanText(email.subject) || '(No subject)';
  const snippet = cleanText(email.snippet);
  const urgent = email.isImportant || URGENT_HUMAN_RE.test(`${subject} ${snippet}`);

  const payload: Record<string, unknown> = {
    sender,
    senderEmail: fromInfo.email,
    subject,
    snippet,
    app: 'Mail',
    isVip: true,
    urgent,
    sourceEmailId: email.id,
    receivedAtMs: email.receivedAtMs,
  };

  const confidence = email.isImportant && isDirectHuman ? 0.91 : email.isImportant ? 0.85 : 0.78;

  return {
    cardId: 'vip_email',
    payload,
    ttlMs: 4 * HOUR_MS,
    confidence,
  };
}

/**
 * Extracts glanceable ContextOS cards from Gmail / Outlook Graph message metadata.
 * Pure, deterministic, zero-dependency, and safe on malformed inputs.
 */
export function extractCardsFromEmails(
  emails: readonly EmailMessageMeta[],
  nowMs = Date.now(),
): ExtractedEmailCard[] {
  if (!Array.isArray(emails) || emails.length === 0) return [];

  // Process newest emails first and deduplicate by email id
  const ordered = [...emails].sort((a, b) => (b.receivedAtMs ?? 0) - (a.receivedAtMs ?? 0));
  const seenIds = new Set<string>();
  const results: ExtractedEmailCard[] = [];

  for (const email of ordered) {
    if (!email || typeof email !== 'object') continue;
    const id = typeof email.id === 'string' ? email.id : '';
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }

    const extracted =
      tryExtractGateChange(email, nowMs) ??
      tryExtractFlightGate(email, nowMs) ??
      tryExtractHotelCheckin(email, nowMs) ??
      tryExtractPackageDelivery(email, nowMs) ??
      tryExtractExpenseReceipt(email, nowMs) ??
      tryExtractVipEmail(email, nowMs);

    if (extracted) {
      results.push(extracted);
    }
  }

  return results;
}
