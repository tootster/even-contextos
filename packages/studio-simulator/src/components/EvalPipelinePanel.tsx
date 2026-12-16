import React, { useState } from 'react';
import { formatScorecardMarkdown, runFullEvalPipeline } from '@contextos/evals';
import type { FullEvalScorecard } from '@contextos/evals';

export const EvalPipelinePanel: React.FC = () => {
  const [scorecard, setScorecard] = useState<FullEvalScorecard | null>(null);
  const [running, setRunning] = useState(false);
  const [totalRunMs, setTotalRunMs] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const handleRunSuite = () => {
    setRunning(true);
    setCopied(false);
    // Defer one paint frame so button state updates cleanly
    window.setTimeout(() => {
      const t0 = performance.now();
      const result = runFullEvalPipeline();
      const elapsed = Math.round(performance.now() - t0);
      setScorecard(result);
      setTotalRunMs(elapsed);
      setRunning(false);
    }, 16);
  };

  const handleCopyMarkdown = () => {
    if (!scorecard) return;
    const md = formatScorecardMarkdown(scorecard);
    void navigator.clipboard?.writeText(md);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2_000);
  };

  const allMetrics = scorecard ? scorecard.stages.flatMap((s) => s.metrics) : [];
  const passedMetricsCount = allMetrics.filter((m) => m.passed).length;
  const maxComposite = scorecard
    ? Math.max(1, ...scorecard.calibrationSweep.map((c) => Math.abs(c.compositeScore)))
    : 100;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Eval Runner Hero */}
      <div className="glass-panel">
        <div className="panel-header" style={{ marginBottom: scorecard ? 14 : 0 }}>
          <div>
            <h3 className="panel-title">
              <span>Live 5-Stage Benchmark & Calibration Cockpit</span>
              <span className="tag">@contextos/evals IN-BROWSER</span>
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
              Executes Stage 1 Fusion, Stage 2 Routine, Stage 3 Safety & Continuity, Stage 4 4-Persona 14-Day Bandit
              Personalization, Stage 5 Latency & LVGL Compliance, plus the 5-Config Hyperparameter Sweep live in JS.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            {scorecard && (
              <button type="button" className="btn" onClick={handleCopyMarkdown}>
                {copied ? '✓ Copied Markdown' : 'Copy MD Report'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={handleRunSuite}
              style={{ padding: '10px 18px', fontSize: 13 }}
            >
              {running ? 'Running 5-Stage Suite…' : '▶ Run Full 5-Stage Eval Suite'}
            </button>
          </div>
        </div>

        {scorecard && (
          <div className="eval-hero-grid">
            <div className="kpi-tile">
              <div className="kpi-label">Overall Verdict</div>
              <div className={`kpi-value ${scorecard.overallPassed ? 'green' : 'amber'}`}>
                {scorecard.overallPassed ? 'PASS' : 'TUNING'}
              </div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Composite Score</div>
              <div className="kpi-value green">{scorecard.overallScorePct}%</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Benchmark Metrics Passed</div>
              <div className="kpi-value cyan">
                {passedMetricsCount} / {allMetrics.length}
              </div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Browser Execution Time</div>
              <div className="kpi-value" style={{ color: 'var(--text-primary)' }}>
                {totalRunMs ?? 0} ms
              </div>
            </div>
          </div>
        )}
      </div>

      {!scorecard ? (
        <div
          className="glass-panel mono"
          style={{
            padding: 36,
            textAlign: 'center',
            color: 'var(--text-secondary)',
            fontSize: 12.5,
          }}
        >
          Click <strong style={{ color: 'var(--g2-phosphor)' }}>“▶ Run Full 5-Stage Eval Suite”</strong> to run all 29
          benchmark assertions, 4 human personas × 14 simulated days, and the 5-configuration hyperparameter calibration
          sweep right here in your browser (~100ms).
        </div>
      ) : (
        <>
          {/* Stage 1-5 Summary & 29 Benchmark Metrics */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {scorecard.stages.map((st) => (
              <div key={st.stageId} className="glass-panel">
                <div className="panel-header" style={{ marginBottom: 10 }}>
                  <h4 className="panel-title" style={{ color: 'var(--text-primary)', letterSpacing: '0.02em', textTransform: 'none', fontSize: 13.5 }}>
                    <span className={`pill-badge ${st.passed ? 'green' : 'red'}`}>
                      {st.passed ? 'PASS' : 'FAIL'}
                    </span>
                    <span>{st.title}</span>
                  </h4>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    <strong style={{ color: st.passed ? 'var(--g2-phosphor)' : 'var(--amber-accent)' }}>
                      {st.scorePct}%
                    </strong>{' '}
                    · {st.durationMs} ms · {st.metrics.filter((m) => m.passed).length}/{st.metrics.length} metrics
                  </span>
                </div>

                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Metric</th>
                        <th>Measured</th>
                        <th>Target</th>
                        <th>Status</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {st.metrics.map((m) => (
                        <tr key={m.id}>
                          <td style={{ fontWeight: 500 }}>{m.name}</td>
                          <td className="mono" style={{ fontWeight: 600, color: m.passed ? 'var(--g2-phosphor)' : 'var(--red-accent)' }}>
                            {m.value}
                            {m.unit ? ` ${m.unit}` : ''}
                          </td>
                          <td className="mono" style={{ color: 'var(--text-secondary)' }}>
                            {m.target}
                          </td>
                          <td>
                            <span className={`pill-badge ${m.passed ? 'green' : 'red'}`}>
                              {m.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </td>
                          <td style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>{m.details ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>

          {/* 4-Persona 14-Day Personalization Results */}
          <div className="glass-panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <span>4-Persona 14-Day Personalization Convergence</span>
                <span className="tag">STAGE 4 SIMULATION</span>
              </h3>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Persona</th>
                    <th>Shown / Supp</th>
                    <th>Precision</th>
                    <th>Recall</th>
                    <th>F1</th>
                    <th>Day 1–2 Dismiss</th>
                    <th>Day 6–14 Dismiss</th>
                    <th>Cross-Context Bleed</th>
                    <th>Avg Reward</th>
                  </tr>
                </thead>
                <tbody>
                  {scorecard.personas.map((p) => (
                    <tr key={p.personaId}>
                      <td style={{ fontWeight: 600 }}>{p.name}</td>
                      <td className="mono" style={{ color: 'var(--text-secondary)' }}>
                        {p.cardsShown} / {p.cardsSuppressed}
                      </td>
                      <td className="mono">{p.precision}%</td>
                      <td className="mono">{p.recall}%</td>
                      <td className="mono" style={{ color: 'var(--g2-phosphor)', fontWeight: 700 }}>
                        {p.f1}%
                      </td>
                      <td className="mono" style={{ color: 'var(--amber-accent)' }}>
                        {p.earlyDismissRate}%
                      </td>
                      <td className="mono" style={{ color: 'var(--g2-phosphor)', fontWeight: 600 }}>
                        {p.steadyDismissRate}%
                      </td>
                      <td className="mono" style={{ color: p.crossContextBleedRatio <= 10 ? 'var(--cyan-accent)' : 'var(--red-accent)' }}>
                        {p.crossContextBleedRatio}%
                      </td>
                      <td className="mono">{p.avgRewardPerShown}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 5-Config Hyperparameter Calibration Sweep */}
          <div className="glass-panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <span>5-Config Hyperparameter Calibration Sweep</span>
                <span className="tag">RANKED BY COMPOSITE SCORE</span>
              </h3>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Rank & Configuration</th>
                    <th>γ / β_ucb / α_ts</th>
                    <th>Mean F1</th>
                    <th>Steady Dismiss</th>
                    <th>Bleed Ratio</th>
                    <th style={{ minWidth: 160 }}>Composite</th>
                  </tr>
                </thead>
                <tbody>
                  {scorecard.calibrationSweep.map((cfg, idx) => (
                    <tr key={cfg.label} className={idx === 0 ? 'winner-row' : ''}>
                      <td style={{ fontWeight: idx === 0 ? 700 : 500 }}>
                        {idx === 0 && (
                          <span className="pill-badge green" style={{ marginRight: 7 }}>
                            #1 WINNER
                          </span>
                        )}
                        {cfg.label}
                      </td>
                      <td className="mono" style={{ color: 'var(--text-secondary)' }}>
                        {cfg.gamma} / {cfg.betaUcb} / {cfg.alphaTs}
                      </td>
                      <td className="mono" style={{ color: 'var(--g2-phosphor)', fontWeight: 600 }}>
                        {cfg.meanF1}%
                      </td>
                      <td className="mono">{cfg.meanSteadyDismissRate}%</td>
                      <td className="mono">{cfg.meanBleedRatio}%</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div className="bar-track" style={{ flex: 1, height: 8 }}>
                            <div
                              className={`bar-fill ${idx === 0 ? '' : 'muted'}`}
                              style={{ width: `${Math.max(8, (cfg.compositeScore / maxComposite) * 100)}%` }}
                            />
                          </div>
                          <span className="mono" style={{ fontWeight: 700, minWidth: 42, textAlign: 'right' }}>
                            {cfg.compositeScore}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {scorecard.recommendedActionItems.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
                <div className="panel-title" style={{ fontSize: 11, marginBottom: 6 }}>
                  Eval-Driven Tuning Notes
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)' }}>
                  {scorecard.recommendedActionItems.map((item, i) => (
                    <li key={i} style={{ marginBottom: 3 }}>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
