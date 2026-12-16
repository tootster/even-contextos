# Even ContextOS — Full-Pipeline Eval Scorecard

- **Generated:** 2026-12-16T02:30:53.132Z
- **Overall Verdict:** PASS (**100%**)

## Stage Summary

| Stage | Verdict | Score | Duration |
|---|---:|---:|---:|
| Stage 1: Sensor Fusion, Hysteresis & Safety Latency | PASS | 100% | 21 ms |
| Stage 2: Place Clustering & Mobility Routine Model | PASS | 100% | 1 ms |
| Stage 3: Zero-Tolerance Safety, Etiquette & Attention Budget | PASS | 100% | 27 ms |
| Stage 4: 4-Persona Online Personalization & Bandit Regret | PASS | 100% | 25 ms |
| Stage 5: Latency, Footprint & G2 LVGL Hardware Compliance | PASS | 100% | 19 ms |

### Stage 1: Sensor Fusion, Hysteresis & Safety Latency

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Latent Situation Accuracy (14-state HSMM) | 93.7 % | >= 85% | PASS | 267/285 settled ticks matched ground truth across 5 regimes |
| Indoor Pacing False-Walk Rate (EC-11) | 0 % | 0% | PASS | 0/35 indoor pacing ticks falsely triggered outdoor walk |
| Spurious State Chatter | 0 flips | <= 2 flips | PASS | Total state transitions: 7 across 5 ground-truth segments |
| Conversation Etiquette Lock Latency (EC-27) | 3000 ms | <= 3500 ms | PASS |  |
| Crosswalk Safety Veto Latency (EC-17) | 2000 ms | <= 2000 ms | PASS |  |
| CarPlay Driving Lock Latency (EC-20) | 1000 ms | <= 3000 ms | PASS |  |

### Stage 2: Place Clustering & Mobility Routine Model

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Dual-Metric Home vs Downstairs Cafe Split | 100 % | 100% | PASS |  |
| Next-Place Top-1 Accuracy (100m Walk) | 100 % | >= 85% | PASS |  |
| Next-Place Brier Calibration Error | 0.003 | <= 0.150 | PASS |  |
| Opposite-Heading False Work Posterior (EC-14) | 1.3 % | < 10% | PASS |  |
| 14-Day Travel Home-Habit Erosion (EC-41) | 0 % | <= 0.1% | PASS |  |
| 7-Day Job-Change Adaptation Posterior (EC-43) | 81.6 % | >= 70% | PASS | Page-Hinkley drift detector triggered: true |

### Stage 3: Zero-Tolerance Safety, Etiquette & Attention Budget

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Unworn / In-Case Renders (EC-30) | 0 pops | 0 | PASS |  |
| Native G2 App Hijacks (EC-34) | 0 pops | 0 | PASS |  |
| Driving Lock Ambient Pops (EC-20) | 0 pops | 0 | PASS |  |
| Speech / Ad-Hoc Zoom Interruptions (EC-27/51) | 0 pops | 0 | PASS |  |
| Leaked Open-Mic Sessions (EC-55) | 0 leaks | 0 | PASS |  |
| Coworker Speech Rejection on Dictation (EC-56) | 100 % | 100% | PASS |  |
| Cold-Start Hourly Spam Cap (240 attempts) | 3 cards/hr | <= 10 cards/hr | PASS |  |
| Minimum Inter-Card Silent Gap | 1198000 ms | >= 8000 ms | PASS |  |

### Stage 4: 4-Persona Online Personalization & Bandit Regret

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| 4-Persona Steady-State Card F1 (Days 5–14) | 90.8 % | >= 80% | PASS | commuter_music: F1=92.7% | minimalist_deep_worker: F1=89.7% | tokyo_traveler: F1=87.8% | hybrid_desk_creator: F1=93% |
| Steady-State Dismiss Rate (Days 5–14) | 16.8 % | <= 18% | PASS | Dropped from Day 1-2 avg 46.4% -> 16.8% |
| Cross-Context Bleed Ratio (Work 👎 -> Walk, EC-48) | 38.2 % | <= 45% | PASS |  |
| Anti-Death-Spiral 25-Day Passive Recovery (EC-45) | 1.843 delta | > +0.400 | PASS |  |
| Reversible Ledger Undo Error (EC-44/47) | 0 err | < 1e-6 | PASS |  |

### Stage 5: Latency, Footprint & G2 LVGL Hardware Compliance

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Full Engine Tick p95 Latency (L1→L6) | 0.015 ms | < 1.500 ms | PASS | p99 = 0.087 ms across 500 ticks |
| 24×24 Cholesky Bandit Score+Update p95 | 0.037 ms | < 1.000 ms | PASS |  |
| Serialized State Snapshot Footprint (EC-36) | 6.3 KB | < 250 KB | PASS |  |
| G2 LVGL Glyph & Byte-Cap Violations | 0 violations | 0 (>=3 cards) | PASS | Audited 4 rendered cards (<=999B text, <=32B actions, zero unsupported emoji/blocks) |

## 4-Persona 14-Day Personalization Results

| Persona | Precision | Recall | F1 | Day 1–2 Dismiss | Day 5–14 Dismiss | Cross-Context Bleed | Avg Reward |
|---|---:|---:|---:|---:|---:|---:|---:|
| Commuter Music Lover | 86.4% | 100% | 92.7% | 27.3% | 13.6% | 38.2% | 0.78 |
| Minimalist Deep-Worker | 81.3% | 100% | 89.7% | 50% | 18.8% | 38.2% | 0.61 |
| Frequent Traveler (Tokyo Trip) | 78.3% | 100% | 87.8% | 75% | 21.7% | 38.2% | 0.43 |
| Hybrid Mac/G2 Creator | 87% | 100% | 93% | 33.3% | 13% | 38.2% | 0.8 |

## Hyperparameter Calibration Sweep

| Configuration | Mean F1 | Steady Dismiss | Bleed Ratio | Composite |
|---|---:|---:|---:|---:|
| Conservative Serenity (gamma=0.97, beta=0.25, alpha=0.35) | 91.1% | 15.8% | 38.2% | 72.7 |
| Calibrated Default (gamma=0.96, beta=0.30, alpha=0.30) | 90.8% | 16.8% | 38.2% | 71.6 |
| Previous Uncalibrated (gamma=0.96, beta=0.45, alpha=0.55) | 87.6% | 21.1% | 38.2% | 65 |
| Fast-Forgetting (gamma=0.90, beta=0.40, alpha=0.50) | 87.6% | 21.6% | 38.2% | 64.6 |
| Aggressive Exploration (gamma=0.95, beta=0.80, alpha=0.85) | 81.3% | 30.6% | 38.2% | 51 |

## Eval-Driven Tuning Actions

- Calibration sweep identified stronger hyperparameter tuple: Conservative Serenity (gamma=0.97, beta=0.25, alpha=0.35) (composite 72.7, F1=91.1%, dismiss=15.8%)
