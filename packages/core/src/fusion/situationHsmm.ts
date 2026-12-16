import type { PlaceCategory, SituationState } from '../types.js';
import { ALL_SITUATIONS } from '../types.js';

export interface SituationEvidence {
  nowMs: number;
  placeCategory: PlaceCategory | 'UNKNOWN';
  isWearingGlasses: boolean;
  isInCase: boolean;
  isCharging: boolean;
  outdoorWalkActive: boolean;
  walkDwellMs: number;
  cadenceStepsPerSec: number;
  speedMps: number;
  drivingLockActive: boolean;
  isTransitCorridor: boolean;
  activeSpeech: boolean;
  isOnPhoneCall: boolean;
  inActiveMeeting: boolean;
  inActiveFocusBlock: boolean;
  atDeskActive: boolean;
  desktopCallActive: boolean;
  focusModeName: string | null;
  mediaPlayingMusic: boolean;
  heartRateRatio: number | null; // HR / HRmax
  sleepStageAsleep: boolean;
  minutesSinceWake: number | null;
  isSocialVenuePoi: boolean;
  isTravelMode: boolean;
  topNextPlaceProb: number;
  topNextPlaceCategory: PlaceCategory | null;
  bearingAlignment: number;
  routinePrior: Record<SituationState, number>;
}

const FAST_ENTER_STATES = new Set<SituationState>(['IN_CONVERSATION', 'DRIVING']);

export class SituationHSMM {
  private belief: Record<SituationState, number>;
  public dominant: SituationState = 'TRANSITIONING';
  public enteredAtMs: number;

  constructor(nowMs = Date.now()) {
    this.belief = {} as Record<SituationState, number>;
    for (const s of ALL_SITUATIONS) this.belief[s] = 1 / ALL_SITUATIONS.length;
    this.belief.TRANSITIONING = 0.4;
    this.normalize();
    this.enteredAtMs = nowMs;
  }

  getBelief(): Record<SituationState, number> {
    return { ...this.belief };
  }

  dwellMs(nowMs: number): number {
    return Math.max(0, nowMs - this.enteredAtMs);
  }

