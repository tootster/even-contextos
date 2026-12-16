import type { CardFamily, PriorityTier, WorldState } from '../types.js';

export const FAMILY_BASE_COOLDOWNS_MS: Record<CardFamily, number> = {
  music: 90_000,
  walk_nav: 900_000,
  meeting_prep: 1_200_000,
  weather_shift: 2_700_000,
  place_arrival: 1_800_000,
  commute_eta: 1_200_000,
  focus_nudge: 3_600_000,
  voice_ambient: 600_000,
};

export const TIER_INTERRUPTIBILITY_GATES: Record<PriorityTier, number> = {
  P0_SAFETY_URGENT: 0.0,
  P1_TIMELY_ACTION: 0.40,
  P2_AMBIENT_GLANCE: 0.62,
  P3_PASSIVE_DASHBOARD: 2.0, // Never proactively pops HUD
};

export class DualTokenBucket {
  private shortTokens: number;
  private longTokens: number;
  private lastRefillMs: number;
  private shortCap: number;
  private longCap: number;

  constructor(
    shortCap = 2.5,
    private readonly shortRefillPerMs = 0.5 / 60_000,
    longCap = 10.0,
    private readonly longRefillPerMs = 10.0 / 3_600_000,
    nowMs = Date.now(),
  ) {
    this.shortCap = shortCap;
    this.longCap = longCap;
    this.shortTokens = shortCap;
    this.longTokens = longCap;
    this.lastRefillMs = nowMs;
  }

  /** EC-40: Cold Start Day 1-3 starts at 70% serenity capacity to earn trust. */
  setColdStartMode(isColdStart: boolean): void {
    this.longCap = isColdStart ? 7.0 : 10.0;
    this.longTokens = Math.min(this.longTokens, this.longCap);
  }

  private refill(nowMs: number): void {
    const dt = Math.max(0, nowMs - this.lastRefillMs);
    this.shortTokens = Math.min(this.shortCap, this.shortTokens + dt * this.shortRefillPerMs);
    this.longTokens = Math.min(this.longCap, this.longTokens + dt * this.longRefillPerMs);
    this.lastRefillMs = nowMs;
  }

  canAfford(tier: PriorityTier, nowMs: number): boolean {
    if (tier === 'P0_SAFETY_URGENT' || tier === 'P3_PASSIVE_DASHBOARD') return true;
    this.refill(nowMs);
    const cost = tier === 'P1_TIMELY_ACTION' ? 1.0 : 1.5;
    return this.shortTokens >= cost && this.longTokens >= cost;
  }

  consume(tier: PriorityTier, nowMs: number): void {
    if (tier === 'P0_SAFETY_URGENT' || tier === 'P3_PASSIVE_DASHBOARD') return;
    this.refill(nowMs);
    const cost = tier === 'P1_TIMELY_ACTION' ? 1.0 : 1.5;
    this.shortTokens = Math.max(0, this.shortTokens - cost);
    this.longTokens = Math.max(0, this.longTokens - cost);
  }

  snapshot(nowMs: number) {
    this.refill(nowMs);
    return {
      shortTokens: Number(this.shortTokens.toFixed(2)),
      shortCap: this.shortCap,
      longTokens: Number(this.longTokens.toFixed(2)),
      longCap: this.longCap,
      shortRatio: this.shortTokens / this.shortCap,
    };
  }
}

export interface FamilyCooldownState {
  lastPresentedMs: number;
  consecutiveDismisses: number;
  mutedUntilMs: number;
  localNegSuppressionAtMs: number;
}

export class FamilyCooldownTracker {
  private map = new Map<CardFamily, FamilyCooldownState>();

  private getOrCreate(family: CardFamily): FamilyCooldownState {
    let s = this.map.get(family);
    if (!s) {
      s = {
        lastPresentedMs: 0,
        consecutiveDismisses: 0,
        mutedUntilMs: 0,
        localNegSuppressionAtMs: 0,
      };
      this.map.set(family, s);
    }
    return s;
  }

  checkBlocked(family: CardFamily, nowMs: number, isInPlaceSkipBurst = false): string | null {
    const s = this.getOrCreate(family);
    if (nowMs < s.mutedUntilMs) return 'FAMILY_SESSION_MUTED';
    if (isInPlaceSkipBurst && family === 'music') return null;

    const base = FAMILY_BASE_COOLDOWNS_MS[family];
    let mult = 1;
    if (s.consecutiveDismisses === 1) mult = 2;
    else if (s.consecutiveDismisses >= 2) mult = 4;

    const effectiveCooldown =
      s.consecutiveDismisses >= 2 ? Math.max(1_800_000, base * mult) : base * mult;

    if (s.lastPresentedMs > 0 && nowMs - s.lastPresentedMs < effectiveCooldown) {
      return 'FAMILY_COOLDOWN';
    }
    return null;
  }

  recordPresented(family: CardFamily, nowMs: number): void {
    const s = this.getOrCreate(family);
    s.lastPresentedMs = nowMs;
  }

  recordActionOrPositive(family: CardFamily): void {
    const s = this.getOrCreate(family);
    s.consecutiveDismisses = 0;
    s.mutedUntilMs = 0;
    s.localNegSuppressionAtMs = 0;
  }

  recordDismiss(family: CardFamily, nowMs: number): { autoMuted4h: boolean } {
    const s = this.getOrCreate(family);
    s.consecutiveDismisses += 1;
    if (s.consecutiveDismisses >= 3) {
      s.mutedUntilMs = nowMs + 4 * 3_600_000;
      return { autoMuted4h: true };
    }
    return { autoMuted4h: false };
  }

