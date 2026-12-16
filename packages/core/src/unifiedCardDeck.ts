// @contextos/core — Unified 50-Card ContextOS Deck & Single Authoritative Selection Engine
// Combines the 20 Core cards + 10 Comms/Social + 10 Home/Health/Productivity + 10 Mobility/Travel/World cards = 50 total cards.
// Powers Even Hub 2.5.0 Built-In Dashboard Widget (`GET /api/widget/data`), Even Glasses Notifications, and G2 512x144 Action Overlay.

import type { SituationState, WorldState } from './types.js';
import {
  ALL_CONTEXT_CARD_IDS,
  CONTEXT_CARD_CATALOG,
  CONTEXT_CARD_TIER_RANK,
  ContextCardSelectorEngine,
  createSampleWorldState,
  evaluateCardNotificationGate,
  sanitizeContextCardText,
  truncateContextCardUtf8,
  type ContextCardId,
  type ContextCardInterruptibilityDecision,
  type ContextCardNotifyUrgency,
  type ContextCardRuntimeSignals,
  type ContextCardTier,
  type EvaluatedContextCard,
} from './contextCardDeck.js';
import { COMMS_CARD_PACK, type CommsCardId } from './packs/commsPack.js';
import { HOME_HEALTH_CARD_PACK, type HomeHealthCardId } from './packs/homeHealthPack.js';
import { MOBILITY_WORLD_CARD_PACK, type MobilityWorldCardId } from './packs/mobilityWorldPack.js';

export type UnifiedContextCardId =
  | ContextCardId
  | CommsCardId
  | HomeHealthCardId
  | MobilityWorldCardId;

export type UnifiedCardDomain =
  | 'core'
  | 'comms_social'
  | 'home_health_prod'
  | 'mobility_world';

export type UnifiedAccentStyle = 'urgent' | 'active' | 'ambient';

export interface UnifiedCardMetadata {
  id: UnifiedContextCardId;
  domain: UnifiedCardDomain;
  name: string;
  description: string;
  tier: ContextCardTier;
  accentStyle: UnifiedAccentStyle;
  sprite: readonly string[];
  notifyUrgency: ContextCardNotifyUrgency;
  notifyCooldownMs: number;
  intakeKeywords: readonly string[];
}

export interface UnifiedEvaluatedCard {
  id: UnifiedContextCardId;
  domain: UnifiedCardDomain;
  title: string;
  tier: ContextCardTier;
  tierRank: number;
  score: number;
  rawScore: number;
  reason: string;
  accentStyle: UnifiedAccentStyle;
  sprite: readonly string[];
  usesAlbumArt: boolean;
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
    bodyLines: string[];
    tapLabel: string;
    holdLabel: string;
    progressRatio?: number;
  };
  behavior: {
    tapCommand: string;
    holdCommand: string;
    quickActionCommand?: string;
    notifyUrgency: ContextCardNotifyUrgency;
    notifyCooldownMs: number;
    notifyTitle: string;
    notifyDescription: string;
    quickReplies?: string[];
    meta?: Record<string, unknown>;
  };
}

export interface UnifiedNotifyCandidate {
  cardId: UnifiedContextCardId;
  dedupeId: string;
  urgency: Exclude<ContextCardNotifyUrgency, 'none'>;
  title: string;
  description: string;
  interruptibility: number;
  reason: string;
  emittedAtMs: number;
}

export interface UnifiedSelectionParams {
  worldState: WorldState;
  signals?: ContextCardRuntimeSignals;
  events?: Record<string, Record<string, unknown>>;
  nowMs?: number;
  suppressedIds?: Set<UnifiedContextCardId>;
  userWeights?: Partial<Record<UnifiedContextCardId, number>>;
}

export interface UnifiedSelectionResult {
  winner: UnifiedEvaluatedCard;
  rankedDeck: UnifiedEvaluatedCard[];
  notifyCandidate: UnifiedNotifyCandidate | null;
  interruptibility: ContextCardInterruptibilityDecision;
  hysteresisHeld: boolean;
  evaluatedAtMs: number;
}

