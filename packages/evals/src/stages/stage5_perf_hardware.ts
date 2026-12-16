import {
  ContextOSEngine,
  DiscountedHybridBandit,
  FEATURE_DIM,
  buildFullDayScenario,
  seedLearnedRoutine,
} from '@contextos/core';
import type { MetricResult, StageReport } from '../types.js';

// Verified unsupported characters on Even G2 LVGL firmware font (Forensic Report 01, Sec 3.2)
const UNSUPPORTED_LVGL_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u2580-\u259F\u2316]/u;

/**
 * Stage 5 & 6 Eval: Real-Time Latency, Memory Footprint & Hardware LVGL Compliance
 */
export function runStage5PerfAndHardwareEval(): StageReport {
  const tStart = performance.now();
  const baseMs = new Date('2026-12-16T08:00:00').getTime();
  const e = new ContextOSEngine({ nowMs: baseMs, deterministicBandit: true });
  seedLearnedRoutine(e, baseMs);

  // 1. Benchmark 500 full engine ticks (L1->L6)
  const tickLatenciesMs: number[] = [];
  let t = baseMs;
  for (let i = 0; i < 500; i++) {
    t += 2_000;
    e.ingestSignal({ id: `p_gps_${i}`, source: 'loc.gps', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { lat: 37.776 + i * 0.00001, lon: -122.418, horizontalAccuracyM: 12, speedMps: 1.3 } });
    const a = performance.now();
    e.tick(t);
    tickLatenciesMs.push(performance.now() - a);
  }
  tickLatenciesMs.sort((a, b) => a - b);
  const tickP95 = tickLatenciesMs[Math.floor(tickLatenciesMs.length * 0.95)];
  const tickP99 = tickLatenciesMs[Math.floor(tickLatenciesMs.length * 0.99)];

  // 2. Benchmark 300 full 24x24 Cholesky bandit score + observe cycles
  const prior = new Float64Array(FEATURE_DIM);
  const bandit = new DiscountedHybridBandit('music', prior, 0.2);
  const x = new Float64Array(FEATURE_DIM).fill(0.5);
  x[0] = 1;
  const banditLatenciesMs: number[] = [];
  for (let i = 0; i < 300; i++) {
    const a = performance.now();
    bandit.score(x, 0, false);
    bandit.observeOutcome({ decisionId: `b_${i}`, timestampMs: t + i * 1000, x, outcome: i % 2 === 0 ? 'ACTION_TAKEN' : 'INSTANT_DISMISS' });
    banditLatenciesMs.push(performance.now() - a);
  }
  banditLatenciesMs.sort((a, b) => a - b);
  const banditP95 = banditLatenciesMs[Math.floor(banditLatenciesMs.length * 0.95)];

  // 3. Serialized state footprint (EC-36 SQLite WAL snapshot)
  const serializedBytes = Buffer.byteLength(JSON.stringify(e.serializeState()), 'utf8');
  const serializedKb = serializedBytes / 1024;

  // 4. Hardware LVGL copy compliance across entire full-day replay (captures EVERY rendered card via callback!)
  let lvglViolations = 0;
  let cardsChecked = 0;
  const seenCardIds = new Set<string>();
  const e2 = new ContextOSEngine({
    nowMs: baseMs,
    deterministicBandit: true,
    callbacks: {
      onCardRender: (active) => {
        if (!active || seenCardIds.has(active.decisionId)) return;
        seenCardIds.add(active.decisionId);
        cardsChecked++;
        const combined = `${active.card.eyebrow}\n${active.card.headline}\n${active.card.detail}`;
        if (Buffer.byteLength(combined, 'utf8') > 999) lvglViolations++;
        if (UNSUPPORTED_LVGL_RE.test(combined)) lvglViolations++;
        for (const act of active.card.actions) {
          if (Buffer.byteLength(act.label, 'utf8') > 32 || UNSUPPORTED_LVGL_RE.test(act.label)) {
            lvglViolations++;
          }
        }
      },
    },
  });
  seedLearnedRoutine(e2, baseMs);
  for (const step of buildFullDayScenario(baseMs)) {
    const ts = baseMs + step.offsetMin * 60_000;
    for (let i = 0; i < step.signals.length; i++) {
      e2.ingestSignal({ ...step.signals[i], id: `${step.id}_${i}`, observedAtMs: ts, receivedAtMs: ts });
    }
    for (const cm of step.continuity ?? []) {
      e2.ingestContinuityMessage({ ...cm, observedAtMs: ts } as never, ts);
    }
    e2.tick(ts);
    e2.tick(ts + 50_000);
  }

  const metrics: MetricResult[] = [
    {
      id: 's5_tick_p95',
      name: 'Full Engine Tick p95 Latency (L1→L6)',
      value: Number(tickP95.toFixed(3)),
      unit: 'ms',
      target: '< 1.500 ms',
      passed: tickP95 < 1.5,
      details: `p99 = ${tickP99.toFixed(3)} ms across 500 ticks`,
    },
    {
      id: 's5_bandit_p95',
      name: '24×24 Cholesky Bandit Score+Update p95',
      value: Number(banditP95.toFixed(3)),
      unit: 'ms',
      target: '< 1.000 ms',
      passed: banditP95 < 1.0,
    },
    {
      id: 's5_state_kb',
      name: 'Serialized State Snapshot Footprint (EC-36)',
      value: Number(serializedKb.toFixed(1)),
      unit: 'KB',
      target: '< 250 KB',
      passed: serializedKb < 250,
    },
    {
      id: 's5_lvgl_compliance',
      name: 'G2 LVGL Glyph & Byte-Cap Violations',
      value: lvglViolations,
      unit: 'violations',
      target: '0 (>=3 cards)',
      passed: lvglViolations === 0 && cardsChecked >= 3,
      details: `Audited ${cardsChecked} rendered cards (<=999B text, <=32B actions, zero unsupported emoji/blocks)`,
    },
  ];

  const passCount = metrics.filter((m) => m.passed).length;
  return {
    stageId: 'stage5_perf_hardware',
    title: 'Stage 5: Latency, Footprint & G2 LVGL Hardware Compliance',
    passed: passCount === metrics.length,
    scorePct: Math.round((passCount / metrics.length) * 100),
    durationMs: Math.round(performance.now() - tStart),
    metrics,
    findings: metrics.filter((m) => !m.passed).map((m) => `FAIL ${m.id}: got ${m.value}${m.unit} (target ${m.target})`),
  };
}
