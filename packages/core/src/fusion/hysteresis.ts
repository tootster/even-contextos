export interface HysteresisConfig {
  enterThreshold: number;
  exitThreshold: number;
  enterDwellMs: number;
  exitDwellMs: number;
  gapBridgeMs: number;
}

export interface GateSnapshot {
  active: boolean;
  enteredAtMs: number | null;
  lastHighAtMs: number | null;
  pendingSinceMs: number | null;
  confidence: number;
  justEntered: boolean;
  justExited: boolean;
}

export class HysteresisGate {
  private active = false;
  private enteredAtMs: number | null = null;
  private pendingEnterSinceMs: number | null = null;
  private pendingExitSinceMs: number | null = null;
  private lastHighAtMs: number | null = null;
  private lastScore = 0;

  constructor(public readonly cfg: HysteresisConfig) {}

  update(score: number, nowMs: number): GateSnapshot {
    this.lastScore = score;
    let justEntered = false;
    let justExited = false;

    if (!this.active) {
      if (score >= this.cfg.enterThreshold) {
        this.lastHighAtMs = nowMs;
        this.pendingEnterSinceMs ??= nowMs;
        if (nowMs - this.pendingEnterSinceMs >= this.cfg.enterDwellMs) {
          this.active = true;
          this.enteredAtMs = this.pendingEnterSinceMs;
          this.pendingEnterSinceMs = null;
          this.pendingExitSinceMs = null;
          justEntered = true;
        }
      } else if (
        this.lastHighAtMs !== null &&
        nowMs - this.lastHighAtMs <= this.cfg.gapBridgeMs &&
        score >= this.cfg.exitThreshold
      ) {
        // Bridge brief dips during enter dwell
      } else {
        this.pendingEnterSinceMs = null;
      }
    } else {
      if (score <= this.cfg.exitThreshold) {
        this.pendingExitSinceMs ??= nowMs;
        if (nowMs - this.pendingExitSinceMs >= this.cfg.exitDwellMs) {
          this.active = false;
          this.enteredAtMs = null;
          this.pendingExitSinceMs = null;
          this.pendingEnterSinceMs = null;
          justExited = true;
        }
      } else {
        this.pendingExitSinceMs = null;
        if (score >= this.cfg.enterThreshold) this.lastHighAtMs = nowMs;
      }
    }

    return {
      active: this.active,
      enteredAtMs: this.enteredAtMs,
      lastHighAtMs: this.lastHighAtMs,
      pendingSinceMs: this.active ? this.pendingExitSinceMs : this.pendingEnterSinceMs,
      confidence: this.lastScore,
      justEntered,
      justExited,
    };
  }

  forceState(active: boolean, nowMs: number): void {
    this.active = active;
    this.enteredAtMs = active ? nowMs : null;
    this.pendingEnterSinceMs = null;
    this.pendingExitSinceMs = null;
    this.lastHighAtMs = active ? nowMs : null;
  }

  isActive(): boolean {
    return this.active;
  }

  dwellMs(nowMs: number): number {
    return this.active && this.enteredAtMs !== null ? Math.max(0, nowMs - this.enteredAtMs) : 0;
  }

  serialize() {
    return {
      active: this.active,
      enteredAtMs: this.enteredAtMs,
      pendingEnterSinceMs: this.pendingEnterSinceMs,
      pendingExitSinceMs: this.pendingExitSinceMs,
      lastHighAtMs: this.lastHighAtMs,
      lastScore: this.lastScore,
    };
  }

  hydrate(data: ReturnType<HysteresisGate['serialize']>): void {
    this.active = data.active;
    this.enteredAtMs = data.enteredAtMs;
    this.pendingEnterSinceMs = data.pendingEnterSinceMs;
    this.pendingExitSinceMs = data.pendingExitSinceMs;
    this.lastHighAtMs = data.lastHighAtMs;
    this.lastScore = data.lastScore;
  }
}

export function createStandardGates() {
  return {
    outdoorWalk: new HysteresisGate({
      enterThreshold: 0.65,
      exitThreshold: 0.35,
      enterDwellMs: 45_000,
      exitDwellMs: 25_000,
      gapBridgeMs: 20_000,
    }),
    placeDeparted: new HysteresisGate({
      enterThreshold: 0.70,
      exitThreshold: 0.30,
      enterDwellMs: 60_000,
      exitDwellMs: 15_000,
      gapBridgeMs: 30_000,
    }),
    earbudsWorn: new HysteresisGate({
      enterThreshold: 0.80,
      exitThreshold: 0.20,
      enterDwellMs: 1_500,
      exitDwellMs: 6_000,
      gapBridgeMs: 6_000,
    }),
    activeSpeech: new HysteresisGate({
      enterThreshold: 0.65,
      exitThreshold: 0.25,
      enterDwellMs: 2_000,
      exitDwellMs: 20_000,
      gapBridgeMs: 12_000,
    }),
    crossingStreet: new HysteresisGate({
      enterThreshold: 0.70,
      exitThreshold: 0.25,
      enterDwellMs: 800,
      exitDwellMs: 3_500,
      gapBridgeMs: 2_000,
    }),
    headStableReading: new HysteresisGate({
      enterThreshold: 0.70,
      exitThreshold: 0.30,
      enterDwellMs: 400,
      exitDwellMs: 300,
      gapBridgeMs: 500,
    }),
    drivingLock: new HysteresisGate({
      enterThreshold: 0.75,
      exitThreshold: 0.25,
      enterDwellMs: 15_000,
      exitDwellMs: 30_000,
      gapBridgeMs: 90_000,
    }),
    mediaStreamStable: new HysteresisGate({
      enterThreshold: 0.70,
      exitThreshold: 0.30,
      enterDwellMs: 4_000,
      exitDwellMs: 3_000,
      gapBridgeMs: 8_000,
    }),
    atDeskActive: new HysteresisGate({
      enterThreshold: 0.70,
      exitThreshold: 0.30,
      enterDwellMs: 5_000,
      exitDwellMs: 15_000,
      gapBridgeMs: 60_000,
    }),
    desktopCallActive: new HysteresisGate({
      enterThreshold: 0.75,
      exitThreshold: 0.25,
      enterDwellMs: 2_000,
      exitDwellMs: 15_000,
      gapBridgeMs: 10_000,
    }),
  };
}
