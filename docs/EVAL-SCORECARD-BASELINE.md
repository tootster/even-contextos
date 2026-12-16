# Even ContextOS — Full-Pipeline Eval Scorecard

- **Generated:** 2026-12-16T02:06:44.997Z
- **Overall Verdict:** NEEDS TUNING (**72%**)

## Stage Summary

| Stage | Verdict | Score | Duration |
|---|---:|---:|---:|
| Stage 1: Sensor Fusion, Hysteresis & Safety Latency | FAIL | 67% | 20 ms |
| Stage 2: Place Clustering & Mobility Routine Model | FAIL | 33% | 1 ms |
| Stage 3: Zero-Tolerance Safety, Etiquette & Attention Budget | PASS | 100% | 26 ms |
| Stage 4: 4-Persona Online Personalization & Bandit Regret | FAIL | 60% | 24 ms |
| Stage 5: Latency, Footprint & G2 LVGL Hardware Compliance | PASS | 100% | 18 ms |

### Stage 1: Sensor Fusion, Hysteresis & Safety Latency

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Latent Situation Accuracy (14-state HSMM) | 83.5 % | >= 85% | FAIL | 259/310 settled ticks matched ground truth across 5 regimes |
| Indoor Pacing False-Walk Rate (EC-11) | 0 % | 0% | PASS | 0/35 indoor pacing ticks falsely triggered outdoor walk |
| Spurious State Chatter | 0 flips | <= 2 flips | PASS | Total state transitions: 7 across 5 ground-truth segments |
| Conversation Etiquette Lock Latency (EC-27) | 5000 ms | <= 3500 ms | FAIL |  |
| Crosswalk Safety Veto Latency (EC-17) | 2000 ms | <= 2000 ms | PASS |  |
| CarPlay Driving Lock Latency (EC-20) | 2000 ms | <= 3000 ms | PASS |  |

### Stage 2: Place Clustering & Mobility Routine Model

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Dual-Metric Home vs Downstairs Cafe Split | 0 % | 100% | FAIL |  |
| Next-Place Top-1 Accuracy (100m Walk) | 80 % | >= 85% | FAIL |  |
| Next-Place Brier Calibration Error | 0.2 | <= 0.150 | FAIL |  |
| Opposite-Heading False Work Posterior (EC-14) | 1.1 % | < 10% | PASS |  |
| 14-Day Travel Home-Habit Erosion (EC-41) | 0.065 % | <= 0.1% | PASS |  |
| 7-Day Job-Change Adaptation Posterior (EC-43) | 67.1 % | >= 70% | FAIL | Page-Hinkley drift detector triggered: false |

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
| Minimum Inter-Card Silent Gap | 1196000 ms | >= 8000 ms | PASS |  |

### Stage 4: 4-Persona Online Personalization & Bandit Regret

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| 4-Persona Steady-State Card F1 (Days 5–14) | 92.8 % | >= 80% | PASS | commuter_music: F1=92.7% | minimalist_deep_worker: F1=96.3% | tokyo_traveler: F1=87.2% | hybrid_desk_creator: F1=95.1% |
| Steady-State Dismiss Rate (Days 5–14) | 11.7 % | <= 18% | PASS | Dropped from Day 1-2 avg 54.3% -> 11.7% |
| Cross-Context Bleed Ratio (Work 👎 -> Walk, EC-48) | 88.2 % | <= 45% | FAIL |  |
| Anti-Death-Spiral 25-Day Passive Recovery (EC-45) | 0.208 delta | > +0.400 | FAIL |  |
| Reversible Ledger Undo Error (EC-44/47) | 0 err | < 1e-6 | PASS |  |

### Stage 5: Latency, Footprint & G2 LVGL Hardware Compliance

| Metric | Measured | Target | Status | Notes |
|---|---:|---:|---:|---|
| Full Engine Tick p95 Latency (L1→L6) | 0.012 ms | < 1.500 ms | PASS | p99 = 0.089 ms across 500 ticks |
| 24×24 Cholesky Bandit Score+Update p95 | 0.038 ms | < 1.000 ms | PASS |  |
| Serialized State Snapshot Footprint (EC-36) | 6.3 KB | < 250 KB | PASS |  |
| G2 LVGL Glyph & Byte-Cap Violations | 0 violations | 0 | PASS | Audited 4 rendered cards (<=999B text, <=32B actions, zero unsupported emoji/blocks) |

## 4-Persona 14-Day Personalization Results

| Persona | Precision | Recall | F1 | Day 1–2 Dismiss | Day 5–14 Dismiss | Cross-Context Bleed | Avg Reward |
|---|---:|---:|---:|---:|---:|---:|---:|
| Commuter Music Lover | 86.4% | 100% | 92.7% | 38.5% | 13.6% | 88.2% | 0.74 |
| Minimalist Deep-Worker | 92.9% | 100% | 96.3% | 55.6% | 7.1% | 88.2% | 0.71 |
| Frequent Traveler (Tokyo Trip) | 81% | 94.4% | 87.2% | 77.8% | 19% | 88.2% | 0.48 |
| Hybrid Mac/G2 Creator | 92.9% | 97.5% | 95.1% | 45.5% | 7.1% | 88.2% | 0.81 |

## Hyperparameter Calibration Sweep

| Configuration | Mean F1 | Steady Dismiss | Bleed Ratio | Composite |
|---|---:|---:|---:|---:|
| Low-Noise Exploitative (gamma=0.96, beta=0.30, alpha=0.30) | 95.1% | 5.7% | 88.2% | 77.3 |
| Conservative Serenity (gamma=0.97, beta=0.25, alpha=0.35) | 90.2% | 8.4% | 88.2% | 70.3 |
| Default (gamma=0.96, beta=0.45, alpha=0.55) | 92.8% | 11.7% | 88.2% | 70.2 |
| Fast-Forgetting (gamma=0.90, beta=0.40, alpha=0.50) | 89.1% | 14.6% | 88.2% | 64.2 |
| Aggressive Exploration (gamma=0.95, beta=0.80, alpha=0.85) | 86.3% | 21.8% | 88.2% | 55.6 |

## Eval-Driven Tuning Actions

- [stage1_fusion] FAIL s1_situation_acc: got 83.5% (target >= 85%)
- [stage1_fusion] FAIL s1_speech_lat: got 5000ms (target <= 3500 ms)
- [stage2_routine] FAIL s2_radio_split: got 0% (target 100%)
- [stage2_routine] FAIL s2_top1_acc: got 80% (target >= 85%)
- [stage2_routine] FAIL s2_brier: got 0.2 (target <= 0.150)
- [stage2_routine] FAIL s2_job_shift: got 67.1% (target >= 70%)
- [stage4_personalization] FAIL s4_bleed_ratio: got 88.2% (target <= 45%)
- [stage4_personalization] FAIL s4_spiral_recovery: got 0.208delta (target > +0.400)
- Calibration sweep identified stronger hyperparameter tuple: Low-Noise Exploitative (gamma=0.96, beta=0.30, alpha=0.30) (composite 77.3, F1=95.1%, dismiss=5.7%)
