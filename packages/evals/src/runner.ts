import { runStage1FusionEval } from './stages/stage1_fusion.js';
import { runStage2RoutineEval } from './stages/stage2_routine.js';
import { runStage3SafetyEval } from './stages/stage3_safety.js';
import { runStage4PersonalizationEval } from './stages/stage4_personalization.js';
import { runStage5PerfAndHardwareEval } from './stages/stage5_perf_hardware.js';
import type { CalibrationCandidate, FullEvalScorecard } from './types.js';

/**
 * Automated Hyperparameter Calibration Sweep:
 * Benchmarks 5 bandit configurations across all 4 human personas so eval results
 * directly inform & validate our production hyperparameters!
 */
export function runCalibrationSweep(): CalibrationCandidate[] {
  const configs = [
    { label: 'Calibrated Default (gamma=0.96, beta=0.30, alpha=0.30)', gamma: 0.96, betaUcb: 0.30, alphaTs: 0.30 },
    { label: 'Previous Uncalibrated (gamma=0.96, beta=0.45, alpha=0.55)', gamma: 0.96, betaUcb: 0.45, alphaTs: 0.55 },
    { label: 'Conservative Serenity (gamma=0.97, beta=0.25, alpha=0.35)', gamma: 0.97, betaUcb: 0.25, alphaTs: 0.35 },
    { label: 'Fast-Forgetting (gamma=0.90, beta=0.40, alpha=0.50)', gamma: 0.90, betaUcb: 0.40, alphaTs: 0.50 },
    { label: 'Aggressive Exploration (gamma=0.95, beta=0.80, alpha=0.85)', gamma: 0.95, betaUcb: 0.80, alphaTs: 0.85 },
  ];

  return configs.map((cfg) => {
    const { personas } = runStage4PersonalizationEval(cfg);
    const meanF1 = personas.reduce((a, p) => a + p.f1, 0) / personas.length;
    const meanSteadyDismissRate = personas.reduce((a, p) => a + p.steadyDismissRate, 0) / personas.length;
    const meanBleedRatio = personas.reduce((a, p) => a + p.crossContextBleedRatio, 0) / personas.length;
    // Composite score rewards high F1 while heavily penalizing annoying dismissals & bleed
    const compositeScore = meanF1 - 0.8 * meanSteadyDismissRate - 0.15 * meanBleedRatio;
    return {
      ...cfg,
      meanF1: Number(meanF1.toFixed(1)),
      meanSteadyDismissRate: Number(meanSteadyDismissRate.toFixed(1)),
      meanBleedRatio: Number(meanBleedRatio.toFixed(1)),
      compositeScore: Number(compositeScore.toFixed(1)),
    };
  }).sort((a, b) => b.compositeScore - a.compositeScore);
}

export function runFullEvalPipeline(): FullEvalScorecard {
  const s1 = runStage1FusionEval();
  const s2 = runStage2RoutineEval();
  const s3 = runStage3SafetyEval();
  const s4 = runStage4PersonalizationEval();
  const s5 = runStage5PerfAndHardwareEval();
  const stages = [s1, s2, s3, s4.report, s5];
  const calibrationSweep = runCalibrationSweep();

  const overallScorePct = Math.round(stages.reduce((a, s) => a + s.scorePct, 0) / stages.length);
  const overallPassed = stages.every((s) => s.passed);

  const recommendedActionItems: string[] = [];
  for (const s of stages) {
    for (const f of s.findings) recommendedActionItems.push(`[${s.stageId}] ${f}`);
  }
  const best = calibrationSweep[0];
  if (best && !best.label.startsWith('Default')) {
    recommendedActionItems.push(
      `Calibration sweep identified stronger hyperparameter tuple: ${best.label} (composite ${best.compositeScore}, F1=${best.meanF1}%, dismiss=${best.meanSteadyDismissRate}%)`,
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    overallPassed,
    overallScorePct,
    stages,
    personas: s4.personas,
    calibrationSweep,
    recommendedActionItems,
  };
}

export function formatScorecardMarkdown(sc: FullEvalScorecard): string {
  const lines: string[] = [
    '# Even ContextOS — Full-Pipeline Eval Scorecard',
    '',
    `- **Generated:** ${sc.generatedAt}`,
    `- **Overall Verdict:** ${sc.overallPassed ? 'PASS' : 'NEEDS TUNING'} (**${sc.overallScorePct}%**)`,
    '',
    '## Stage Summary',
    '',
    '| Stage | Verdict | Score | Duration |',
    '|---|---:|---:|---:|',
    ...sc.stages.map((s) => `| ${s.title} | ${s.passed ? 'PASS' : 'FAIL'} | ${s.scorePct}% | ${s.durationMs} ms |`),
    '',
  ];

  for (const s of sc.stages) {
    lines.push(`### ${s.title}`);
    lines.push('');
    lines.push('| Metric | Measured | Target | Status | Notes |');
    lines.push('|---|---:|---:|---:|---|');
    for (const m of s.metrics) {
      lines.push(`| ${m.name} | ${m.value}${m.unit ? ' ' + m.unit : ''} | ${m.target} | ${m.passed ? 'PASS' : 'FAIL'} | ${m.details ?? ''} |`);
    }
    lines.push('');
  }

  lines.push('## 4-Persona 14-Day Personalization Results');
  lines.push('');
  lines.push('| Persona | Precision | Recall | F1 | Day 1–2 Dismiss | Day 5–14 Dismiss | Cross-Context Bleed | Avg Reward |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const p of sc.personas) {
    lines.push(`| ${p.name} | ${p.precision}% | ${p.recall}% | ${p.f1}% | ${p.earlyDismissRate}% | ${p.steadyDismissRate}% | ${p.crossContextBleedRatio}% | ${p.avgRewardPerShown} |`);
  }
  lines.push('');

  lines.push('## Hyperparameter Calibration Sweep');
  lines.push('');
  lines.push('| Configuration | Mean F1 | Steady Dismiss | Bleed Ratio | Composite |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const c of sc.calibrationSweep) {
    lines.push(`| ${c.label} | ${c.meanF1}% | ${c.meanSteadyDismissRate}% | ${c.meanBleedRatio}% | ${c.compositeScore} |`);
  }
  lines.push('');

  if (sc.recommendedActionItems.length > 0) {
    lines.push('## Eval-Driven Tuning Actions');
    lines.push('');
    for (const item of sc.recommendedActionItems) lines.push(`- ${item}`);
    lines.push('');
  }

  return lines.join('\n');
}
