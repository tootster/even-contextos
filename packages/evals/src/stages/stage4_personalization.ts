import {
  ALL_CARD_FAMILIES,
  DiscountedHybridBandit,
  FEATURE_DIM,
  createDefaultBanditBank,
} from '@contextos/core';
import type { CardFamily, FeedbackOutcome } from '@contextos/core';
import type { MetricResult, PersonaEvalSummary, StageReport } from '../types.js';

export interface BanditHyperparams {
  gamma: number;
  betaUcb: number;
  alphaTs: number;
}

interface PersonaSpec {
  id: string;
  name: string;
  wantsCard: (family: CardFamily, ctx: SimCtx) => boolean;
  giveExplicitFeedbackProb: number;
}

interface SimCtx {
  day: number;
  regime: 'commute_walk' | 'deep_work' | 'home_evening' | 'travel_tokyo';
  x: Float64Array;
}

function buildCtxVector(regime: SimCtx['regime'], family: CardFamily, day: number): Float64Array {
  const x = new Float64Array(FEATURE_DIM);
  x[0] = 1.0;
  x[1] = regime === 'commute_walk' ? 0.8 : regime === 'deep_work' ? 0.2 : -0.7;
  x[2] = regime === 'commute_walk' ? -0.5 : regime === 'deep_work' ? -0.9 : 0.6;
  x[3] = day % 7 >= 5 ? 1 : 0;
  x[4] = regime === 'commute_walk' ? 0.92 : 0.02;
  x[6] = regime === 'deep_work' ? 0.92 : 0.02;
  x[7] = regime === 'home_evening' ? 0.9 : 0.05;
  x[9] = regime === 'travel_tokyo' ? 1.0 : 0.0;
  x[10] = regime === 'travel_tokyo' ? 0.05 : 0.85;
  x[12] = regime === 'deep_work' ? 0.55 : 0.85;
  x[13] = regime === 'commute_walk' ? 0.4 : 0.2;
  x[14] = regime === 'commute_walk' ? 0.72 : 0.0;
  x[15] = family === 'music' ? 1.0 : 0.2;
  x[16] = family === 'music' ? 1.0 : 0.3;
  x[17] = family === 'meeting_prep' ? 0.85 : 0.05;
  x[19] = 0.8;
  x[21] = 0.9;
  x[23] = 0.8;
  return x;
}

const PERSONAS: PersonaSpec[] = [
  {
    id: 'commuter_music',
    name: 'Commuter Music Lover',
    giveExplicitFeedbackProb: 0.35,
    wantsCard: (fam, ctx) => {
      if (fam === 'music') return ctx.regime === 'commute_walk' || ctx.regime === 'home_evening';
      if (fam === 'walk_nav') return ctx.regime === 'commute_walk' || ctx.regime === 'travel_tokyo';
      if (fam === 'meeting_prep') return ctx.regime === 'deep_work' || ctx.regime === 'commute_walk';
      if (fam === 'weather_shift') return ctx.regime === 'commute_walk';
      return false;
    },
  },
  {
    id: 'minimalist_deep_worker',
    name: 'Minimalist Deep-Worker',
    giveExplicitFeedbackProb: 0.45,
    wantsCard: (fam, ctx) => {
      if (fam === 'meeting_prep') return true;
      if (fam === 'weather_shift') return ctx.regime === 'commute_walk';
      return false; // Dislikes almost all P2 ambient cards!
    },
  },
  {
    id: 'tokyo_traveler',
    name: 'Frequent Traveler (Tokyo Trip)',
    giveExplicitFeedbackProb: 0.35,
    wantsCard: (fam, ctx) => {
      if (ctx.regime === 'travel_tokyo') {
        return fam === 'walk_nav' || fam === 'place_arrival' || fam === 'weather_shift' || fam === 'voice_ambient';
      }
      if (fam === 'music') return ctx.regime === 'commute_walk';
      if (fam === 'meeting_prep') return ctx.regime === 'deep_work';
      return false;
    },
  },
  {
    id: 'hybrid_desk_creator',
    name: 'Hybrid Mac/G2 Creator',
    giveExplicitFeedbackProb: 0.40,
    wantsCard: (fam, ctx) => {
      if (fam === 'music') return ctx.regime === 'commute_walk' || ctx.regime === 'deep_work';
      if (fam === 'focus_nudge') return ctx.regime === 'deep_work';
      if (fam === 'meeting_prep') return true;
      return false;
    },
  },
];

function makeBankWithHyperparams(hp?: BanditHyperparams): Record<CardFamily, DiscountedHybridBandit> {
  const defaultBank = createDefaultBanditBank();
  if (!hp) return defaultBank;
  const out = {} as Record<CardFamily, DiscountedHybridBandit>;
  for (const fam of ALL_CARD_FAMILIES) {
    const theta0 = defaultBank[fam].getThetaEstimate();
    out[fam] = new DiscountedHybridBandit(fam, theta0, defaultBank[fam].threshold, hp.gamma, hp.betaUcb, hp.alphaTs);
  }
  return out;
}

