import { describe, expect, it } from 'vitest';
import { runFullEvalPipeline } from '../src/runner.js';

describe('@contextos/evals — Full-Pipeline Verification Gate', () => {
  it('passes all 5 benchmark stages and meets safety, accuracy, personalization, and latency targets', () => {
    const scorecard = runFullEvalPipeline();
    for (const stage of scorecard.stages) {
      expect(stage.findings, `Stage ${stage.stageId} failed: ${stage.findings.join('; ')}`).toEqual([]);
      expect(stage.passed).toBe(true);
    }
    expect(scorecard.overallPassed).toBe(true);
  });
});