  update(ev: SituationEvidence): {
    dominant: SituationState;
    belief: Record<SituationState, number>;
    confidence: number;
    switchedFrom: SituationState | null;
  } {
    const d = new Date(ev.nowMs);
    const hour = d.getHours();
    const isNight = hour >= 23 || hour < 6;
    const isEvening = hour >= 18 || hour < 2;
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;

    // 1. Log-linear emission scores E(s | o_t)
    const logE = {} as Record<SituationState, number>;
    for (const s of ALL_SITUATIONS) logE[s] = -1.2;

    // SLEEPING
    if ((!ev.isWearingGlasses || ev.isInCase || ev.sleepStageAsleep) && (isNight || ev.focusModeName === 'Sleep')) {
      logE.SLEEPING = 3.2 + (ev.sleepStageAsleep ? 2.0 : 0) + (ev.placeCategory === 'HOME' ? 1.0 : 0);
    } else if (ev.isWearingGlasses && ev.cadenceStepsPerSec > 0.5) {
      logE.SLEEPING = -5.0;
    }

    // MORNING_ROUTINE
    if (
      ev.placeCategory === 'HOME' &&
      ev.isWearingGlasses &&
      !ev.outdoorWalkActive &&
      !ev.atDeskActive &&
      ((ev.minutesSinceWake !== null && ev.minutesSinceWake <= 60) || (hour >= 6 && hour < 10))
    ) {
      logE.MORNING_ROUTINE = 2.0;
    }

    // COMMUTING_WALK vs ERRAND_WALK
    if (ev.outdoorWalkActive) {
      const commuteGoal =
        (ev.topNextPlaceProb >= 0.5 &&
          ev.bearingAlignment > 0.45 &&
          (ev.topNextPlaceCategory === 'WORK' ||
            ev.topNextPlaceCategory === 'HOME' ||
            ev.topNextPlaceCategory === 'TRANSIT_HUB')) ||
        (!isWeekend && ((hour >= 7 && hour <= 10) || (hour >= 16 && hour <= 20)));

      if (commuteGoal) {
        logE.COMMUTING_WALK = 3.2 + ev.topNextPlaceProb * 1.4;
        logE.ERRAND_WALK = 0.8;
      } else {
        logE.ERRAND_WALK = 2.9;
        logE.COMMUTING_WALK = 1.1;
      }
    }

    // COMMUTING_TRANSIT
    if (!ev.drivingLockActive && ((ev.speedMps >= 5.0 && ev.speedMps <= 40.0) || ev.isTransitCorridor)) {
      logE.COMMUTING_TRANSIT = 3.4;
    }

    // DRIVING (Safety-first)
    if (ev.drivingLockActive) {
      logE.DRIVING = 5.5;
    } else {
      logE.DRIVING = -5.0;
    }

    // DEEP_WORK
    if (
      !ev.outdoorWalkActive &&
      !ev.drivingLockActive &&
      (ev.atDeskActive ||
        ev.placeCategory === 'WORK' ||
        ev.inActiveFocusBlock ||
        ev.focusModeName === 'Work')
    ) {
      logE.DEEP_WORK = 2.3 + (ev.atDeskActive ? 1.4 : 0) + (ev.focusModeName === 'Work' ? 1.0 : 0);
    }

    // IN_MEETING (with EC-26 Ghost Meeting sensor override!)
    if (ev.inActiveMeeting) {
      const ghostMeeting = ev.outdoorWalkActive && ev.walkDwellMs > 240_000 && ev.mediaPlayingMusic && !ev.isOnPhoneCall;
      if (ghostMeeting) {
        // EC-26: Soft-override by ~0.15x (log(0.15) ≈ -1.9)
        logE.IN_MEETING = -0.6;
      } else {
        logE.IN_MEETING = 3.6;
      }
    }

    // IN_CONVERSATION (fast-enter etiquette protection, plus EC-51 desktop call!)
    if (ev.activeSpeech || ev.isOnPhoneCall || ev.desktopCallActive) {
      logE.IN_CONVERSATION = 4.6;
    }

    // WORKOUT (EC-19 treadmill + gym + running + HR)
    const isRunning = ev.cadenceStepsPerSec > 2.2;
    const elevatedHr = ev.heartRateRatio !== null && ev.heartRateRatio > 0.65;
    if (ev.placeCategory === 'GYM' || isRunning || elevatedHr) {
      logE.WORKOUT = 2.8 + (isRunning ? 1.5 : 0) + (elevatedHr ? 1.2 : 0) + (ev.placeCategory === 'GYM' ? 1.0 : 0);
      if (ev.placeCategory === 'GYM') {
        logE.COMMUTING_WALK = -3.0;
      }
    }

    // RELAXING_HOME
    if (
      ev.placeCategory === 'HOME' &&
      ev.isWearingGlasses &&
      !ev.outdoorWalkActive &&
      !ev.atDeskActive &&
      !ev.inActiveMeeting &&
      (isEvening || isWeekend || (hour >= 10 && hour < 23 && ev.focusModeName !== 'Work'))
    ) {
      logE.RELAXING_HOME = 2.4 + (isEvening || isWeekend ? 0.8 : 0);
    }

    // SOCIAL_OUTING
    if (ev.isSocialVenuePoi || (ev.placeCategory === 'CAFE' && isEvening)) {
      logE.SOCIAL_OUTING = 2.6 + (ev.activeSpeech ? 0.8 : 0);
    }

    // TRAVELING_NEW_CITY
    if (ev.isTravelMode && !ev.drivingLockActive && !ev.activeSpeech && !ev.inActiveMeeting) {
      logE.TRAVELING_NEW_CITY = 1.9;
    }

    // TRANSITIONING baseline
    logE.TRANSITIONING = 0.1;

    // 2. Filtered Semi-Markov Forward Step + Routine Prior Blend (alpha_routine = 0.20)
    const alphaRoutine = 0.20;
    const dwellSec = this.dwellMs(ev.nowMs) / 1000;
    // Semi-Markov self-stickiness increases smoothly up to 0.72
    const selfSticky = Math.min(0.72, 0.45 + 0.27 * (1 - Math.exp(-dwellSec / 120)));
    const leak = (1 - selfSticky) / (ALL_SITUATIONS.length - 1);

    const logPost = {} as Record<SituationState, number>;
    let maxLog = -Infinity;
    for (const s of ALL_SITUATIONS) {
      let transMix = 0;
      for (const sp of ALL_SITUATIONS) {
        const tProb = sp === s ? selfSticky : leak;
        transMix += tProb * this.belief[sp];
      }
      const priorMix = alphaRoutine * (ev.routinePrior[s] ?? 1 / ALL_SITUATIONS.length) + (1 - alphaRoutine) * transMix;
      const val = logE[s] + Math.log(Math.max(1e-6, priorMix));
      logPost[s] = val;
      if (val > maxLog) maxLog = val;
    }

    // Softmax
    let sumExp = 0;
    for (const s of ALL_SITUATIONS) {
      const e = Math.exp(logPost[s] - maxLog);
      this.belief[s] = e;
      sumExp += e;
    }
    for (const s of ALL_SITUATIONS) this.belief[s] /= sumExp;

    // Entropy check -> high entropy means TRANSITIONING
    let entropyBits = 0;
    for (const s of ALL_SITUATIONS) {
      const p = this.belief[s];
      if (p > 1e-9) entropyBits -= p * Math.log2(p);
    }

    let bestState: SituationState = this.dominant;
    let bestProb = -1;
    for (const s of ALL_SITUATIONS) {
      if (this.belief[s] > bestProb) {
        bestProb = this.belief[s];
        bestState = s;
      }
    }
    if (entropyBits > 2.4 && !FAST_ENTER_STATES.has(bestState)) {
      bestState = 'TRANSITIONING';
    }

    // 3. Asymmetric switching margin
    let switchedFrom: SituationState | null = null;
    if (bestState !== this.dominant) {
      const margin = FAST_ENTER_STATES.has(bestState) ? 0.08 : 0.16;
      const curProb = this.belief[this.dominant];
      if (this.belief[bestState] - curProb >= margin || (FAST_ENTER_STATES.has(bestState) && this.belief[bestState] >= 0.45)) {
        switchedFrom = this.dominant;
        this.dominant = bestState;
        this.enteredAtMs = ev.nowMs;
      }
    }

    return {
      dominant: this.dominant,
      belief: { ...this.belief },
      confidence: this.belief[this.dominant],
      switchedFrom,
    };
  }

  private normalize(): void {
    const total = Object.values(this.belief).reduce((a, b) => a + b, 0) || 1;
    for (const s of ALL_SITUATIONS) this.belief[s] /= total;
  }
}
