import React, { useState } from 'react';
import { ALL_CARD_FAMILIES, ALL_SITUATIONS, FEATURE_NAMES } from '@contextos/core';
import type { CardFamily, DayMapSnapshot, PolicyRule, SituationState } from '@contextos/core';

interface BanditTrainerPanelProps {
  snapshot: DayMapSnapshot;
  banditWeightsByFamily: Record<CardFamily, number[]>;
  onRateDecision: (decisionId: string, rating: 'up' | 'down') => void;
  onUndoRating: (decisionId: string) => void;
  onPinNeverRule: (decisionId: string) => void;
  onAddPolicyRule: (rule: Omit<PolicyRule, 'id' | 'createdAtMs'>) => void;
  onTogglePolicyRule: (ruleId: string) => void;
  onRemovePolicyRule: (ruleId: string) => void;
  onSimulate24hDecay: () => void;
}

const CONTEXT_HIGHLIGHT_DIMS = new Set(['p_commute_walk', 'p_work_meeting', 'p_home_morning', 'is_travel_mode']);

export const BanditTrainerPanel: React.FC<BanditTrainerPanelProps> = ({
  snapshot,
  banditWeightsByFamily,
  onRateDecision,
  onUndoRating,
  onPinNeverRule,
  onAddPolicyRule,
  onTogglePolicyRule,
  onRemovePolicyRule,
  onSimulate24hDecay,
}) => {
  const [selectedFamily, setSelectedFamily] = useState<CardFamily>('music');
  const [filterMode, setFilterMode] = useState<'ALL' | 'PRESENTED' | 'SUPPRESSED' | 'QUEUED'>('ALL');
  const [newRuleEffect, setNewRuleEffect] = useState<'NEVER' | 'ALWAYS'>('NEVER');
  const [newRuleFamily, setNewRuleFamily] = useState<CardFamily | 'ALL'>('music');
  const [newRuleSituation, setNewRuleSituation] = useState<SituationState | 'ANY'>('DEEP_WORK');

  const filteredDecisions = snapshot.decisions.filter((d) =>
    filterMode === 'ALL' ? true : d.decision === filterMode,
  );

  const weights = banditWeightsByFamily[selectedFamily] ?? [];
  const famSummary = snapshot.banditSummaries[selectedFamily];
  const maxAbsWeight = Math.max(1.2, ...weights.map((w) => Math.abs(w)));

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    onAddPolicyRule({
      effect: newRuleEffect,
      family: newRuleFamily,
      situation: newRuleSituation,
      placeCategory: 'ANY',
      dayType: 'ANY',
      label: `${newRuleEffect === 'NEVER' ? 'Never' : 'Always'} show ${newRuleFamily} in ${newRuleSituation}`,
      enabled: true,
    });
  };

  return (
    <div className="two-col-weighted">
      {/* Left Column: Recent Cards & Suppressed Near-Misses Feed */}
      <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <h3 className="panel-title">
            <span>Decision Traces & Suppressed Near-Misses</span>
            <span className="tag">{snapshot.decisions.length} LOGGED</span>
          </h3>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['ALL', 'PRESENTED', 'SUPPRESSED', 'QUEUED'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn btn-xs ${filterMode === m ? 'btn-primary' : ''}`}
                onClick={() => setFilterMode(m)}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
          Rate any <strong style={{ color: 'var(--g2-phosphor)' }}>PRESENTED</strong> card or give counterfactual{' '}
          <strong style={{ color: 'var(--cyan-accent)' }}>👍</strong> on gray{' '}
          <strong>SUPPRESSED</strong> near-misses (EC-45). Watch <span className="mono">p_work_meeting</span> plunge
          on 👎 during Work while <span className="mono">p_commute_walk</span> stays green (EC-48)!
        </div>

        <div className="decision-feed">
          {filteredDecisions.length === 0 ? (
            <div
              className="mono"
              style={{
                padding: 24,
                textAlign: 'center',
                color: 'var(--text-muted)',
                border: '1px dashed var(--border-subtle)',
                borderRadius: 10,
                fontSize: 12,
              }}
            >
              No matching decision traces yet — fire any trigger or step through the Day Timeline above!
            </div>
          ) : (
            filteredDecisions.map((tr) => {
              const cardClass =
                tr.decision === 'PRESENTED'
                  ? 'presented'
                  : tr.decision === 'QUEUED'
                    ? 'queued'
                    : 'suppressed';
              return (
                <div key={tr.decisionId} className={`decision-card ${cardClass}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span
                          className={`pill-badge ${
                            tr.decision === 'PRESENTED'
                              ? 'green'
                              : tr.decision === 'QUEUED'
                                ? 'amber'
                                : 'gray'
                          }`}
                        >
                          {tr.decision}
                        </span>
                        <span className="pill-badge cyan">{tr.family}</span>
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                          {tr.situation}
                          {tr.placeLabel ? ` · ${tr.placeLabel}` : ''}
                        </span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4 }}>
                        {tr.headline}{' '}
                        <span style={{ fontWeight: 400, color: 'var(--text-secondary)', fontSize: 12 }}>
                          — {tr.detail}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setSelectedFamily(tr.family)}
                      title="Inspect this family's 24-dim weights"
                    >
                      Inspect {tr.family}
                    </button>
                  </div>

                  {/* Exact mathematical telemetry */}
                  <div className="decision-meta-row">
                    <span>reason={tr.reasonCode}</span>
                    <span>·</span>
                    <span>I(t)={tr.interruptibilityScore.toFixed(2)}</span>
                    <span>·</span>
                    <span>
                      score={tr.banditScore.toFixed(2)} (thr {tr.threshold.toFixed(2)})
                    </span>
                    <span>·</span>
                    <span>
                      UCB={tr.ucbMean.toFixed(2)}+{tr.ucbBonus.toFixed(2)}
                    </span>
                    <span>·</span>
                    <span>TS={(tr.tsProb * 100).toFixed(0)}%</span>
                    {tr.outcome && (
                      <span className="pill-badge green" style={{ marginLeft: 'auto' }}>
                        {tr.outcome}
                      </span>
                    )}
                  </div>

                  {/* Interactive Per-Person Training Controls */}
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn btn-xs ${tr.explicitRating === 'up' ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setSelectedFamily(tr.family);
                        onRateDecision(tr.decisionId, 'up');
                      }}
                    >
                      {tr.decision === 'SUPPRESSED' ? '👍 Counterfactual Show' : '👍 Good'}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-xs ${tr.explicitRating === 'down' ? 'btn-danger' : ''}`}
                      onClick={() => {
                        setSelectedFamily(tr.family);
                        onRateDecision(tr.decisionId, 'down');
                      }}
                    >
                      👎 Less
                    </button>
                    {(tr.explicitRating || tr.outcome) && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          setSelectedFamily(tr.family);
                          onUndoRating(tr.decisionId);
                        }}
                        title="EC-44 Reversible Undo via bounded history ring buffer"
                      >
                        ↺ Undo
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-xs btn-amber"
                      onClick={() => onPinNeverRule(tr.decisionId)}
                    >
                      ⛔ Never in {tr.situation}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Live 24-Dim D-LinUCB + Logistic TS Weights & Policy Rules */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="glass-panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <span>24-Dim D-LinUCB + Logistic TS Weights</span>
              <span className="tag">{selectedFamily}</span>
            </h3>
            <button
              type="button"
              className="btn btn-xs btn-amber"
              onClick={onSimulate24hDecay}
              title="Simulate 04:00 daily passive decay (gamma=0.95); frozen during Travel Mode EC-41"
            >
              Simulate 24h Decay (EC-45)
            </button>
          </div>

          {/* Family Selector Pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
            {ALL_CARD_FAMILIES.map((fam) => (
              <button
                key={fam}
                type="button"
                className={`scene-pill ${selectedFamily === fam ? 'active' : ''}`}
                onClick={() => setSelectedFamily(fam)}
              >
                {fam}
              </button>
            ))}
          </div>

          {/* Family Telemetry Strip */}
          {famSummary && (
            <div
              className="mono"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                padding: '7px 10px',
                borderRadius: 8,
                background: 'rgba(0,0,0,0.28)',
                border: '1px solid var(--border-subtle)',
                fontSize: 10.5,
                marginBottom: 10,
                color: 'var(--text-secondary)',
              }}
            >
              <span>
                thr: <strong style={{ color: 'var(--text-primary)' }}>{famSummary.threshold.toFixed(3)}</strong>
              </span>
              <span>
                dwellOffset: <strong style={{ color: 'var(--cyan-accent)' }}>{famSummary.dwellOffsetSec >= 0 ? '+' : ''}{famSummary.dwellOffsetSec}s</strong>
              </span>
              <span>
                updates: <strong style={{ color: 'var(--g2-phosphor)' }}>{famSummary.interactions}</strong>
              </span>
              <span>
                dismissEMA: <strong>{(famSummary.dismissRateEma * 100).toFixed(1)}%</strong>
              </span>
            </div>
          )}

          {/* 24-Dim Diverging Weight Bars */}
          <div className="weight-list">
            {FEATURE_NAMES.map((feat, idx) => {
              const w = weights[idx] ?? 0;
              const pct = Math.min(50, (Math.abs(w) / maxAbsWeight) * 50);
              const isPos = w >= 0;
              const isHighlighted = CONTEXT_HIGHLIGHT_DIMS.has(feat);
              return (
                <div key={feat} className={`weight-row ${isHighlighted ? 'highlight' : ''}`}>
                  <span
                    style={{
                      color: isHighlighted ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontWeight: isHighlighted ? 600 : 400,
                    }}
                  >
                    [{String(idx).padStart(2, '0')}] {feat}
                  </span>
                  <div className="diverging-track">
                    <div className="diverging-center" />
                    {Math.abs(w) > 0.005 && (
                      <div
                        className={`diverging-bar ${isPos ? 'pos' : 'neg'}`}
                        style={{ width: `${pct}%` }}
                      />
                    )}
                  </div>
                  <span
                    style={{
                      textAlign: 'right',
                      color: w > 0.05 ? 'var(--g2-phosphor)' : w < -0.05 ? 'var(--red-accent)' : 'var(--text-muted)',
                    }}
                  >
                    {w >= 0 ? '+' : ''}
                    {w.toFixed(2)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Deterministic Policy Rules Manager */}
        <div className="glass-panel">
          <div className="panel-header" style={{ marginBottom: 10 }}>
            <h3 className="panel-title">
              <span>Deterministic Policy Rules</span>
              <span className="tag">{snapshot.rules.length} ACTIVE</span>
            </h3>
          </div>

          <form
            onSubmit={handleAddRule}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}
          >
            <select
              className="dark-select"
              value={newRuleEffect}
              onChange={(e) => setNewRuleEffect(e.target.value as 'NEVER' | 'ALWAYS')}
            >
              <option value="NEVER">NEVER</option>
              <option value="ALWAYS">ALWAYS</option>
            </select>
            <select
              className="dark-select"
              value={newRuleFamily}
              onChange={(e) => setNewRuleFamily(e.target.value as CardFamily | 'ALL')}
            >
              <option value="ALL">ALL FAMILIES</option>
              {ALL_CARD_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <select
              className="dark-select"
              value={newRuleSituation}
              onChange={(e) => setNewRuleSituation(e.target.value as SituationState | 'ANY')}
            >
              <option value="ANY">ANY SITUATION</option>
              {ALL_SITUATIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn-sm btn-primary">
              + Add Rule
            </button>
          </form>

          {snapshot.rules.length === 0 ? (
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              No pinned rules yet. Click “⛔ Never in [Situation]” on any decision trace or add one above.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {snapshot.rules.map((r) => (
                <div key={r.id} className="episode-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span className={`pill-badge ${r.effect === 'NEVER' ? 'red' : 'green'}`}>
                      {r.effect}
                    </span>
                    <span style={{ opacity: r.enabled ? 1 : 0.45 }}>{r.label}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => onTogglePolicyRule(r.id)}
                    >
                      {r.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-danger"
                      onClick={() => onRemovePolicyRule(r.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