interface GenericPackSpec {
  id: UnifiedContextCardId;
  domain: UnifiedCardDomain;
  name: string;
  description: string;
  tier: ContextCardTier;
  accentStyle: UnifiedAccentStyle;
  sprite: readonly string[];
  notifyUrgency: ContextCardNotifyUrgency;
  notifyCooldownMs: number;
  intakeKeywords: readonly string[];
  evaluate: (ctx: {
    worldState: WorldState;
    events: Record<string, Record<string, unknown>>;
    nowMs: number;
  }) => {
    score?: number;
    accentStyle?: UnifiedAccentStyle;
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
      bodyLines: readonly string[];
      tapLabel: string;
      holdLabel: string;
      progressRatio?: number;
    };
    behavior: {
      tapCommand: string;
      holdCommand: string;
      notifyUrgency: ContextCardNotifyUrgency;
      notifyCooldownMs: number;
      notifyTitle: string;
      notifyDescription: string;
      quickReplies?: string[];
    };
  } | null;
  sampleEvent: () => Record<string, unknown>;
}

const ALL_PACK_SPECS: readonly GenericPackSpec[] = [
  ...(COMMS_CARD_PACK as unknown as readonly GenericPackSpec[]),
  ...(HOME_HEALTH_CARD_PACK as unknown as readonly GenericPackSpec[]),
  ...(MOBILITY_WORLD_CARD_PACK as unknown as readonly GenericPackSpec[]),
];

const PACK_SPEC_MAP = new Map<UnifiedContextCardId, GenericPackSpec>(
  ALL_PACK_SPECS.map((s) => [s.id, s]),
);

const CORE_ID_SET = new Set<string>(ALL_CONTEXT_CARD_IDS);

