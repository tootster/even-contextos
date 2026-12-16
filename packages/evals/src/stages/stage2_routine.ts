import {
  geodesicBearingRad,
  NextPlacePredictor,
  OnlinePlaceClusterer,
} from '@contextos/core';
import type { MetricResult, StageReport } from '../types.js';

/**
 * Stage 2 Eval: Place Clustering & Time/Bearing Next-Place Prediction Benchmark
 * Evaluates:
 *  - Dual-metric Wi-Fi/GPS clustering (Home vs downstairs Cafe 35m apart)
 *  - Weekday/Weekend Top-1 prediction accuracy & Brier calibration
 *  - Opposite-heading suppression (EC-14)
 *  - 14-day Tokyo Travel Freeze preservation (EC-41)
 *  - Page-Hinkley Job Change Adaptation speed (EC-43)
 */
export function runStage2RoutineEval(): StageReport {
  const tStart = performance.now();
  const baseMs = new Date('2026-12-01T08:00:00').getTime();

  // 1. Place Clusterer radio split test (Home vs downstairs Cafe 35m apart)
  const clusterer = new OnlinePlaceClusterer();
  for (let d = 0; d < 4; d++) {
    const day = baseMs + d * 86_400_000;
    // Overnight at Home
    clusterer.ingestStay({
      lat: 37.7749 + d * 0.00001,
      lon: -122.4194,
      horizontalAccuracyM: 12,
      startMs: day - 7 * 3_600_000,
      endMs: day,
      radioHashes: ['wifi_home_5g'],
      hadWorkout: false,
      exitedToTransit: false,
    });
    // Downstairs Cafe only 35m north, distinct Wi-Fi
    clusterer.ingestStay({
      lat: 37.77522,
      lon: -122.4194,
      horizontalAccuracyM: 15,
      startMs: day + 300_000,
      endMs: day + 2_100_000,
      radioHashes: ['wifi_downstairs_cafe'],
      hadWorkout: false,
      exitedToTransit: false,
    });
  }
  const home = clusterer.clusters.find((c) => c.radioSignatures['wifi_home_5g'])!;
  const downstairsCafe = clusterer.clusters.find((c) => c.radioSignatures['wifi_downstairs_cafe'])!;
  const radioSplitPassed = Boolean(home && downstairsCafe && home.id !== downstairsCafe.id && home.category === 'HOME');

  // Add Work, Gym, New Office
  const work = clusterer.upsertPinnedPlace({ id: 'pl_work', label: 'Old Office', category: 'WORK', lat: 37.7897, lon: -122.4014, nowMs: baseMs });
  const gym = clusterer.upsertPinnedPlace({ id: 'pl_gym', label: 'Gym', category: 'GYM', lat: 37.7680, lon: -122.4290, nowMs: baseMs });
  const newOffice = clusterer.upsertPinnedPlace({ id: 'pl_new_work', label: 'New Office', category: 'WORK', lat: 37.7700, lon: -122.3920, nowMs: baseMs });

  const pred = new NextPlacePredictor();
  const bHomeToWork = geodesicBearingRad(home.lat, home.lon, work.lat, work.lon);
  const bHomeToGym = geodesicBearingRad(home.lat, home.lon, gym.lat, gym.lon);
  const bHomeToCafe = geodesicBearingRad(home.lat, home.lon, downstairsCafe.lat, downstairsCafe.lon);
  const bHomeToNew = geodesicBearingRad(home.lat, home.lon, newOffice.lat, newOffice.lon);

  // Train 21 days of routine: Weekday 8:20 -> Old Office; Weekday 18:00 -> Gym; Weekend 10:00 -> Cafe
  for (let d = 0; d < 21; d++) {
    const day = baseMs + d * 86_400_000;
    const dow = new Date(day).getDay();
    if (dow === 0 || dow === 6) {
      const sat = new Date(day).setHours(10, 0, 0, 0);
      pred.recordTransition(home.id, downstairsCafe.id, sat, bHomeToCafe, home);
    } else {
      const morn = new Date(day).setHours(8, 20, 0, 0);
      const eve = new Date(day).setHours(18, 0, 0, 0);
      pred.recordTransition(home.id, work.id, morn, bHomeToWork, home);
      pred.recordTransition(home.id, gym.id, eve, bHomeToGym, home);
    }
  }

  // Test 10 test probes across weekday AM, weekday PM, weekend AM
  const evalDay = baseMs + 22 * 86_400_000;
  const probes = [
    { ts: new Date(evalDay).setHours(8, 15, 0, 0), heading: bHomeToWork, expected: work.id },
    { ts: new Date(evalDay).setHours(8, 35, 0, 0), heading: bHomeToWork + 0.1, expected: work.id },
    { ts: new Date(evalDay).setHours(17, 50, 0, 0), heading: bHomeToGym, expected: gym.id },
    { ts: new Date(evalDay).setHours(18, 15, 0, 0), heading: bHomeToGym - 0.08, expected: gym.id },
    // Next Saturday 10:00
    { ts: new Date(evalDay + 4 * 86_400_000).setHours(10, 10, 0, 0), heading: bHomeToCafe, expected: downstairsCafe.id },
  ];

  let top1Hits = 0;
  let brierSum = 0;
  for (const p of probes) {
    const res = pred.predict({
      fromCluster: home,
      candidates: clusterer.clusters,
      nowMs: p.ts,
      walkedDistanceM: 100,
      headingRad: p.heading,
    });
    if (res[0]?.placeId === p.expected) top1Hits++;
    const probActual = res.find((r) => r.placeId === p.expected)?.probability ?? 0;
    brierSum += (1 - probActual) ** 2;
  }
  const top1AccPct = (top1Hits / probes.length) * 100;
  const brierScore = brierSum / probes.length;

  // Test EC-14: Opposite-heading rejection (walk 150m exact opposite of Work at 8:20 AM)
  const oppRes = pred.predict({
    fromCluster: home,
    candidates: clusterer.clusters,
    nowMs: new Date(evalDay).setHours(8, 20, 0, 0),
    walkedDistanceM: 150,
    headingRad: bHomeToWork + Math.PI,
  });
  const workProbOpposite = oppRes.find((r) => r.placeId === work.id)?.probability ?? 0;

  // Test EC-41: 14-day Travel Freeze preservation (compare frozen pre-trip vs frozen +14d post-trip)
  const preTripWorkProb = pred.predict({
    fromCluster: home,
    candidates: clusterer.clusters,
    nowMs: new Date(evalDay).setHours(8, 20, 0, 0),
    walkedDistanceM: 60,
    headingRad: bHomeToWork,
    freezeDecay: true,
  }).find((r) => r.placeId === work.id)!.probability;

  const postTripWorkProb = pred.predict({
    fromCluster: home,
    candidates: clusterer.clusters,
    nowMs: new Date(evalDay + 14 * 86_400_000).setHours(8, 20, 0, 0),
    walkedDistanceM: 60,
    headingRad: bHomeToWork,
    freezeDecay: true,
  }).find((r) => r.placeId === work.id)!.probability;
  const travelErosionPct = Math.abs(preTripWorkProb - postTripWorkProb) * 100;

  // Test EC-43: Job Change Adaptation (7 weekdays commuting to New Office instead of Old Office)
  let driftTriggered = false;
  for (let d = 1; d <= 7; d++) {
    const day = evalDay + d * 86_400_000;
    const morn = new Date(day).setHours(8, 20, 0, 0);
    const predBefore = pred.predict({
      fromCluster: home,
      candidates: clusterer.clusters,
      nowMs: morn,
      walkedDistanceM: 50,
      headingRad: bHomeToNew,
    });
    const pNew = predBefore.find((r) => r.placeId === newOffice.id)?.probability ?? 0.01;
    if (pred.observePredictionSurprisal(pNew, morn)) driftTriggered = true;
    pred.recordTransition(home.id, newOffice.id, morn, bHomeToNew, home);
  }
  const adaptedPred = pred.predict({
    fromCluster: home,
    candidates: clusterer.clusters,
    nowMs: new Date(evalDay + 8 * 86_400_000).setHours(8, 20, 0, 0),
    walkedDistanceM: 110,
    headingRad: bHomeToNew,
  });
  const newOfficeProbAfter7d = (adaptedPred.find((r) => r.placeId === newOffice.id)?.probability ?? 0) * 100;

  const metrics: MetricResult[] = [
    {
      id: 's2_radio_split',
      name: 'Dual-Metric Home vs Downstairs Cafe Split',
      value: radioSplitPassed ? 100 : 0,
      unit: '%',
      target: '100%',
      passed: radioSplitPassed,
    },
    {
      id: 's2_top1_acc',
      name: 'Next-Place Top-1 Accuracy (100m Walk)',
      value: Number(top1AccPct.toFixed(1)),
      unit: '%',
      target: '>= 85%',
      passed: top1AccPct >= 85,
    },
    {
      id: 's2_brier',
      name: 'Next-Place Brier Calibration Error',
      value: Number(brierScore.toFixed(3)),
      unit: '',
      target: '<= 0.150',
      passed: brierScore <= 0.15,
    },
    {
      id: 's2_opposite_heading',
      name: 'Opposite-Heading False Work Posterior (EC-14)',
      value: Number((workProbOpposite * 100).toFixed(2)),
      unit: '%',
      target: '< 10%',
      passed: workProbOpposite < 0.10,
    },
    {
      id: 's2_travel_freeze',
      name: '14-Day Travel Home-Habit Erosion (EC-41)',
      value: Number(travelErosionPct.toFixed(3)),
      unit: '%',
      target: '<= 0.1%',
      passed: travelErosionPct <= 0.1,
    },
    {
      id: 's2_job_shift',
      name: '7-Day Job-Change Adaptation Posterior (EC-43)',
      value: Number(newOfficeProbAfter7d.toFixed(1)),
      unit: '%',
      target: '>= 70%',
      passed: newOfficeProbAfter7d >= 70,
      details: `Page-Hinkley drift detector triggered: ${driftTriggered}`,
    },
  ];

  const passCount = metrics.filter((m) => m.passed).length;
  return {
    stageId: 'stage2_routine',
    title: 'Stage 2: Place Clustering & Mobility Routine Model',
    passed: passCount === metrics.length,
    scorePct: Math.round((passCount / metrics.length) * 100),
    durationMs: Math.round(performance.now() - tStart),
    metrics,
    findings: metrics.filter((m) => !m.passed).map((m) => `FAIL ${m.id}: got ${m.value}${m.unit} (target ${m.target})`),
  };
}
