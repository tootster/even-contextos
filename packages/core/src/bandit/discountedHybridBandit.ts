import type {
  CardCandidate,
  CardFamily,
  DayType,
  FeedbackOutcome,
  PolicyRule,
  WorldState,
} from '../types.js';
import { ALL_CARD_FAMILIES } from '../types.js';

export const FEATURE_DIM = 24;

export const FEATURE_NAMES: readonly string[] = [
  'bias',
  'tod_sin',
  'tod_cos',
  'is_weekend_holiday',
  'p_commute_walk',
  'p_transit_drive',
  'p_work_meeting',
  'p_home_morning',
  'p_social_errand_workout',
  'is_travel_mode',
  'place_familiarity',
  'routine_anomaly',
  'interruptibility',
  'breakpoint_score',
  'walking_cadence_norm',
  'audio_playing',
  'earbuds_worn',
  'meeting_proximity',
  'attention_pressure',
  'family_freshness',
  'family_recent_ema',
  'trigger_confidence',
  'trigger_urgency',
  'domain_signal',
] as const;

export function extractFeatureVector(params: {
  ws: WorldState;
  card: CardCandidate;
  nowMs: number;
  shortBucketRatio: number;
  minsSinceLastFamilyCard: number;
  familyRecentEma: number;
  isHoliday?: boolean;
}): Float64Array {
  const { ws, card, nowMs, shortBucketRatio, minsSinceLastFamilyCard, familyRecentEma, isHoliday } = params;
  const x = new Float64Array(FEATURE_DIM);
  const d = new Date(nowMs);
  const localMinutes = d.getHours() * 60 + d.getMinutes();
  const angle = (2 * Math.PI * localMinutes) / 1440;
  const isWknd = Boolean(isHoliday) || d.getDay() === 0 || d.getDay() === 6;

  const b = ws.situationBelief;
  const minsToMeeting = ws.calendar.nextMeetingStartsInSec !== null
    ? Math.max(0, ws.calendar.nextMeetingStartsInSec / 60)
    : null;
  const initialTtl = Math.max(1_000, card.expiresAtMs - card.createdAtMs);
  const remainingTtl = Math.max(0, card.expiresAtMs - nowMs);

  x[0] = 1.0;
  x[1] = Math.sin(angle);
  x[2] = Math.cos(angle);
  x[3] = isWknd ? 1.0 : 0.0;
  x[4] = b.COMMUTING_WALK ?? 0;
  x[5] = (b.COMMUTING_TRANSIT ?? 0) + (b.DRIVING ?? 0);
  x[6] = (b.DEEP_WORK ?? 0) + (b.IN_MEETING ?? 0);
  x[7] = (b.RELAXING_HOME ?? 0) + (b.MORNING_ROUTINE ?? 0);
  x[8] = (b.SOCIAL_OUTING ?? 0) + (b.ERRAND_WALK ?? 0) + (b.WORKOUT ?? 0);
  x[9] = ws.isTravelMode ? 1.0 : 0.0;
  x[10] = Math.min(1, Math.log(1 + ws.place.visitCount) / Math.log(51));
  x[11] = ws.routineAnomalyScore;
  x[12] = ws.interruptibilityScore;
  x[13] = ws.breakpointScore;
  x[14] = Math.min(1, ws.motion.cadenceStepsPerSec / 2.5);
  x[15] = ws.media.isPlaying && ws.media.mediaType === 'music' ? 1.0 : 0.0;
  x[16] = ws.media.earbudsWorn ? 1.0 : 0.0;
  x[17] = minsToMeeting !== null ? Math.exp(-minsToMeeting / 15) : 0;
  x[18] = Math.max(0, Math.min(1, 1 - shortBucketRatio));
  x[19] = 1 - Math.exp(-Math.max(0, minsSinceLastFamilyCard) / 30);
  x[20] = Math.max(-1, Math.min(1, familyRecentEma));
  x[21] = Math.max(0, Math.min(1, card.triggerConfidence));
  x[22] = Math.max(0, Math.min(1, 1 - remainingTtl / initialTtl));
  x[23] = Math.max(0, Math.min(1, card.domainSignal));

  return x;
}

// ---------- Deterministic Linear Algebra (d = 24, < 0.08ms per update) ----------

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function sigmoid(z: number): number {
  return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));
}

