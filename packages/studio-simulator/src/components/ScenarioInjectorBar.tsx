import React from 'react';
import type { ReplayStep } from '@contextos/core';
import type { SimToast } from '../engine/simulatorController';

interface ScenarioInjectorBarProps {
  steps: ReplayStep[];
  activeStepIndex: number;
  autoPlayingDay: boolean;
  latestToast: SimToast | null;
  onRunStep: (index: number) => void;
  onNextStep: () => void;
  onToggleAutoPlay: () => void;
  triggers: {
    newSongWalk: () => void;
    rapidSkipBurst: () => void;
    podcastIgnored: () => void;
    startCommuteWalk: () => void;
    indoorKitchenPacing: () => void;
    crosswalkDefer: () => void;
    externalSync8m: () => void;
    heavyRainOnset: () => void;
    sitAtMacBook: () => void;
    adHocZoomCall: () => void;
    dictateViaG2Mic: () => void;
    flyToTokyo: () => void;
  };
}

export const ScenarioInjectorBar: React.FC<ScenarioInjectorBarProps> = ({
  steps,
  activeStepIndex,
  autoPlayingDay,
  latestToast,
  onRunStep,
  onNextStep,
  onToggleAutoPlay,
  triggers,
}) => {
  return (
    <div className="glass-panel scenario-bar">
      {/* Full-Day Timeline Stepper */}
      <div>
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h2 className="panel-title">
            <span>Full-Day Scenario Timeline</span>
            <span className="tag">buildFullDayScenario · 7 STOPS</span>
          </h2>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={onNextStep}>
              Next Step →
            </button>
            <button
              type="button"
              className={`btn btn-sm ${autoPlayingDay ? 'btn-amber' : ''}`}
              onClick={onToggleAutoPlay}
            >
              {autoPlayingDay ? '■ Pause Day' : '▶ Auto-Play Day'}
            </button>
          </div>
        </div>

        <div className="timeline-stepper">
          {steps.map((step, idx) => (
            <button
              key={step.id}
              type="button"
              className={`timeline-step-btn ${idx === activeStepIndex ? 'active' : ''} ${
                idx < activeStepIndex ? 'done' : ''
              }`}
              onClick={() => onRunStep(idx)}
              title={step.description}
            >
              <span className="step-time">{step.timeLabel}</span>
              <span className="step-name">{step.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Instant Trigger Deck */}
      <div>
        <div className="panel-title" style={{ marginBottom: 8, fontSize: 11 }}>
          <span>Instant Context Event & Edge-Case Trigger Deck</span>
          <span className="tag">LIVE @contextos/core SIGNALS</span>
        </div>

        <div className="trigger-deck">
          <button type="button" className="trigger-btn" onClick={triggers.newSongWalk}>
            ♪ New Song (Walk)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.rapidSkipBurst}>
            ⏭ Rapid Skip Burst (EC-01)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.podcastIgnored}>
            🎙 Podcast (EC-03 Ignored)
          </button>
          <button type="button" className="trigger-btn" onClick={triggers.startCommuteWalk}>
            🚶 Start Commute Walk
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.indoorKitchenPacing}>
            🏠 Indoor Kitchen Pacing (EC-11 Ignored)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.crosswalkDefer}>
            🚦 Crosswalk Scan (EC-17 Defer)
          </button>
          <button type="button" className="trigger-btn" onClick={triggers.externalSync8m}>
            📅 External Sync in 8m
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.heavyRainOnset}>
            🌧 Heavy Rain Onset (EC-16)
          </button>
          <button type="button" className="trigger-btn" onClick={triggers.sitAtMacBook}>
            💻 Sit at MacBook (Continuity)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.adHocZoomCall}>
            📞 Ad-Hoc Zoom Call (EC-51)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.dictateViaG2Mic}>
            🎤 Dictate via G2 Mic → Mac (EC-56)
          </button>
          <button type="button" className="trigger-btn ec-badge" onClick={triggers.flyToTokyo}>
            ✈️ Fly to Tokyo (EC-41 Travel Mode)
          </button>
        </div>
      </div>

      {/* Live Engine Decision / Event Ticker */}
      {latestToast && (
        <div className="toast-ticker">
          <span className={`toast-tag ${latestToast.kind}`}>
            {latestToast.kind.toUpperCase()}
          </span>
          <strong style={{ color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
            {latestToast.title}
          </strong>
          <span
            style={{
              color: 'var(--text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            — {latestToast.detail}
          </span>
        </div>
      )}
    </div>
  );
};
