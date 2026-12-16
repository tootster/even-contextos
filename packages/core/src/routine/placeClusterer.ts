import type { PlaceCategory, PlaceCluster } from '../types.js';

export interface StayObservation {
  lat: number;
  lon: number;
  horizontalAccuracyM: number;
  startMs: number;
  endMs: number;
  radioHashes: string[];
  hadWorkout: boolean;
  exitedToTransit: boolean;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function geodesicBearingRad(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return Math.atan2(y, x);
}

export class OnlinePlaceClusterer {
  constructor(public clusters: PlaceCluster[] = []) {}

  ingestStay(obs: StayObservation): PlaceCluster {
    const dwellSec = Math.max(0, (obs.endMs - obs.startMs) / 1000);
    let best: { cluster: PlaceCluster; score: number } | null = null;

    for (const c of this.clusters) {
      if (c.status === 'ARCHIVED') continue;
      const dist = haversineMeters(obs.lat, obs.lon, c.lat, c.lon);
      const radioJ = this.radioJaccard(obs.radioHashes, c.radioSignatures);
      const bothHaveRadio = obs.radioHashes.length > 0 && Object.keys(c.radioSignatures).length > 0;

      // Strong Wi-Fi/BT signature overrides indoor GPS drift up to 180m
      const radioMatch = bothHaveRadio && radioJ >= 0.45 && dist <= 180;
      // Distinct Wi-Fi BSSIDs split close urban venues (e.g., Home vs downstairs Cafe) even on Visit #1!
      const radioConflict = bothHaveRadio && radioJ === 0;
      const spatialMatch = dist <= c.radiusM && !radioConflict;

      if (radioMatch || spatialMatch) {
        const score = (radioMatch ? 2.0 * radioJ : 0) + Math.max(0, 1 - dist / 180);
        if (!best || score > best.score) best = { cluster: c, score };
      }
    }

    if (best) {
      this.updateCluster(best.cluster, obs, dwellSec);
      return best.cluster;
    }

    const created: PlaceCluster = {
      id: `pl_${obs.startMs.toString(36)}_${this.clusters.length}`,
      label: 'Frequent Spot',
      category: 'FREQUENT_SPOT',
      userPinned: false,
      status: dwellSec >= 7_200 ? 'CONFIRMED' : 'CANDIDATE',
      lat: obs.lat,
      lon: obs.lon,
      precisionWeightSum: 1 / Math.max(10, obs.horizontalAccuracyM) ** 2,
      radiusM: 45,
      radioSignatures: Object.fromEntries(obs.radioHashes.map((h) => [h, 1])),
      visitCount: 1,
      decayedVisitWeight: 1,
      totalDwellSec: dwellSec,
      overnightDwellSec: this.overlapOvernightSec(obs.startMs, obs.endMs),
      workdayDwellSec: this.overlapWorkdaySec(obs.startMs, obs.endMs),
      workoutVisits: obs.hadWorkout ? 1 : 0,
      postTransitExits: obs.exitedToTransit ? 1 : 0,
      lastVisitedMs: obs.endMs,
      exitBearings: {},
    };
    this.clusters.push(created);
    this.reclassifySemantics();
    return created;
  }

  matchCurrentLocation(
    lat: number,
    lon: number,
    horizontalAccuracyM: number,
    radioHashes: string[],
  ): PlaceCluster | null {
    let best: { cluster: PlaceCluster; score: number } | null = null;
    for (const c of this.clusters) {
      if (c.status === 'ARCHIVED') continue;
      const dist = haversineMeters(lat, lon, c.lat, c.lon);
      const radioJ = this.radioJaccard(radioHashes, c.radioSignatures);
      const bothHaveRadio = radioHashes.length > 0 && Object.keys(c.radioSignatures).length > 0;
      const radioMatch = bothHaveRadio && radioJ >= 0.45 && dist <= 180;
      const radioConflict = bothHaveRadio && radioJ === 0 && c.visitCount >= 2;
      const effectiveRadius = c.radiusM + Math.min(35, horizontalAccuracyM * 0.5);
      const spatialMatch = dist <= effectiveRadius && !radioConflict;

      if (radioMatch || spatialMatch) {
        const score = (radioMatch ? 2.0 * radioJ : 0) + Math.max(0, 1 - dist / 200);
        if (!best || score > best.score) best = { cluster: c, score };
      }
    }
    return best?.cluster ?? null;
  }

  getHomeCluster(): PlaceCluster | null {
    return this.clusters.find((c) => c.category === 'HOME' && c.status !== 'ARCHIVED') ?? null;
  }