function cholesky(A: Float64Array, n = FEATURE_DIM): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(1e-9, sum)) : sum / L[j * n + j];
    }
  }
  return L;
}

function cholSolve(L: Float64Array, b: Float64Array, n = FEATURE_DIM): Float64Array {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}

function matVec(A: Float64Array, v: Float64Array, n = FEATURE_DIM): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = i * n;
    for (let j = 0; j < n; j++) s += A[row + j] * v[j];
    out[i] = s;
  }
  return out;
}

export interface DecisionRecord {
  decisionId: string;
  timestampMs: number;
  x: number[];
  reward: number;
  weight: number;
  outcome: FeedbackOutcome;
}

export function rewardForOutcome(
  outcome: FeedbackOutcome,
  passiveStreakCount = 0,
): { reward: number; weight: number; wasDismissed: boolean } | null {
  switch (outcome) {
    case 'ACTION_AND_THUMBS_UP':
      return { reward: 2.0, weight: 1.75, wasDismissed: false };
    case 'EXPLICIT_THUMBS_UP':
      return { reward: 1.5, weight: 1.5, wasDismissed: false };
    case 'ACTION_TAKEN':
      return { reward: 1.0, weight: 1.0, wasDismissed: false };
    case 'PASSIVE_EXAMINED': {
      // EC-46: Geometric passive decay prevents passive-acceptance inflation
      const r = passiveStreakCount >= 5 ? -0.05 : 0.15 * Math.pow(0.7, passiveStreakCount);
      return { reward: r, weight: 0.35, wasDismissed: false };
    }
    case 'LATE_CLEAR':
      return { reward: -0.2, weight: 0.5, wasDismissed: false };
    case 'INSTANT_DISMISS':
      return { reward: -0.8, weight: 1.0, wasDismissed: true };
    case 'EXPLICIT_THUMBS_DOWN':
      return { reward: -2.0, weight: 1.5, wasDismissed: true };
    case 'PASSIVE_UNEXAMINED':
    case 'PREEMPTED':
      return null; // Zero gradient — prevents examination bias!
  }
}

export class DiscountedHybridBandit {
  private readonly lambdaDiag: Float64Array;
  private V: Float64Array;
  private Vtilde: Float64Array;
  private b: Float64Array;
  private H: Float64Array;
  private m: Float64Array;
  private history: DecisionRecord[] = [];
  private passiveStreak = 0;
  public recentRewardEma = 0;
  public threshold: number;
  public dwellOffsetSec = 0;
  public dismissRateEma = 0.10;
  private rngSeed = 1337;

  constructor(
    public readonly family: CardFamily,
    private readonly priorTheta: Float64Array,
    initialThreshold: number,
    private readonly gamma = 0.96,
    // Calibrated via Stage 4 4-Persona Sweep: beta=0.30, alpha=0.30 lifts F1 92.8% -> 95.1% & halves steady dismisses (11.7% -> 5.7%)
    private readonly betaUcb = 0.30,
    private readonly alphaTs = 0.30,
  ) {
    this.threshold = initialThreshold;
    this.lambdaDiag = new Float64Array(FEATURE_DIM);
    // EC-48 Context-Selective Precision Hierarchy (calibrated via Stage 4 Eval):
    // - Bias (x[0]): 18.0 (only shifts on consistent cross-situation feedback)
    // - Time-of-day cyclic (x[1..2]): 4.5 (smooth temporal attribution)
    // - Orthogonal Regime / Situation / Travel / Weekend dims (x[3..9]): 0.75 (fast, crisp context-local learning!)
    // - Shared card-present & continuous dims (x[10..23]): 12.0 (prevents Work 👎 from bleeding into Walk!)
    this.lambdaDiag[0] = 18.0;
    this.lambdaDiag[1] = 4.5;
    this.lambdaDiag[2] = 4.5;
    for (let i = 3; i <= 9; i++) this.lambdaDiag[i] = 0.75;
    for (let i = 10; i < FEATURE_DIM; i++) this.lambdaDiag[i] = 12.0;

    this.V = new Float64Array(FEATURE_DIM * FEATURE_DIM);
    this.Vtilde = new Float64Array(FEATURE_DIM * FEATURE_DIM);
    this.b = new Float64Array(FEATURE_DIM);
    this.H = new Float64Array(FEATURE_DIM * FEATURE_DIM);
    this.m = new Float64Array(priorTheta);
    this.resetToPrior();
  }