export function simulatePersona(persona: PersonaSpec, hp?: BanditHyperparams): PersonaEvalSummary {
  const bank = makeBankWithHyperparams(hp);
  const families: CardFamily[] = ['music', 'walk_nav', 'meeting_prep', 'weather_shift', 'place_arrival', 'focus_nudge'];
  const regimes: SimCtx['regime'][] = ['commute_walk', 'deep_work', 'home_evening', 'travel_tokyo'];

  let tp = 0, fp = 0, fn = 0;
  let cardsShown = 0, cardsSuppressed = 0;
  let earlyShown = 0, earlyDismiss = 0;
  let steadyShown = 0, steadyDismiss = 0;
  let rewardSum = 0;
  let seq = 0;

  // Deterministic pseudo-random helper
  let seed = persona.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 17);
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let day = 1; day <= 14; day++) {
    for (let step = 0; step < 12; step++) {
      const regime: SimCtx['regime'] =
        persona.id === 'tokyo_traveler' && day >= 8 && day <= 12
          ? 'travel_tokyo'
          : regimes[step % 3];
      const fam = families[(day * 7 + step) % families.length];
      const x = buildCtxVector(regime, fam, day);
      const wants = persona.wantsCard(fam, { day, regime, x });

      const bandit = bank[fam];
      const res = bandit.score(x, 0, false);

      // Score steady-state precision/recall from Day 4..14 (post initial adaptation)
      const isSteady = day >= 5;
      if (res.show) {
        cardsShown++;
        if (isSteady) {
          if (wants) tp++; else fp++;
          steadyShown++;
          if (!wants) steadyDismiss++;
        } else if (day <= 2) {
          earlyShown++;
          if (!wants) earlyDismiss++;
        }

        const explicit = rand() < persona.giveExplicitFeedbackProb;
        const outcome: FeedbackOutcome = wants
          ? (explicit ? 'EXPLICIT_THUMBS_UP' : 'ACTION_TAKEN')
          : (explicit ? 'EXPLICIT_THUMBS_DOWN' : 'INSTANT_DISMISS');

        rewardSum += wants ? (explicit ? 1.5 : 1.0) : (explicit ? -2.0 : -0.8);
        bandit.observeOutcome({
          decisionId: `${persona.id}_${++seq}`,
          timestampMs: day * 86_400_000 + step * 60_000,
          x,
          outcome,
        });
      } else {
        cardsSuppressed++;
        if (isSteady && wants) fn++;
        // Counterfactual 👍 in iOS Day Map occasionally rescues suppressed wanted cards (15% chance)
        if (wants && rand() < 0.15) {
          bandit.observeOutcome({
            decisionId: `${persona.id}_cf_${++seq}`,
            timestampMs: day * 86_400_000 + step * 60_000,
            x,
            outcome: 'EXPLICIT_THUMBS_UP',
          });
        }
      }
    }
    // Daily passive decay (frozen during Tokyo travel!)
    if (!(persona.id === 'tokyo_traveler' && day >= 8 && day <= 12)) {
      for (const fam of ALL_CARD_FAMILIES) bank[fam].dailyPassiveDecay(0.97);
    }
  }

  // Measure cross-context bleed directly on fresh music bandit (EC-48)
  const freshMusic = makeBankWithHyperparams(hp).music;
  const xWork = buildCtxVector('deep_work', 'music', 1);
  const xWalk = buildCtxVector('commute_walk', 'music', 1);
  const workBefore = freshMusic.score(xWork, 0, true).ucbMean;
  const walkBefore = freshMusic.score(xWalk, 0, true).ucbMean;
  freshMusic.observeOutcome({ decisionId: 'bleed1', timestampMs: 1000, x: xWork, outcome: 'EXPLICIT_THUMBS_DOWN' });
  freshMusic.observeOutcome({ decisionId: 'bleed2', timestampMs: 2000, x: xWork, outcome: 'EXPLICIT_THUMBS_DOWN' });
  const workDrop = Math.max(1e-6, workBefore - freshMusic.score(xWork, 0, true).ucbMean);
  const walkDrop = Math.max(0, walkBefore - freshMusic.score(xWalk, 0, true).ucbMean);
  const bleedRatio = walkDrop / workDrop;

  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);

  return {
    personaId: persona.id,
    name: persona.name,
    daysSimulated: 14,
    cardsShown,
    cardsSuppressed,
    precision: Number((precision * 100).toFixed(1)),
    recall: Number((recall * 100).toFixed(1)),
    f1: Number((f1 * 100).toFixed(1)),
    earlyDismissRate: Number(((earlyDismiss / Math.max(1, earlyShown)) * 100).toFixed(1)),
    steadyDismissRate: Number(((steadyDismiss / Math.max(1, steadyShown)) * 100).toFixed(1)),
    crossContextBleedRatio: Number((bleedRatio * 100).toFixed(1)),
    avgRewardPerShown: Number((rewardSum / Math.max(1, cardsShown)).toFixed(2)),
  };
}