function normalizeAccent(raw: string): UnifiedAccentStyle {
  if (raw === 'urgent') return 'urgent';
  if (raw === 'ambient' || raw === 'calm') return 'ambient';
  return 'active';
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

const CORE_KEYWORDS: Record<ContextCardId, readonly string[]> = {
  incoming_text: ['text', 'imessage', 'sms', 'whatsapp', 'message'],
  missed_call: ['missed call', 'facetime', 'unanswered call'],
  rain_shift: ['rain', 'storm', 'downpour', 'umbrella'],
  flight_gate: ['flight', 'gate', 'boarding', 'terminal'],
  smart_timer: ['timer', 'countdown', 'alarm', 'pasta'],
  package_delivery: ['delivery', 'doordash', 'uber eats', 'amazon', 'parcel'],
  meeting_imminent: ['meeting', 'calendar', 'standup', 'zoom'],
  transit_departure: ['train', 'bus', 'tram', 'ferry', 'platform'],
  t3_agent_needs_you: ['t3', 'agent', 'approval', 'question'],
  music_now_playing: ['music', 'song', 'spotify', 'youtube music', 'now playing'],
  walk_route: ['walk', 'route', 'directions', 'eta'],
  workout_pace: ['workout', 'run', 'heart rate', 'pace', 'cycle'],
  battery_low: ['battery', 'low power', 'charge glasses', 'ring battery'],
  parking_pin: ['parked', 'parking', 'car spot'],
  morning_brief: ['morning brief', 'daily agenda', 'good morning'],
  home_arrival: ['arrived home', 'home scene', 'welcome home'],
  focus_shield: ['focus', 'do not disturb', 'deep work'],
  hydration_posture: ['water', 'hydrate', 'stretch', 'posture'],
  social_venue: ['cafe', 'restaurant', 'bar', 'dinner'],
  voice_cursor: ['dictate', 'voice cursor', 'mic handoff'],
};

/** Full metadata registry of all 50 ContextOS cards (20 Core + 30 Domain Packs). */
export const ALL_50_CARD_META: readonly UnifiedCardMetadata[] = [
  ...CONTEXT_CARD_CATALOG.map((def): UnifiedCardMetadata => ({
    id: def.id,
    domain: 'core',
    name: def.title,
    description: def.description,
    tier: def.tier,
    accentStyle: def.tier === 'P0_URGENT' ? 'urgent' : def.tier === 'P3_AMBIENT_STATUS' ? 'ambient' : 'active',
    sprite: def.sprite,
    notifyUrgency: def.defaultBehavior.notifyUrgency,
    notifyCooldownMs: def.defaultBehavior.notifyCooldownMs,
    intakeKeywords: CORE_KEYWORDS[def.id],
  })),
  ...ALL_PACK_SPECS.map((spec): UnifiedCardMetadata => ({
    id: spec.id,
    domain: spec.domain,
    name: spec.name,
    description: spec.description,
    tier: spec.tier,
    accentStyle: spec.accentStyle,
    sprite: spec.sprite,
    notifyUrgency: spec.notifyUrgency,
    notifyCooldownMs: spec.notifyCooldownMs,
    intakeKeywords: spec.intakeKeywords,
  })),
];

export const ALL_50_CARD_IDS: readonly UnifiedContextCardId[] = ALL_50_CARD_META.map((m) => m.id);

export const ALL_50_CARD_SPRITES: Record<UnifiedContextCardId, readonly string[]> = Object.fromEntries(
  ALL_50_CARD_META.map((m) => [m.id, m.sprite]),
) as Record<UnifiedContextCardId, readonly string[]>;

const META_MAP = new Map<UnifiedContextCardId, UnifiedCardMetadata>(
  ALL_50_CARD_META.map((m) => [m.id, m]),
);

export function isValidUnifiedCardId(id: string): id is UnifiedContextCardId {
  return META_MAP.has(id as UnifiedContextCardId);
}

export function getUnifiedCardMeta(id: UnifiedContextCardId): UnifiedCardMetadata {
  const m = META_MAP.get(id);
  if (!m) throw new Error(`Unknown unified context card id: ${id}`);
  return m;
}

/** Default situation etiquette suppression for domain pack cards. */
function isPackSuppressedInSituation(spec: GenericPackSpec, situation: SituationState): boolean {
  if (spec.tier === 'P0_URGENT' && spec.notifyUrgency === 'critical') return false;
  if (situation === 'SLEEPING' && spec.id !== 'sleep_wind_down') return true;
  if (
    situation === 'DRIVING' &&
    spec.tier !== 'P0_URGENT' &&
    spec.id !== 'traffic_delay' &&
    spec.id !== 'rideshare_arriving' &&
    spec.id !== 'ev_charge_complete' &&
    spec.id !== 'podcast_chapter'
  ) {
    return true;
  }
  return false;
}

/**
 * Hydrates structured core runtime signals from generic `/api/context/intake` event payloads
 * so ANY of the 20 core cards can also be triggered seamlessly via the universal intake bus.
 */
function hydrateCoreSignalsFromEvents(
  base: ContextCardRuntimeSignals | undefined,
  events: Record<string, Record<string, unknown>>,
  nowMs: number,
): ContextCardRuntimeSignals {
  const out: ContextCardRuntimeSignals = { ...(base ?? {}) };

  const missed = events.missed_call;
  if (!out.missedCall && missed) {
    out.missedCall = {
      id: String(missed.id ?? `missed_${nowMs}`),
      caller: String(missed.caller ?? missed.sender ?? missed.title ?? 'Caller'),
      handle: typeof missed.handle === 'string' ? missed.handle : undefined,
      missedAtMs: typeof missed.receivedAtMs === 'number' ? missed.receivedAtMs : nowMs,
      callCount: typeof missed.callCount === 'number' ? missed.callCount : 1,
      isFavorite: Boolean(missed.isFavorite),
    };
  }

  const deliv = events.package_delivery;
  if (!out.delivery && deliv) {
    const rawStatus = String(deliv.status ?? '').toLowerCase();
    const status =
      rawStatus.includes('door') || rawStatus === 'at_door'
        ? 'at_door'
        : rawStatus.includes('arriv')
          ? 'arriving_now'
          : rawStatus.includes('deliver')
            ? 'delivered'
            : 'approaching';
    out.delivery = {
      id: String(deliv.id ?? `deliv_${nowMs}`),
      carrierOrVendor: String(deliv.carrier ?? deliv.carrierOrVendor ?? deliv.app ?? 'Delivery'),
      itemLabel: typeof deliv.itemLabel === 'string' ? deliv.itemLabel : typeof deliv.title === 'string' ? deliv.title : 'Delivery',
      status,
      etaMin: typeof deliv.etaMin === 'number' ? deliv.etaMin : null,
      dropLocation: typeof deliv.dropLocation === 'string' ? deliv.dropLocation : undefined,
      updatedAtMs: typeof deliv.receivedAtMs === 'number' ? deliv.receivedAtMs : nowMs,
    };
  }

  const flight = events.flight_gate;
  if (!out.flight && flight) {
    out.flight = {
      flightNumber: String(flight.flight ?? flight.flightNumber ?? 'FLIGHT'),
      destination: String(flight.destination ?? flight.detail ?? 'Destination'),
      terminal: typeof flight.terminal === 'string' ? flight.terminal : undefined,
      gate: String(flight.gate ?? '14'),
      boardingInMin: typeof flight.boardsInMin === 'number' ? flight.boardsInMin : typeof flight.boardingInMin === 'number' ? flight.boardingInMin : 20,
      status: flight.status === 'gate_changed' || flight.status === 'delayed' || flight.status === 'boarding' || flight.status === 'final_call' ? flight.status : 'on_time',
    };
  }

  const timer = events.smart_timer;
  if (!out.timer && timer) {
    const endsAt = typeof timer.endsAtMs === 'number' ? timer.endsAtMs : null;
    const rem = endsAt !== null
      ? Math.max(0, Math.round((endsAt - nowMs) / 1000))
      : typeof timer.remainingSec === 'number'
        ? Math.max(0, Math.round(timer.remainingSec))
        : 60;
    const total = typeof timer.totalSec === 'number' ? Math.max(rem, timer.totalSec) : Math.max(rem, 300);
    out.timer = {
      id: String(timer.id ?? `timer_${nowMs}`),
      label: String(timer.label ?? timer.title ?? 'Timer'),
      totalSec: total,
      remainingSec: rem,
    };
  }

  const transit = events.transit_departure;
  if (!out.transit && transit) {
    out.transit = {
      line: String(transit.line ?? transit.title ?? 'Transit'),
      destination: String(transit.destination ?? transit.detail ?? 'City'),
      departsInMin: typeof transit.departsInMin === 'number' ? transit.departsInMin : 5,
    };
  }

  const parking = events.parking_pin;
  if (!out.parkingPin && parking) {
    out.parkingPin = {
      spot: String(parking.spot ?? parking.label ?? parking.title ?? 'Level 2 B14'),
      note: typeof parking.detail === 'string' ? parking.detail : undefined,
      savedAtMs: typeof parking.parkedAtMs === 'number' ? parking.parkedAtMs : nowMs,
    };
  }

  const home = events.home_arrival;
  if (!out.homeArrival && home) {
    out.homeArrival = {
      arrivedAtMs: typeof home.arrivedAtMs === 'number' ? home.arrivedAtMs : nowMs,
      recommendedScene: typeof home.recommendedScene === 'string' ? home.recommendedScene : 'Evening Relax',
    };
  }

  const workout = events.workout_pace;
  if (!out.workout && workout) {
    out.workout = {
      activityType: workout.activityType === 'cycle' || workout.activityType === 'gym' ? workout.activityType : 'run',
      heartRateBpm: typeof workout.heartRateBpm === 'number' ? workout.heartRateBpm : 154,
      paceLabel: typeof workout.paceLabel === 'string' ? workout.paceLabel : '4:52/km',
      elapsedMin: typeof workout.elapsedMin === 'number' ? workout.elapsedMin : 18,
    };
  }

  const brief = events.morning_brief;
  if (!out.morningBriefPending && brief) {
    out.morningBriefPending = {
      meetingCount: typeof brief.meetingCount === 'number' ? brief.meetingCount : 3,
      firstEventTitle: typeof brief.firstEventTitle === 'string' ? brief.firstEventTitle : 'Standup',
      firstEventTimeLabel: typeof brief.firstEventTimeLabel === 'string' ? brief.firstEventTimeLabel : '9:30 AM',
    };
  }

  if (!out.socialVenueName && events.social_venue) {
    out.isSocialVenue = true;
    out.socialVenueName = String(events.social_venue.venue ?? events.social_venue.title ?? 'Cafe');
  }

  return out;
}

function adaptCoreCard(c: EvaluatedContextCard): UnifiedEvaluatedCard {
  return {
    id: c.id,
    domain: 'core',
    title: c.title,
    tier: c.tier,
    tierRank: c.tierRank,
    score: c.score,
    rawScore: c.rawScore,
    reason: c.reason,
    accentStyle: normalizeAccent(c.overlay.accentStyle),
    sprite: c.sprite,
    usesAlbumArt: c.usesAlbumArt,
    widget: c.widget,
    overlay: {
      eyebrow: c.overlay.eyebrow,
      headline: c.overlay.headline,
      detail: c.overlay.detail,
      bodyLines: [...c.overlay.bodyLines],
      tapLabel: c.overlay.tapLabel,
      holdLabel: c.overlay.holdLabel,
      progressRatio: c.overlay.progressRatio,
    },
    behavior: {
      tapCommand: c.behavior.tapCommand,
      holdCommand: c.behavior.holdCommand,
      quickActionCommand: c.behavior.quickActionCommand,
      notifyUrgency: c.behavior.notifyUrgency,
      notifyCooldownMs: c.behavior.notifyCooldownMs,
      notifyTitle: c.behavior.notifyTitle,
      notifyDescription: c.behavior.notifyDescription,
      meta: c.behavior.meta,
    },
  };
}

function defaultRawScoreForTier(tier: ContextCardTier): number {
  switch (tier) {
    case 'P0_URGENT':
      return 0.9;
    case 'P1_ACTIVE_ACTION':
      return 0.84;
    case 'P2_TIMELY_CONTEXT':
      return 0.72;
    case 'P3_AMBIENT_STATUS':
      return 0.56;
  }
}

export class UnifiedContextSelectorEngine {
  private readonly coreSelector = new ContextCardSelectorEngine({
    hysteresisDwellMs: 0,
    autoRecordNotification: false,
  });

  private readonly hysteresisMargin: number;
  private readonly hysteresisDwellMs: number;
  private readonly autoRecordNotification: boolean;

  private activeCardId: UnifiedContextCardId | null = null;
  private lastSwitchAtMs = 0;
  private readonly lastNotifiedAtMs = new Map<UnifiedContextCardId, number>();

  constructor(options: {
    hysteresisMargin?: number;
    hysteresisDwellMs?: number;
    autoRecordNotification?: boolean;
  } = {}) {
    this.hysteresisMargin = options.hysteresisMargin ?? 0.12;
    this.hysteresisDwellMs = options.hysteresisDwellMs ?? 15_000;
    this.autoRecordNotification = options.autoRecordNotification ?? true;
  }

  reset(): void {
    this.activeCardId = null;
    this.lastSwitchAtMs = 0;
    this.lastNotifiedAtMs.clear();
    this.coreSelector.reset();
  }

  recordNotificationSent(cardId: UnifiedContextCardId, nowMs: number): void {
    this.lastNotifiedAtMs.set(cardId, nowMs);
  }

  /**
   * Evaluates ALL 50 ContextOS cards (20 Core + 30 Domain Pack cards), enforces tier dominance,
   * etiquette/situation suppressions, personalization weights, anti-thrash dwell hysteresis,
   * and shared I(t) notification gating.
   */
  select(params: UnifiedSelectionParams): UnifiedSelectionResult {
    const ws = params.worldState;
    const nowMs = params.nowMs ?? ws.timestampMs;
    const events = params.events ?? {};
    const suppressedIds = params.suppressedIds;
    const userWeights = params.userWeights;

    // 1. Evaluate all 20 core cards
    const coreSignals = hydrateCoreSignalsFromEvents(params.signals, events, nowMs);
    const coreSuppressed = suppressedIds
      ? new Set<ContextCardId>(
          [...suppressedIds].filter((id): id is ContextCardId => CORE_ID_SET.has(id)),
        )
      : undefined;
    const coreWeights: Partial<Record<ContextCardId, number>> = {};
    if (userWeights) {
      for (const [k, v] of Object.entries(userWeights)) {
        if (CORE_ID_SET.has(k) && typeof v === 'number') {
          coreWeights[k as ContextCardId] = v;
        }
      }
    }

    const coreResult = this.coreSelector.select({
      worldState: ws,
      signals: coreSignals,
      nowMs,
      suppressedIds: coreSuppressed,
      userWeights: coreWeights,
    });

    const evaluated: UnifiedEvaluatedCard[] = coreResult.rankedDeck.map(adaptCoreCard);

    // 2. Evaluate all 30 domain pack cards (Comms, Home/Health/Prod, Mobility/Travel/World)
    for (const spec of ALL_PACK_SPECS) {
      if (suppressedIds?.has(spec.id)) continue;
      if (isPackSuppressedInSituation(spec, ws.dominantSituation)) continue;

      const res = spec.evaluate({ worldState: ws, events, nowMs });
      if (!res) continue;

      const tierRank = CONTEXT_CARD_TIER_RANK[spec.tier];
      const rawScore = clamp(
        typeof res.score === 'number' ? res.score : defaultRawScoreForTier(spec.tier),
        0.05,
        0.99,
      );
      const weight = clamp(userWeights?.[spec.id] ?? 1.0, 0.2, 2.0);
      const withinTier = clamp(rawScore * weight, 0.01, 0.99);
      const score = Number((tierRank + withinTier).toFixed(4));

      evaluated.push({
        id: spec.id,
        domain: spec.domain,
        title: spec.name,
        tier: spec.tier,
        tierRank,
        score,
        rawScore: Number(rawScore.toFixed(4)),
        reason: `${spec.name} active`,
        accentStyle: res.accentStyle ?? spec.accentStyle,
        sprite: spec.sprite,
        usesAlbumArt: false,
        widget: {
          eyebrow: truncateContextCardUtf8(res.widget.eyebrow, 32),
          summary: truncateContextCardUtf8(res.widget.summary, 32),
          headline: truncateContextCardUtf8(res.widget.headline, 128),
          detail: truncateContextCardUtf8(res.widget.detail, 256),
          secondary: truncateContextCardUtf8(res.widget.secondary, 128),
          footer: truncateContextCardUtf8(res.widget.footer, 64),
        },
        overlay: {
          eyebrow: truncateContextCardUtf8(res.overlay.eyebrow, 40),
          headline: truncateContextCardUtf8(res.overlay.headline, 64),
          detail: truncateContextCardUtf8(res.overlay.detail, 96),
          bodyLines: res.overlay.bodyLines.map((l) => sanitizeContextCardText(l)).filter(Boolean).slice(0, 2),
          tapLabel: truncateContextCardUtf8(res.overlay.tapLabel, 18),
          holdLabel: truncateContextCardUtf8(res.overlay.holdLabel, 18),
          ...(typeof res.overlay.progressRatio === 'number'
            ? { progressRatio: clamp(res.overlay.progressRatio, 0, 1) }
            : {}),
        },
        behavior: {
          tapCommand: res.behavior.tapCommand,
          holdCommand: res.behavior.holdCommand,
          notifyUrgency: res.behavior.notifyUrgency,
          notifyCooldownMs: res.behavior.notifyCooldownMs,
          notifyTitle: truncateContextCardUtf8(res.behavior.notifyTitle, 100),
          notifyDescription: truncateContextCardUtf8(res.behavior.notifyDescription, 1000),
          ...(res.behavior.quickReplies ? { quickReplies: res.behavior.quickReplies } : {}),
        },
      });
    }

    // 3. Sort strictly by score descending, then catalog order
    evaluated.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return ALL_50_CARD_IDS.indexOf(a.id) - ALL_50_CARD_IDS.indexOf(b.id);
    });

    // 4. Anti-thrash dwell hysteresis across all 50 cards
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

    // 5. Shared I(t) notification gating + cooldown enforcement
    const urgency = winner.behavior.notifyUrgency;
    const interruptibility = evaluateCardNotificationGate(ws, urgency);
    let notifyCandidate: UnifiedNotifyCandidate | null = null;

    if (urgency !== 'none' && interruptibility.allowNotify) {
      const last = this.lastNotifiedAtMs.get(winner.id);
      const cd = winner.behavior.notifyCooldownMs;
      if (last === undefined || nowMs - last >= cd) {
        notifyCandidate = {
          cardId: winner.id,
          dedupeId: `ctx50_${winner.id}_${Math.floor(nowMs / Math.max(1_000, cd || 1_000))}`,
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
      evaluatedAtMs: nowMs,
    };
  }

  /** Builds a crisp realistic sample card for ANY of the 50 cards (used for gallery, preview, & evals). */
  buildSampleCard(
    cardId: UnifiedContextCardId,
    nowMs = Date.UTC(2026, 11, 16, 15, 0, 0),
  ): UnifiedEvaluatedCard {
    if (CORE_ID_SET.has(cardId)) {
      return adaptCoreCard(this.coreSelector.buildSampleCard(cardId as ContextCardId, nowMs));
    }
    const spec = PACK_SPEC_MAP.get(cardId);
    if (!spec) {
      throw new Error(`Unknown unified context card id: ${cardId}`);
    }
    const ws = createSampleWorldState(nowMs, {
      dominantSituation: cardId === 'pomodoro_break' ? 'DEEP_WORK' : 'RELAXING_HOME',
      isTravelMode: cardId === 'currency_travel' || cardId === 'boarding_pass_gate_change' || cardId === 'hotel_checkin',
    });
    const ev = { ...spec.sampleEvent(), forceShow: true, receivedAtMs: nowMs };
    const res = spec.evaluate({ worldState: ws, events: { [cardId]: ev }, nowMs });
    if (!res) {
      throw new Error(`Pack sampleEvent for "${cardId}" did not evaluate to a card`);
    }
    const tierRank = CONTEXT_CARD_TIER_RANK[spec.tier];
    const rawScore = clamp(
      typeof res.score === 'number' ? res.score : defaultRawScoreForTier(spec.tier),
      0.05,
      0.99,
    );
    return {
      id: spec.id,
      domain: spec.domain,
      title: spec.name,
      tier: spec.tier,
      tierRank,
      score: Number((tierRank + rawScore).toFixed(4)),
      rawScore: Number(rawScore.toFixed(4)),
      reason: `Sample ${spec.name}`,
      accentStyle: res.accentStyle ?? spec.accentStyle,
      sprite: spec.sprite,
      usesAlbumArt: false,
      widget: {
        eyebrow: truncateContextCardUtf8(res.widget.eyebrow, 32),
        summary: truncateContextCardUtf8(res.widget.summary, 32),
        headline: truncateContextCardUtf8(res.widget.headline, 128),
        detail: truncateContextCardUtf8(res.widget.detail, 256),
        secondary: truncateContextCardUtf8(res.widget.secondary, 128),
        footer: truncateContextCardUtf8(res.widget.footer, 64),
      },
      overlay: {
        eyebrow: truncateContextCardUtf8(res.overlay.eyebrow, 40),
        headline: truncateContextCardUtf8(res.overlay.headline, 64),
        detail: truncateContextCardUtf8(res.overlay.detail, 96),
        bodyLines: res.overlay.bodyLines.map((l) => sanitizeContextCardText(l)).filter(Boolean).slice(0, 2),
        tapLabel: truncateContextCardUtf8(res.overlay.tapLabel, 18),
        holdLabel: truncateContextCardUtf8(res.overlay.holdLabel, 18),
        ...(typeof res.overlay.progressRatio === 'number'
          ? { progressRatio: clamp(res.overlay.progressRatio, 0, 1) }
          : {}),
      },
      behavior: {
        tapCommand: res.behavior.tapCommand,
        holdCommand: res.behavior.holdCommand,
        notifyUrgency: res.behavior.notifyUrgency,
        notifyCooldownMs: res.behavior.notifyCooldownMs,
        notifyTitle: truncateContextCardUtf8(res.behavior.notifyTitle, 100),
        notifyDescription: truncateContextCardUtf8(res.behavior.notifyDescription, 1000),
        ...(res.behavior.quickReplies ? { quickReplies: res.behavior.quickReplies } : {}),
      },
    };
  }

  /** Returns a sample event payload suitable for `POST /api/context/preview` for any pack card. */
  getSampleEventPayload(cardId: UnifiedContextCardId): Record<string, unknown> | null {
    const spec = PACK_SPEC_MAP.get(cardId);
    if (spec) {
      return { ...spec.sampleEvent(), forceShow: true };
    }
    return null;
  }
}