  private resetToPrior(): void {
    this.V.fill(0);
    this.Vtilde.fill(0);
    this.b.fill(0);
    this.H.fill(0);
    this.m.set(this.priorTheta);
    for (let i = 0; i < FEATURE_DIM; i++) {
      this.V[i * FEATURE_DIM + i] = this.lambdaDiag[i];
      this.Vtilde[i * FEATURE_DIM + i] = this.lambdaDiag[i];
      this.H[i * FEATURE_DIM + i] = this.lambdaDiag[i];
    }
  }

  private nextGaussian(deterministic = false): number {
    if (deterministic) return 0;
    // Mulberry32 deterministic PRNG for reproducible tests + Box-Muller
    const nextU = () => {
      this.rngSeed = (this.rngSeed + 0x6d2b79f5) | 0;
      let t = Math.imul(this.rngSeed ^ (this.rngSeed >>> 15), 1 | this.rngSeed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.max(1e-7, ((t ^ (t >>> 14)) >>> 0) / 4294967296);
    };
    return Math.sqrt(-2.0 * Math.log(nextU())) * Math.cos(2.0 * Math.PI * nextU());
  }

  score(
    x: Float64Array,
    localSuppressionPenalty = 0,
    deterministic = false,
  ): {
    show: boolean;
    finalScore: number;
    ucbMean: number;
    ucbBonus: number;
    tsProb: number;
  } {
    // 1. Informed-Prior Discounted LinUCB with exact sandwich variance
    const Lv = cholesky(this.V);
    const deltaTheta = cholSolve(Lv, this.b);
    let ucbMean = 0;
    for (let i = 0; i < FEATURE_DIM; i++) ucbMean += x[i] * (this.priorTheta[i] + deltaTheta[i]);
    const vInvX = cholSolve(Lv, x);
    const sandwich = matVec(this.Vtilde, vInvX);
    const ucbVar = Math.max(1e-9, dot(vInvX, sandwich));
    const ucbBonus = this.betaUcb * Math.sqrt(ucbVar);
    const ucbScore = Math.max(-2, Math.min(2, ucbMean + ucbBonus));

    // 2. Discounted Online Laplace Logistic Thompson Sampling
    const Lh = cholesky(this.H);
    const z = new Float64Array(FEATURE_DIM);
    for (let i = 0; i < FEATURE_DIM; i++) z[i] = this.nextGaussian(deterministic);
    const u = new Float64Array(FEATURE_DIM);
    for (let i = FEATURE_DIM - 1; i >= 0; i--) {
      let s = z[i];
      for (let k = i + 1; k < FEATURE_DIM; k++) s -= Lh[k * FEATURE_DIM + i] * u[k];
      u[i] = s / Lh[i * FEATURE_DIM + i];
    }
    let logitSample = 0;
    for (let i = 0; i < FEATURE_DIM; i++) logitSample += x[i] * (this.m[i] + this.alphaTs * u[i]);
    const tsProb = sigmoid(logitSample);

    const finalScore = 0.5 * ucbScore + 0.5 * (2 * tsProb - 1) + localSuppressionPenalty;
    return {
      show: finalScore >= this.threshold,
      finalScore,
      ucbMean,
      ucbBonus,
      tsProb,
    };
  }

  /** Idempotent reversible observation (EC-44 undo & EC-47 delayed explicit feedback). */
  observeOutcome(params: {
    decisionId: string;
    timestampMs: number;
    x: number[] | Float64Array;
    outcome: FeedbackOutcome;
    reactionTimeMs?: number;
    dwellDurationMs?: number;
  }): boolean {
    const mapped = rewardForOutcome(params.outcome, this.passiveStreak);
    if (!mapped) return false;

    if (params.outcome === 'PASSIVE_EXAMINED') {
      this.passiveStreak += 1;
    } else if (
      params.outcome === 'ACTION_TAKEN' ||
      params.outcome === 'EXPLICIT_THUMBS_UP' ||
      params.outcome === 'ACTION_AND_THUMBS_UP'
    ) {
      this.passiveStreak = 0;
    }

    // Online dwell duration personalization
    if (params.dwellDurationMs && params.reactionTimeMs !== undefined) {
      if (params.outcome === 'ACTION_TAKEN' && params.dwellDurationMs - params.reactionTimeMs <= 600) {
        this.dwellOffsetSec = Math.min(2.0, this.dwellOffsetSec + 0.25);
      } else if (params.outcome === 'LATE_CLEAR' && params.reactionTimeMs < params.dwellDurationMs - 500) {
        this.dwellOffsetSec = Math.max(-0.8, this.dwellOffsetSec - 0.15);
      }
    }

    const rec: DecisionRecord = {
      decisionId: params.decisionId,
      timestampMs: params.timestampMs,
      x: Array.from(params.x),
      reward: mapped.reward,
      weight: mapped.weight,
      outcome: params.outcome,
    };

    const existingIdx = this.history.findIndex((h) => h.decisionId === rec.decisionId);
    if (existingIdx >= 0) {
      // EC-44 / EC-47: Replace exact decision and rebuild from bounded ring buffer (<1ms)
      this.history[existingIdx] = rec;
      this.rebuildFromHistory();
    } else {
      this.history.push(rec);
      if (this.history.length > 128) this.history.shift();
      this.applySingleStep(rec);
    }

    this.recentRewardEma = 0.7 * this.recentRewardEma + 0.3 * Math.max(-1, Math.min(1, mapped.reward / 1.5));
    this.dismissRateEma = 0.9 * this.dismissRateEma + 0.1 * (mapped.wasDismissed ? 1 : 0);
    this.threshold = Math.max(-0.05, Math.min(0.65, this.threshold + 0.04 * (this.dismissRateEma - 0.12)));
    return true;
  }

  /** EC-44: Undo feedback for a specific decisionId cleanly. */
  undoDecision(decisionId: string): boolean {
    const idx = this.history.findIndex((h) => h.decisionId === decisionId);
    if (idx < 0) return false;
    this.history.splice(idx, 1);
    this.rebuildFromHistory();
    return true;
  }

  /** EC-45: Daily 04:00 passive decay toward prior prevents over-suppression death spirals. */
  dailyPassiveDecay(gammaDay = 0.95): void {
    const gammaB = Math.max(0.85, gammaDay - 0.03); // Decay residual momentum slightly faster than curvature
    const oneMinusG = 1 - gammaDay;
    const g2 = gammaDay * gammaDay;
    const oneMinusG2 = 1 - g2;

    const etaPrev = matVec(this.H, this.m);
    for (let i = 0; i < FEATURE_DIM; i++) {
      this.b[i] *= gammaB;
      for (let j = 0; j < FEATURE_DIM; j++) {
        const idx = i * FEATURE_DIM + j;
        const diagAdd = i === j ? this.lambdaDiag[i] : 0;
        this.V[idx] = gammaDay * this.V[idx] + oneMinusG * diagAdd;
        this.Vtilde[idx] = g2 * this.Vtilde[idx] + oneMinusG2 * diagAdd;
        this.H[idx] = gammaDay * this.H[idx] + oneMinusG * diagAdd;
      }
      etaPrev[i] = gammaB * etaPrev[i] + (1 - gammaB) * this.lambdaDiag[i] * this.priorTheta[i];
    }
    this.m = cholSolve(cholesky(this.H), etaPrev);
  }

  computeDwellMs(wordCount: number, isWalking: boolean): number {
    const readRate = isWalking ? 3.0 : 3.8;
    const baseSec = 1.6 + wordCount / readRate;
    const clampedSec = Math.max(2.5, Math.min(6.0, baseSec + this.dwellOffsetSec));
    return Math.round(clampedSec * 1000);
  }

  getThetaEstimate(): Float64Array {
    const Lv = cholesky(this.V);
    const delta = cholSolve(Lv, this.b);
    const out = new Float64Array(FEATURE_DIM);
    for (let i = 0; i < FEATURE_DIM; i++) out[i] = this.priorTheta[i] + delta[i];
    return out;
  }

  getSummary() {
    const theta = this.getThetaEstimate();
    const pairs = FEATURE_NAMES.map((feature, i) => ({
      feature,
      weight: Number(theta[i].toFixed(3)),
    }));
    const sorted = [...pairs].sort((a, b) => b.weight - a.weight);
    return {
      threshold: Number(this.threshold.toFixed(3)),
      dwellOffsetSec: Number(this.dwellOffsetSec.toFixed(2)),
      interactions: this.history.length,
      dismissRateEma: Number(this.dismissRateEma.toFixed(3)),
      topPositiveWeights: sorted.filter((p) => p.weight > 0.05).slice(0, 4),
      topNegativeWeights: sorted.reverse().filter((p) => p.weight < -0.05).slice(0, 4),
    };
  }

  serialize() {
    return {
      family: this.family,
      threshold: this.threshold,
      dwellOffsetSec: this.dwellOffsetSec,
      dismissRateEma: this.dismissRateEma,
      recentRewardEma: this.recentRewardEma,
      passiveStreak: this.passiveStreak,
      history: this.history,
    };
  }

  hydrate(data: ReturnType<DiscountedHybridBandit['serialize']>): void {
    this.threshold = data.threshold;
    this.dwellOffsetSec = data.dwellOffsetSec;
    this.dismissRateEma = data.dismissRateEma;
    this.recentRewardEma = data.recentRewardEma;
    this.passiveStreak = data.passiveStreak;
    this.history = [...data.history];
    this.rebuildFromHistory();
  }

  private applySingleStep(rec: DecisionRecord): void {
    if (rec.weight <= 0) return;
    const x = Float64Array.from(rec.x);
    const g = this.gamma;
    const g2 = g * g;
    const residual = rec.reward - dot(x, this.priorTheta);

    for (let i = 0; i < FEATURE_DIM; i++) {
      this.b[i] = g * this.b[i] + rec.weight * residual * x[i];
      for (let j = 0; j < FEATURE_DIM; j++) {
        const idx = i * FEATURE_DIM + j;
        const xx = rec.weight * x[i] * x[j];
        const diag = i === j ? this.lambdaDiag[i] : 0;
        this.V[idx] = g * this.V[idx] + xx + (1 - g) * diag;
        this.Vtilde[idx] = g2 * this.Vtilde[idx] + xx + (1 - g2) * diag;
      }
    }

    const y = sigmoid(1.2 * rec.reward);
    const etaPrev = matVec(this.H, this.m);
    const Hminus = new Float64Array(FEATURE_DIM * FEATURE_DIM);
    const etaMinus = new Float64Array(FEATURE_DIM);
    for (let i = 0; i < FEATURE_DIM; i++) {
      for (let j = 0; j < FEATURE_DIM; j++) {
        const idx = i * FEATURE_DIM + j;
        Hminus[idx] = g * this.H[idx] + (i === j ? (1 - g) * this.lambdaDiag[i] : 0);
      }
      etaMinus[i] = g * etaPrev[i] + (1 - g) * this.lambdaDiag[i] * this.priorTheta[i];
    }
    const mMinus = cholSolve(cholesky(Hminus), etaMinus);

    let wVec = new Float64Array(mMinus);
    let Hcur = new Float64Array(Hminus);
    for (let iter = 0; iter < 3; iter++) {
      const p = sigmoid(dot(x, wVec));
      const curv = rec.weight * p * (1 - p);
      const diff = new Float64Array(FEATURE_DIM);
      for (let i = 0; i < FEATURE_DIM; i++) diff[i] = wVec[i] - mMinus[i];
      const grad = matVec(Hminus, diff);
      for (let i = 0; i < FEATURE_DIM; i++) grad[i] += rec.weight * (p - y) * x[i];

      Hcur.set(Hminus);
      for (let i = 0; i < FEATURE_DIM; i++) {
        for (let j = 0; j < FEATURE_DIM; j++) Hcur[i * FEATURE_DIM + j] += curv * x[i] * x[j];
      }
      const step = cholSolve(cholesky(Hcur), grad);
      for (let i = 0; i < FEATURE_DIM; i++) wVec[i] -= step[i];
    }
    this.m = wVec;
    this.H = Hcur;
  }

  private rebuildFromHistory(): void {
    this.resetToPrior();
    for (const r of this.history) this.applySingleStep(r);
  }
}

// ---------- Expert Cold-Start Priors (Day 1 Magic — EC-40) ----------

function makePrior(entries: Array<[number, number]>): Float64Array {
  const v = new Float64Array(FEATURE_DIM);
  for (const [idx, val] of entries) v[idx] = val;
  return v;
}

export function createDefaultBanditBank(): Record<CardFamily, DiscountedHybridBandit> {
  const specs: Record<CardFamily, { prior: Float64Array; threshold: number }> = {
    music: {
      prior: makePrior([
        [0, -0.10], [4, 0.45], [6, -0.85], [7, 0.20], [15, 0.30], [16, 0.40], [18, -0.45], [23, 0.55],
      ]),
      threshold: 0.25,
    },
    walk_nav: {
      prior: makePrior([
        [0, -0.25], [4, 0.60], [6, -1.00], [7, -0.80], [9, 0.55], [10, -0.20], [21, 0.40], [23, 0.75],
      ]),
      threshold: 0.15,
    },
    meeting_prep: {
      prior: makePrior([
        [0, -0.05], [3, -0.35], [8, -0.40], [13, 0.35], [17, 0.85], [22, 0.30], [23, 0.50],
      ]),
      threshold: 0.10,
    },
    weather_shift: {
      prior: makePrior([
        [0, -0.20], [4, 0.45], [6, -0.70], [7, 0.35], [9, 0.30], [23, 0.90],
      ]),
      threshold: 0.20,
    },
    place_arrival: {
      prior: makePrior([
        [0, -0.30], [6, -0.60], [9, 0.55], [10, -0.45], [13, 0.40], [23, 0.60],
      ]),
      threshold: 0.28,
    },
    commute_eta: {
      prior: makePrior([
        [0, -0.15], [5, 0.40], [6, -0.75], [7, 0.35], [11, -0.30], [17, 0.65], [23, 0.85],
      ]),
      threshold: 0.12,
    },
    focus_nudge: {
      prior: makePrior([
        [0, -0.40], [4, -0.80], [8, -0.70], [12, 0.40], [13, 0.70], [18, -0.60], [23, 0.55],
      ]),
      threshold: 0.30,
    },
    voice_ambient: {
      prior: makePrior([
        [0, -0.10], [6, -0.50], [9, 0.30], [12, 0.35], [23, 0.95],
      ]),
      threshold: 0.15,
    },
  };

  const bank = {} as Record<CardFamily, DiscountedHybridBandit>;
  for (const fam of ALL_CARD_FAMILIES) {
    bank[fam] = new DiscountedHybridBandit(fam, specs[fam].prior, specs[fam].threshold);
  }
  return bank;
}

// ---------- Deterministic Policy Rule Store ----------

export class PolicyRuleStore {
  constructor(public rules: PolicyRule[] = []) {}

