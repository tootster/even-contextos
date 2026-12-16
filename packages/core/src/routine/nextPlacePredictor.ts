import type { DayType, PlaceCluster, PredictedNextPlace, SituationState } from '../types.js';
import { ALL_SITUATIONS } from '../types.js';
import { geodesicBearingRad, haversineMeters } from './placeClusterer.js';

export interface TransitionBucket {
  counts: Record<string, number>;
  lastUpdatedMs: number;
}

export interface RoutineCell {
  counts: Record<string, number>;
  lastUpdatedMs: number;
}

export class NextPlacePredictor {
  private table = new Map<string, TransitionBucket>();
  private globalDestCounts: Record<string, number> = {};
  private routineTable = new Map<string, RoutineCell>();

  // Page-Hinkley drift detector state (EC-43)
  private phMean = 0.5;
  private phCumSum = 0;
  private phMinCumSum = 0;
  private driftAcceleratedUntilMs = 0;
  public halfLifeDays = 28;

  private decayFactor(deltaDays: number, nowMs: number): number {
    const hl = nowMs < this.driftAcceleratedUntilMs ? 3.5 : this.halfLifeDays;
    return Math.pow(0.5, Math.max(0, deltaDays) / hl);
  }

  private bucketOf(tsMs: number): number {
    const d = new Date(tsMs);
    return d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0);
  }

  private dayTypeOf(tsMs: number, isHoliday = false): DayType {
    const dow = new Date(tsMs).getDay();
    return isHoliday || dow === 0 || dow === 6 ? 'WEEKEND' : 'WEEKDAY';
  }

  /** Page-Hinkley routine-shift detector (EC-43: job change / move accelerates forgetting). */
  observePredictionSurprisal(predictedProbOfActual: number, nowMs: number): boolean {
    const surprisal = -Math.log2(Math.max(0.02, Math.min(1, predictedProbOfActual)));
    this.phMean = 0.92 * this.phMean + 0.08 * surprisal;
    const delta = 0.12;
    this.phCumSum += surprisal - this.phMean - delta;
    this.phMinCumSum = Math.min(this.phMinCumSum, this.phCumSum);
    if (this.phCumSum - this.phMinCumSum > 5.5) {
      // Shift detected: accelerate decay half-life from 28d -> 4.5d for 14 days
      this.driftAcceleratedUntilMs = nowMs + 14 * 86_400_000;
      this.phCumSum = 0;
      this.phMinCumSum = 0;
      return true;
    }
    return false;
  }

  isDriftAccelerated(nowMs: number): boolean {
    return nowMs < this.driftAcceleratedUntilMs;
  }

  recordTransition(
    fromId: string,
    toId: string,
    departMs: number,
    initialBearingRad: number | null,
    fromCluster?: PlaceCluster,
    isHoliday = false,
  ): void {
    if (fromId === toId) return;
    const b0 = this.bucketOf(departMs);
    const dayType = this.dayTypeOf(departMs, isHoliday);
    const sigma = 1.5;

    for (let offset = -3; offset <= 3; offset++) {
      const b = (b0 + offset + 48) % 48;
      const kernelW = Math.exp(-(offset * offset) / (2 * sigma * sigma));
      const key = `${fromId}|${dayType}|${b}`;
      const cell = this.table.get(key) ?? { counts: {}, lastUpdatedMs: departMs };
      const deltaDays = (departMs - cell.lastUpdatedMs) / 86_400_000;
      const g = this.decayFactor(deltaDays, departMs);
      for (const k of Object.keys(cell.counts)) cell.counts[k] *= g;
      cell.counts[toId] = (cell.counts[toId] ?? 0) + kernelW;
      cell.lastUpdatedMs = departMs;
      this.table.set(key, cell);
    }

    this.globalDestCounts[toId] = (this.globalDestCounts[toId] ?? 0) + 1;

    if (fromCluster && initialBearingRad !== null) {
      const eb = fromCluster.exitBearings[toId] ?? { sinSum: 0, cosSum: 0, weight: 0 };
      eb.sinSum = eb.sinSum * 0.92 + Math.sin(initialBearingRad);
      eb.cosSum = eb.cosSum * 0.92 + Math.cos(initialBearingRad);
      eb.weight = eb.weight * 0.92 + 1;
      fromCluster.exitBearings[toId] = eb;
    }
  }

  predict(params: {
    fromCluster: PlaceCluster;
    candidates: PlaceCluster[];
    nowMs: number;
    walkedDistanceM: number;
    headingRad: number | null;
    calendarDestPlaceId?: string | null;
    isHoliday?: boolean;
    freezeDecay?: boolean;
    walkSpeedMps?: number;
  }): PredictedNextPlace[] {
    const { fromCluster, candidates, nowMs, walkedDistanceM, headingRad } = params;
    const b = this.bucketOf(nowMs);
    const dayType = this.dayTypeOf(nowMs, params.isHoliday);
    const cell = this.table.get(`${fromCluster.id}|${dayType}|${b}`);
    const altCell = this.table.get(
      `${fromCluster.id}|${dayType === 'WEEKDAY' ? 'WEEKEND' : 'WEEKDAY'}|${b}`,
    );

    const decayCell = (c?: TransitionBucket): Record<string, number> => {
      if (!c) return {};
      const g = params.freezeDecay
        ? 1.0
        : this.decayFactor((nowMs - c.lastUpdatedMs) / 86_400_000, nowMs);
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(c.counts)) out[k] = v * g;
      return out;
    };

    const primary = decayCell(cell);
    const secondary = decayCell(altCell);
    const sumPrimary = Object.values(primary).reduce((a, x) => a + x, 0);
    const sumSecondary = Object.values(secondary).reduce((a, x) => a + x, 0);
    const sumGlobal = Object.values(this.globalDestCounts).reduce((a, x) => a + x, 0) || 1;

    const kappa =
      headingRad === null
        ? 0
        : 3.5 * Math.min(1, Math.max(0, walkedDistanceM - 30) / 120);

    const speed = Math.max(0.9, params.walkSpeedMps ?? 1.35);

    const scored = candidates
      .filter((c) => c.id !== fromCluster.id && c.status !== 'ARCHIVED')
      .map((dest) => {
        const pGlobal = (this.globalDestCounts[dest.id] ?? 0.2) / sumGlobal;
        const pAll = sumSecondary > 0 ? (secondary[dest.id] ?? 0) / sumSecondary : pGlobal;
        const pTrans = ((primary[dest.id] ?? 0) + 1.5 * pAll + 0.5 * pGlobal) / (sumPrimary + 2.0);

        const learnedExit = fromCluster.exitBearings[dest.id];
        const expectedBearing =
          learnedExit && learnedExit.weight >= 3
            ? Math.atan2(learnedExit.sinSum, learnedExit.cosSum)
            : geodesicBearingRad(fromCluster.lat, fromCluster.lon, dest.lat, dest.lon);

        const cosDiff = headingRad === null ? 1 : Math.cos(headingRad - expectedBearing);
        const headLikelihood = kappa > 0 ? Math.exp(kappa * cosDiff) : 1.0;
        const calBoost = params.calendarDestPlaceId === dest.id ? 6.0 : 1.0;
        const distM = haversineMeters(fromCluster.lat, fromCluster.lon, dest.lat, dest.lon);

        return {
          dest,
          raw: pTrans * headLikelihood * calBoost,
          bearingAlignment: cosDiff,
          distM,
        };
      });

    const total = scored.reduce((a, s) => a + s.raw, 0) || 1;
    return scored
      .map((s) => ({
        placeId: s.dest.id,
        label: s.dest.label,
        category: s.dest.category,
        probability: s.raw / total,
        distanceM: Math.round(s.distM),
        etaSeconds: Math.round(s.distM / speed),
        bearingAlignment: s.bearingAlignment,
      }))
      .sort((a, b) => b.probability - a.probability);
  }

  // ---------- Routine Activity Prior P(situation | place, hour, dayType) ----------

  recordSituationObservation(
    placeId: string | null,
    situation: SituationState,
    nowMs: number,
    weight = 1.0,
    isHoliday = false,
  ): void {
    const d = new Date(nowMs);
    const dayType = this.dayTypeOf(nowMs, isHoliday);
    const key = `${placeId ?? 'UNKNOWN'}|${dayType}|${d.getHours()}`;
    const cell = this.routineTable.get(key) ?? { counts: {}, lastUpdatedMs: nowMs };
    const deltaDays = (nowMs - cell.lastUpdatedMs) / 86_400_000;
    const g = Math.pow(0.5, Math.max(0, deltaDays) / 21);
    for (const k of Object.keys(cell.counts)) cell.counts[k] *= g;
    cell.counts[situation] = (cell.counts[situation] ?? 0) + weight;
    cell.lastUpdatedMs = nowMs;
    this.routineTable.set(key, cell);
  }

  routinePrior(
    placeId: string | null,
    nowMs: number,
    isHoliday = false,
    freezeDecay = false,
  ): Record<SituationState, number> {
    const d = new Date(nowMs);
    const dayType = this.dayTypeOf(nowMs, isHoliday);
    const key = `${placeId ?? 'UNKNOWN'}|${dayType}|${d.getHours()}`;
    const cell = this.routineTable.get(key);
    const alpha = 0.25;
    const g = cell && !freezeDecay
      ? Math.pow(0.5, Math.max(0, (nowMs - cell.lastUpdatedMs) / 86_400_000) / 21)
      : 1.0;

    const out = {} as Record<SituationState, number>;
    let sum = 0;
    for (const s of ALL_SITUATIONS) {
      const c = cell ? (cell.counts[s] ?? 0) * g : 0;
      const val = c + alpha;
      out[s] = val;
      sum += val;
    }
    for (const s of ALL_SITUATIONS) out[s] /= sum;
    return out;
  }

  computeRoutineAnomaly(
    placeId: string | null,
    situation: SituationState,
    nowMs: number,
    isHoliday = false,
  ): number {
    const prior = this.routinePrior(placeId, nowMs, isHoliday);
    const p = Math.max(1 / 64, prior[situation]);
    return Math.max(0, Math.min(1, -Math.log2(p) / 6.0));
  }

  serialize() {
    return {
      table: Array.from(this.table.entries()),
      globalDestCounts: this.globalDestCounts,
      routineTable: Array.from(this.routineTable.entries()),
      driftAcceleratedUntilMs: this.driftAcceleratedUntilMs,
    };
  }

  hydrate(data: ReturnType<NextPlacePredictor['serialize']>): void {
    this.table = new Map(data.table);
    this.globalDestCounts = { ...data.globalDestCounts };
    this.routineTable = new Map(data.routineTable);
    this.driftAcceleratedUntilMs = data.driftAcceleratedUntilMs;
  }
}