  recordExplicitThumbsDown(family: CardFamily, nowMs: number): void {
    const s = this.getOrCreate(family);
    s.localNegSuppressionAtMs = nowMs;
  }

  clearExplicitThumbsDown(family: CardFamily): void {
    const s = this.getOrCreate(family);
    s.localNegSuppressionAtMs = 0;
  }

  muteFamily(family: CardFamily, durationMs: number, nowMs: number): void {
    const s = this.getOrCreate(family);
    s.mutedUntilMs = nowMs + durationMs;
  }

  /** Exponentially decaying 4-hour local suppression term after explicit 👎. */
  localSuppressionPenalty(family: CardFamily, nowMs: number): number {
    const s = this.getOrCreate(family);
    if (s.localNegSuppressionAtMs <= 0) return 0;
    const dt = Math.max(0, nowMs - s.localNegSuppressionAtMs);
    if (dt > 12 * 3_600_000) return 0;
    return -1.2 * Math.exp(-dt / (4 * 3_600_000));
  }

  minutesSinceLast(family: CardFamily, nowMs: number): number {
    const s = this.getOrCreate(family);
    if (s.lastPresentedMs <= 0) return 120;
    return Math.max(0, (nowMs - s.lastPresentedMs) / 60_000);
  }
}

export function computeInterruptibility(
  ws: WorldState,
  recentPresented: Array<{ ts: number; dismissed: boolean }>,
  nowMs: number,
): { score: number; hardVetoReason: string | null } {
  // Stage 1: Hard Physical, Hardware, Safety & Active-Session Vetoes
  if (!ws.hardware.glassesConnected) return { score: 0, hardVetoReason: 'GLASSES_DISCONNECTED' };
  if (ws.hardware.isInCase || !ws.hardware.isWearingGlasses) {
    return { score: 0, hardVetoReason: 'GLASSES_NOT_WORN' };
  }
  if (ws.hardware.nativeG2AppActive) return { score: 0, hardVetoReason: 'NATIVE_G2_APP_ACTIVE' };
  if (ws.continuity.micHandoffState !== 'IDLE') {
    return { score: 0, hardVetoReason: 'MIC_HANDOFF_ACTIVE' };
  }
  if (ws.etiquetteAndSafety.isCrossingStreet) return { score: 0, hardVetoReason: 'CROSSING_STREET' };
  if (ws.hardware.glassesBatteryPct < 5) return { score: 0, hardVetoReason: 'CRITICAL_BATTERY' };

  // Stage 2: Log-Linear Availability z(t)
  let z = 1.1;
  if (ws.etiquetteAndSafety.isSpeakingOrInConversation) z -= 3.6;
  if (ws.etiquetteAndSafety.isOnPhoneCall) z -= 3.0;
  if (ws.continuity.desktopCallActive) z -= 3.6; // EC-51
  if (ws.etiquetteAndSafety.isDrivingSafetyLock) z -= 4.2;
  if (ws.calendar.inActiveMeeting) z -= ws.calendar.activeMeetingIsExternal ? 3.4 : 2.6;
  if (ws.etiquetteAndSafety.isFocusModeActive) {
    const fn = ws.etiquetteAndSafety.focusModeName;
    z -= fn === 'Sleep' || fn === 'Driving' ? 4.0 : 2.4;
  }
  if (ws.etiquetteAndSafety.isCinemaMode) z -= 3.8; // EC-38
  if (ws.hardware.headState === 'RAPID_TURN') z -= 2.8;
  if (ws.etiquetteAndSafety.isPhoneScreenActive) z -= 1.8;
  if (ws.dominantSituation === 'DEEP_WORK') z -= 1.4;
  if (ws.continuity.atDeskActive && (ws.continuity.desktopAppCategory === 'ide' || ws.continuity.desktopAppCategory === 'terminal')) {
    z -= 0.7;
  }
  if (ws.dominantSituation === 'WORKOUT') z -= 1.1;
  if (ws.dominantSituation === 'COMMUTING_WALK') {
    z -= ws.motion.cadenceStepsPerSec > 2.1 ? 0.55 : 0.15;
  }
  if (ws.dominantSituation === 'TRANSITIONING' || ws.dominantSituation === 'RELAXING_HOME') z += 0.6;
  if (ws.hardware.glassesBatteryPct < 15) z -= 2.5;

  const baseAvail = 1 / (1 + Math.exp(-z));
  const breakpointBoost = 1.0 + 0.35 * Math.max(0, Math.min(1, ws.breakpointScore));

  // Stage 3: Rolling Visual Fatigue Decay
  let recentLoad = 0;
  for (const item of recentPresented) {
    const dtSec = Math.max(0, (nowMs - item.ts) / 1000);
    if (dtSec <= 1_800) {
      recentLoad += (item.dismissed ? 1.5 : 1.0) * Math.exp(-dtSec / 300);
    }
  }
  const fatigue = Math.exp(-0.35 * recentLoad);

  return {
    score: Math.max(0, Math.min(1, baseAvail * breakpointBoost * fatigue)),
    hardVetoReason: null,
  };
}

/** EC-38: Adaptive monochrome green textColor (0..4) for ambient / night / sunlight legibility. */
export function selectAdaptiveTextColor(ws: WorldState, isUrgent = false): 2 | 3 | 4 {
  if (isUrgent) return 4;
  const hour = new Date(ws.timestampMs).getHours();
  const isNight = hour >= 22 || hour < 6;
  if (ws.etiquetteAndSafety.isCinemaMode || (isNight && ws.dominantSituation === 'RELAXING_HOME')) {
    return 2;
  }
  if (ws.motion.outdoorWalkActive || ws.dominantSituation === 'COMMUTING_WALK') {
    return 4;
  }
  return 3;
}
