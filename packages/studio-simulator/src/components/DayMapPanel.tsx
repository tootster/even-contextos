import React from 'react';
import { ALL_SITUATIONS } from '@contextos/core';
import type { DayMapSnapshot, SituationState } from '@contextos/core';

interface DayMapPanelProps {
  snapshot: DayMapSnapshot;
  onCorrectEpisode: (episodeId: string, newSituation: SituationState) => void;
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmtDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

export const DayMapPanel: React.FC<DayMapPanelProps> = ({ snapshot, onCorrectEpisode }) => {
  const { worldState, attentionBudget, places, episodes } = snapshot;

  const sortedBeliefs = ALL_SITUATIONS.map((state) => ({
    state,
    prob: worldState.situationBelief[state] ?? 0,
  })).sort((a, b) => b.prob - a.prob);

  const inter = worldState.interruptibilityScore;
  const interPct = Math.round(inter * 100);
  const gaugeRadius = 42;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc * (1 - inter);
  const gaugeColor = worldState.hardVetoReason
    ? '#ff4d6d'
    : inter >= 0.62
      ? '#00ff88'
      : inter >= 0.4
        ? '#f59e0b'
        : '#64748b';

  const shortPct = Math.min(100, (attentionBudget.shortTokens / Math.max(0.01, attentionBudget.shortCap)) * 100);
  const longPct = Math.min(100, (attentionBudget.longTokens / Math.max(0.01, attentionBudget.longCap)) * 100);
  const isColdStart = attentionBudget.longCap < 9.5;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="two-col">
        {/* 14-State HSMM Belief Posterior */}
        <div className="glass-panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <span>14-State Latent Situation HSMM</span>
              <span className="tag">{worldState.dominantSituation}</span>
            </h3>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              conf {(worldState.situationConfidence * 100).toFixed(0)}% · dwell{' '}
              {fmtDuration(worldState.situationDwellMs)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {sortedBeliefs.map(({ state, prob }) => {
              const isDom = state === worldState.dominantSituation;
              return (
                <div key={state} className={`belief-row ${isDom ? 'dominant' : ''}`}>
                  <span className="belief-label">{state}</span>
                  <div className="bar-track">
                    <div
                      className={`bar-fill ${isDom ? '' : 'muted'}`}
                      style={{ width: `${Math.max(1, prob * 100)}%` }}
                    />
                  </div>
                  <span style={{ textAlign: 'right', color: isDom ? 'var(--g2-phosphor)' : 'var(--text-secondary)' }}>
                    {(prob * 100).toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>

          <div
            className="mono"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginTop: 10,
              paddingTop: 8,
              borderTop: '1px solid var(--border-subtle)',
              fontSize: 10.5,
              color: 'var(--text-secondary)',
            }}
          >
            <span>Routine Anomaly: {(worldState.routineAnomalyScore * 100).toFixed(0)}%</span>
            <span>Walk Cadence: {worldState.motion.cadenceStepsPerSec.toFixed(2)} stp/s</span>
            <span>Dist: {worldState.place.walkedDistanceFromAnchorM}m</span>
          </div>
        </div>

        {/* Interruptibility I(t), Breakpoint Boost & Dual Token Buckets */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3 className="panel-title">
              <span>Interruptibility I(t) & Attention Budget</span>
              {isColdStart && <span className="tag">COLD-START 70% (EC-40)</span>}
            </h3>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {attentionBudget.cardsPresentedLastHour} cards/hr
            </span>
          </div>

          <div className="gauge-box">
            <svg width="110" height="110" viewBox="0 0 110 110">
              <circle
                cx="55"
                cy="55"
                r={gaugeRadius}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="9"
              />
              <circle
                cx="55"
                cy="55"
                r={gaugeRadius}
                fill="none"
                stroke={gaugeColor}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={gaugeCirc}
                strokeDashoffset={gaugeOffset}
                transform="rotate(-90 55 55)"
                style={{ transition: 'stroke-dashoffset 0.25s ease, stroke 0.25s ease' }}
              />
              <text
                x="55"
                y="52"
                textAnchor="middle"
                fill={gaugeColor}
                fontSize="20"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {interPct}%
              </text>
              <text
                x="55"
                y="68"
                textAnchor="middle"
                fill="#8ea1b2"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                I(t) SCORE
              </text>
            </svg>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <span className={`pill-badge ${inter >= 0.62 ? 'green' : 'gray'}`}>
                  P2 Ambient ≥ 0.62
                </span>
                <span className={`pill-badge ${inter >= 0.4 ? 'green' : 'amber'}`}>
                  P1 Timely ≥ {worldState.breakpointScore >= 0.4 ? '0.30 (BP)' : '0.40'}
                </span>
                <span className="pill-badge cyan">P0 Safety Always</span>
              </div>

              {worldState.hardVetoReason ? (
                <div className="pill-badge red" style={{ width: 'fit-content' }}>
                  HARD VETO ACTIVE: {worldState.hardVetoReason}
                </div>
              ) : (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  No hard veto · Head: <strong>{worldState.hardware.headState}</strong>
                </div>
              )}

              <div>
                <div
                  className="mono"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 10.5,
                    marginBottom: 4,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>Attelia Breakpoint Boost (+35% max)</span>
                  <span style={{ color: worldState.breakpointScore > 0.2 ? 'var(--cyan-accent)' : undefined }}>
                    {(worldState.breakpointScore * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="bar-track">
                  <div
                    className="bar-fill cyan"
                    style={{ width: `${Math.round(worldState.breakpointScore * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Dual Token Buckets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  marginBottom: 4,
                }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>5-Min Burst Token Bucket (P1=1.0, P2=1.5)</span>
                <strong style={{ color: shortPct < 45 ? 'var(--amber-accent)' : 'var(--g2-phosphor)' }}>
                  {attentionBudget.shortTokens.toFixed(2)} / {attentionBudget.shortCap.toFixed(1)}
                </strong>
              </div>
              <div className="bar-track" style={{ height: 10 }}>
                <div
                  className={`bar-fill ${shortPct < 45 ? 'amber' : ''}`}
                  style={{ width: `${shortPct}%` }}
                />
              </div>
            </div>

            <div>
              <div
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  marginBottom: 4,
                }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>60-Min Serenity Token Bucket</span>
                <strong style={{ color: longPct < 30 ? 'var(--red-accent)' : 'var(--cyan-accent)' }}>
                  {attentionBudget.longTokens.toFixed(2)} / {attentionBudget.longCap.toFixed(1)}
                </strong>
              </div>
              <div className="bar-track" style={{ height: 10 }}>
                <div
                  className={`bar-fill ${longPct < 30 ? 'red' : 'cyan'}`}
                  style={{ width: `${longPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Learned Places + Next-Place Posterior | Chronological Day Episodes */}
      <div className="two-col">
        {/* Learned Places & Next-Place Posterior */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3 className="panel-title">
              <span>Learned Places & Next-Place Posterior</span>
              <span className="tag">{places.length} CLUSTERS</span>
            </h3>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              At: <strong>{worldState.place.currentPlaceLabel ?? 'In Transit / Outdoors'}</strong>
            </span>
          </div>

          <div className="places-grid">
            {places.map((pl) => {
              const isCurrent = worldState.place.currentPlaceId === pl.id;
              const pred = worldState.place.predictedNextPlaces.find((p) => p.placeId === pl.id);
              const bearingPct = pred ? Math.round(((pred.bearingAlignment + 1) / 2) * 100) : 0;
              return (
                <div key={pl.id} className={`place-card ${isCurrent ? 'current' : ''}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong style={{ fontSize: 12.5 }}>{pl.label}</strong>
                    <span className={`pill-badge ${isCurrent ? 'green' : 'gray'}`}>
                      {isCurrent ? 'HERE' : pl.category}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                    {pl.lat.toFixed(4)}, {pl.lon.toFixed(4)} · r={pl.radiusM}m
                  </div>
                  {pred ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 3 }}>
                      <div
                        className="mono"
                        style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10 }}
                      >
                        <span style={{ color: 'var(--g2-phosphor)' }}>
                          Next-Place P={(pred.probability * 100).toFixed(0)}%
                        </span>
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {pred.etaSeconds ? `${Math.max(1, Math.round(pred.etaSeconds / 60))}m ETA` : `${pred.distanceM}m`}
                        </span>
                      </div>
                      <div className="bar-track" style={{ height: 6 }}>
                        <div className="bar-fill" style={{ width: `${Math.round(pred.probability * 100)}%` }} />
                      </div>
                      <div
                        className="mono"
                        style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-secondary)' }}
                      >
                        <span>Bearing cos(θ−μ)</span>
                        <span style={{ color: pred.bearingAlignment > 0.55 ? 'var(--cyan-accent)' : undefined }}>
                          {pred.bearingAlignment.toFixed(2)}
                        </span>
                      </div>
                      <div className="bar-track" style={{ height: 5 }}>
                        <div
                          className={`bar-fill ${pred.bearingAlignment > 0.55 ? 'cyan' : 'muted'}`}
                          style={{ width: `${bearingPct}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                      Wi-Fi sigs: {Object.keys(pl.radioSignatures).length} · visits: {pl.visitCount}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Chronological Day Episodes with 1-click Label Correction */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3 className="panel-title">
              <span>Chronological Day Episode Timeline</span>
              <span className="tag">EC-12 RELABEL</span>
            </h3>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {episodes.length} episodes
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 330, overflowY: 'auto' }}>
            {[...episodes].reverse().map((ep) => (
              <div key={ep.id} className="episode-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span className="mono" style={{ color: 'var(--g2-phosphor)', fontSize: 11 }}>
                      {fmtTime(ep.startMs)}–{fmtTime(ep.endMs)}
                    </span>
                    <strong>{ep.placeLabel ?? 'Mobile / Outdoors'}</strong>
                    {ep.userCorrected && <span className="pill-badge cyan">Corrected ✓</span>}
                  </div>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                    dwell {fmtDuration(ep.endMs - ep.startMs)} · HSMM conf {(ep.confidence * 100).toFixed(0)}%
                  </span>
                </div>

                <select
                  aria-label={`Correct situation for episode ${ep.id}`}
                  className="dark-select"
                  value={ep.situation}
                  onChange={(e) => onCorrectEpisode(ep.id, e.target.value as SituationState)}
                >
                  {ALL_SITUATIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