  upsertPinnedPlace(params: {
    id: string;
    label: string;
    category: PlaceCategory;
    lat: number;
    lon: number;
    radiusM?: number;
    radioHashes?: string[];
    nowMs?: number;
  }): PlaceCluster {
    const existing = this.clusters.find((c) => c.id === params.id);
    if (existing) {
      existing.label = params.label;
      existing.category = params.category;
      existing.userPinned = true;
      existing.status = 'CONFIRMED';
      existing.lat = params.lat;
      existing.lon = params.lon;
      if (params.radiusM) existing.radiusM = params.radiusM;
      for (const h of params.radioHashes ?? []) {
        existing.radioSignatures[h] = Math.max(2, existing.radioSignatures[h] ?? 0);
      }
      return existing;
    }
    const created: PlaceCluster = {
      id: params.id,
      label: params.label,
      category: params.category,
      userPinned: true,
      status: 'CONFIRMED',
      lat: params.lat,
      lon: params.lon,
      precisionWeightSum: 0.01,
      radiusM: params.radiusM ?? 55,
      radioSignatures: Object.fromEntries((params.radioHashes ?? []).map((h) => [h, 3])),
      visitCount: 5,
      decayedVisitWeight: 5,
      totalDwellSec: 36_000,
      overnightDwellSec: params.category === 'HOME' ? 100_000 : 0,
      workdayDwellSec: params.category === 'WORK' ? 100_000 : 0,
      workoutVisits: params.category === 'GYM' ? 5 : 0,
      postTransitExits: params.category === 'TRANSIT_HUB' ? 5 : 0,
      lastVisitedMs: params.nowMs ?? Date.now(),
      exitBearings: {},
    };
    this.clusters.push(created);
    return created;
  }

  renamePlace(placeId: string, label: string, category?: PlaceCategory): boolean {
    const c = this.clusters.find((x) => x.id === placeId);
    if (!c) return false;
    c.label = label;
    if (category) c.category = category;
    c.userPinned = true;
    c.status = 'CONFIRMED';
    return true;
  }

  private updateCluster(c: PlaceCluster, obs: StayObservation, dwellSec: number): void {
    const w = 1 / Math.max(10, obs.horizontalAccuracyM) ** 2;
    const newW = c.precisionWeightSum + w;
    const dist = haversineMeters(obs.lat, obs.lon, c.lat, c.lon);
    c.lat = (c.lat * c.precisionWeightSum + obs.lat * w) / newW;
    c.lon = (c.lon * c.precisionWeightSum + obs.lon * w) / newW;
    c.precisionWeightSum = newW;
    c.radiusM = Math.max(35, Math.min(110, 0.85 * c.radiusM + 0.15 * Math.max(35, dist * 1.6)));
    for (const h of obs.radioHashes) c.radioSignatures[h] = (c.radioSignatures[h] ?? 0) + 1;
    c.visitCount += 1;
    c.decayedVisitWeight += 1;
    c.totalDwellSec += dwellSec;
    c.overnightDwellSec += this.overlapOvernightSec(obs.startMs, obs.endMs);
    c.workdayDwellSec += this.overlapWorkdaySec(obs.startMs, obs.endMs);
    if (obs.hadWorkout) c.workoutVisits += 1;
    if (obs.exitedToTransit) c.postTransitExits += 1;
    c.lastVisitedMs = obs.endMs;
    if (c.visitCount >= 3 || c.totalDwellSec >= 7_200) c.status = 'CONFIRMED';
    this.reclassifySemantics();
  }

  private radioJaccard(obsHashes: string[], sigs: Record<string, number>): number {
    const keys = Object.keys(sigs).filter((k) => sigs[k] >= 0.5);
    if (obsHashes.length === 0 || keys.length === 0) return 0;
    const setB = new Set(keys);
    const inter = obsHashes.filter((h) => setB.has(h)).length;
    const union = new Set([...obsHashes, ...keys]).size;
    return union === 0 ? 0 : inter / union;
  }

  private overlapOvernightSec(startMs: number, endMs: number): number {
    let sec = 0;
    for (let t = startMs; t < endMs; t += 300_000) {
      const h = new Date(t).getHours();
      if (h >= 0 && h < 6) sec += Math.min(300, (endMs - t) / 1000);
    }
    return sec;
  }

  private overlapWorkdaySec(startMs: number, endMs: number): number {
    let sec = 0;
    for (let t = startMs; t < endMs; t += 300_000) {
      const d = new Date(t);
      const day = d.getDay();
      const h = d.getHours();
      if (day >= 1 && day <= 5 && h >= 9 && h < 17) sec += Math.min(300, (endMs - t) / 1000);
    }
    return sec;
  }

  private reclassifySemantics(): void {
    const confirmed = this.clusters.filter((c) => c.status === 'CONFIRMED' && !c.userPinned);
    const home = [...confirmed].sort((a, b) => b.overnightDwellSec - a.overnightDwellSec)[0];
    if (home && home.overnightDwellSec >= 28_800) {
      home.category = 'HOME';
      home.label = 'Home';
    }
    const work = confirmed
      .filter((c) => c.id !== home?.id && c.workdayDwellSec >= 36_000)
      .sort((a, b) => b.workdayDwellSec - a.workdayDwellSec)[0];
    if (work) {
      work.category = 'WORK';
      work.label = 'Work';
    }
    for (const c of confirmed) {
      if (c.id === home?.id || c.id === work?.id) continue;
      if (c.workoutVisits / Math.max(1, c.visitCount) >= 0.5) {
        c.category = 'GYM';
        c.label = 'Gym';
      } else if (
        c.postTransitExits / Math.max(1, c.visitCount) >= 0.5 &&
        c.totalDwellSec / c.visitCount < 900
      ) {
        c.category = 'TRANSIT_HUB';
        c.label = 'Transit Station';
      }
    }
  }
}