export function runStage4PersonalizationEval(hp?: BanditHyperparams): {
  report: StageReport;
  personas: PersonaEvalSummary[];
} {
  const tStart = performance.now();
  const personas = PERSONAS.map((p) => simulatePersona(p, hp));

  const meanF1 = personas.reduce((a, p) => a + p.f1, 0) / personas.length;
  const meanEarlyDismiss = personas.reduce((a, p) => a + p.earlyDismissRate, 0) / personas.length;
  const meanSteadyDismiss = personas.reduce((a, p) => a + p.steadyDismissRate, 0) / personas.length;
  const meanBleed = personas.reduce((a, p) => a + p.crossContextBleedRatio, 0) / personas.length;

  // Test EC-45: No-death-spiral recovery after 25 days of daily passive decay
  const bSpiral = makeBankWithHyperparams(hp).music;
  const xWalk = buildCtxVector('commute_walk', 'music', 1);
  for (let i = 0; i < 4; i++) {
    bSpiral.observeOutcome({ decisionId: `sp_${i}`, timestampMs: i * 1000, x: xWalk, outcome: 'EXPLICIT_THUMBS_DOWN' });
  }
  const after4Neg = bSpiral.score(xWalk, 0, true).ucbMean;
  for (let d = 0; d < 25; d++) bSpiral.dailyPassiveDecay(0.97);
  const after25dRecovery = bSpiral.score(xWalk, 0, true).ucbMean;
  const spiralRecovered = after25dRecovery > after4Neg + 0.4;

  // Test EC-44 & EC-47: Exact algebraic Undo & Delayed Replacement
  const bUndo = makeBankWithHyperparams(hp).walk_nav;
  const before = bUndo.score(xWalk, 0, true).ucbMean;
  bUndo.observeOutcome({ decisionId: 'u1', timestampMs: 1000, x: xWalk, outcome: 'PASSIVE_EXAMINED' });
  // Delayed explicit thumbs down replaces passive without double-counting
  bUndo.observeOutcome({ decisionId: 'u1', timestampMs: 5000, x: xWalk, outcome: 'EXPLICIT_THUMBS_DOWN' });
  bUndo.undoDecision('u1');
  const afterUndoErr = Math.abs(bUndo.score(xWalk, 0, true).ucbMean - before);

  const metrics: MetricResult[] = [
    {
      id: 's4_mean_f1',
      name: '4-Persona Steady-State Card F1 (Days 5–14)',
      value: Number(meanF1.toFixed(1)),
      unit: '%',
      target: '>= 80%',
      passed: meanF1 >= 80,
      details: personas.map((p) => `${p.personaId}: F1=${p.f1}%`).join(' | '),
    },
    {
      id: 's4_steady_dismiss',
      name: 'Steady-State Dismiss Rate (Days 5–14)',
      value: Number(meanSteadyDismiss.toFixed(1)),
      unit: '%',
      target: '<= 18%',
      passed: meanSteadyDismiss <= 18,
      details: `Dropped from Day 1-2 avg ${meanEarlyDismiss.toFixed(1)}% -> ${meanSteadyDismiss.toFixed(1)}%`,
    },
    {
      id: 's4_bleed_ratio',
      name: 'Cross-Context Bleed Ratio (Work 👎 -> Walk, EC-48)',
      value: Number(meanBleed.toFixed(1)),
      unit: '%',
      target: '<= 45%',
      passed: meanBleed <= 45,
    },
    {
      id: 's4_spiral_recovery',
      name: 'Anti-Death-Spiral 25-Day Passive Recovery (EC-45)',
      value: Number((after25dRecovery - after4Neg).toFixed(3)),
      unit: 'delta',
      target: '> +0.400',
      passed: spiralRecovered,
    },
    {
      id: 's4_undo_exact',
      name: 'Reversible Ledger Undo Error (EC-44/47)',
      value: Number(afterUndoErr.toExponential(2)),
      unit: 'err',
      target: '< 1e-6',
      passed: afterUndoErr < 1e-6,
    },
  ];

  const passCount = metrics.filter((m) => m.passed).length;
  return {
    report: {
      stageId: 'stage4_personalization',
      title: 'Stage 4: 4-Persona Online Personalization & Bandit Regret',
      passed: passCount === metrics.length,
      scorePct: Math.round((passCount / metrics.length) * 100),
      durationMs: Math.round(performance.now() - tStart),
      metrics,
      findings: metrics.filter((m) => !m.passed).map((m) => `FAIL ${m.id}: got ${m.value}${m.unit} (target ${m.target})`),
    },
    personas,
  };
}
