export interface MetricResult {
  id: string;
  name: string;
  value: number;
  unit: string;
  target: string;
  passed: boolean;
  details?: string;
}

export interface StageReport {
  stageId: string;
  title: string;
  passed: boolean;
  scorePct: number;
  durationMs: number;
  metrics: MetricResult[];
  findings: string[];
}

export interface PersonaEvalSummary {
  personaId: string;
  name: string;
  daysSimulated: number;
  cardsShown: number;
  cardsSuppressed: number;
  precision: number;
  recall: number;
  f1: number;
  earlyDismissRate: number;   // Days 1-2
  steadyDismissRate: number;  // Days 6-14
  crossContextBleedRatio: number;
  avgRewardPerShown: number;
}

export interface CalibrationCandidate {
  label: string;
  gamma: number;
  betaUcb: number;
  alphaTs: number;
  meanF1: number;
  meanSteadyDismissRate: number;
  meanBleedRatio: number;
  compositeScore: number;
}

export interface FullEvalScorecard {
  generatedAt: string;
  overallPassed: boolean;
  overallScorePct: number;
  stages: StageReport[];
  personas: PersonaEvalSummary[];
  calibrationSweep: CalibrationCandidate[];
  recommendedActionItems: string[];
}