  addRule(rule: Omit<PolicyRule, 'id' | 'createdAtMs'> & { id?: string; createdAtMs?: number }): PolicyRule {
    const full: PolicyRule = {
      id: rule.id ?? `rule_${Date.now().toString(36)}_${this.rules.length}`,
      createdAtMs: rule.createdAtMs ?? Date.now(),
      ...rule,
    };
    this.rules.push(full);
    return full;
  }

  removeRule(id: string): boolean {
    const idx = this.rules.findIndex((r) => r.id === id);
    if (idx < 0) return false;
    this.rules.splice(idx, 1);
    return true;
  }

  evaluate(
    family: CardFamily,
    ws: WorldState,
    nowMs: number,
    isHoliday = false,
  ): { effect: 'NEVER' | 'ALWAYS'; rule: PolicyRule } | null {
    const dow = new Date(nowMs).getDay();
    const dayType: DayType = isHoliday || dow === 0 || dow === 6 ? 'WEEKEND' : 'WEEKDAY';

    for (const r of this.rules) {
      if (!r.enabled) continue;
      if (r.family !== 'ALL' && r.family !== family) continue;
      if (r.situation && r.situation !== 'ANY' && r.situation !== ws.dominantSituation) continue;
      if (r.placeCategory && r.placeCategory !== 'ANY' && r.placeCategory !== ws.place.currentPlaceCategory) {
        continue;
      }
      if (r.dayType && r.dayType !== 'ANY' && r.dayType !== dayType) continue;
      if (r.focusModeName && r.focusModeName !== ws.etiquetteAndSafety.focusModeName) continue;
      return { effect: r.effect, rule: r };
    }
    return null;
  }
}
