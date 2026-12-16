import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BanditTrainerPanel } from './components/BanditTrainerPanel';
import { ContinuityPanel } from './components/ContinuityPanel';
import { DayMapPanel } from './components/DayMapPanel';
import { EvalPipelinePanel } from './components/EvalPipelinePanel';
import { OpticalG2Lens } from './components/OpticalG2Lens';
import { RingHardwarePad } from './components/RingHardwarePad';
import { ScenarioInjectorBar } from './components/ScenarioInjectorBar';
import { StudioSimulatorController } from './engine/simulatorController';

type MissionTab = 'day_map' | 'bandit' | 'continuity' | 'evals';

function formatClock(ms: number): string {
  const d = new Date(ms);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${days[d.getDay()]} ${hh}:${mm}:${ss}`;
}

export const App: React.FC = () => {
  const controllerRef = useRef<StudioSimulatorController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new StudioSimulatorController();
  }
  const ctrl = controllerRef.current;

  const state = useSyncExternalStore(
    (cb) => ctrl.subscribe(cb),
    () => ctrl.getState(),
  );

  const [activeTab, setActiveTab] = useState<MissionTab>('day_map');

  useEffect(() => {
    ctrl.start();
    return () => {
      ctrl.destroy();
    };
  }, [ctrl]);

  // Global physical Even R1 Ring keyboard shortcuts: Space, D, ArrowUp/Down, L, 1..4
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        ctrl.triggerHardwareGesture('CLICK');
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        ctrl.triggerHardwareGesture('DOUBLE_CLICK');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        ctrl.triggerHardwareGesture('SCROLL_UP');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        ctrl.triggerHardwareGesture('SCROLL_DOWN');
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        ctrl.triggerHardwareGesture('LONG_PRESS');
      } else if (ctrl.getState().contextMenuOpen && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        ctrl.selectContextMenuItem(Number(e.key));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ctrl]);

  const ws = state.snapshot.worldState;
  const ringPulsing = Date.now() - state.ringPulseAtMs < 350;

  return (
    <div className="studio-shell">
      {/* Top Aerospace Telemetry Bar */}
      <header className="studio-topbar">
        <div className="brand-group">
          <div className="brand-mark">G2</div>
          <div className="brand-title">
            <h1>
              Even ContextOS Studio
              <span className="pill-badge green">LIVE IN-BROWSER ENGINE</span>
            </h1>
            <span className="brand-subtitle">
              Waveguide Optical HUD (576×288) · 14-State HSMM · 24-Dim D-LinUCB/TS · Continuity · 5-Stage Evals
            </span>
          </div>
        </div>

        <div className="topbar-controls">
          <span
            className={`telemetry-pill ${
              ws.hardVetoReason ? 'danger' : ws.isTravelMode ? 'warn' : 'accent'
            }`}
          >
            <span
              className={`status-dot ${
                ws.hardVetoReason ? 'danger' : ws.isTravelMode ? 'warn' : 'live'
              }`}
            />
            {ws.dominantSituation}
          </span>

          <span className="telemetry-pill" title="Virtual Simulation Clock">
            <span className={`status-dot ${state.clockRunning ? 'live' : ''}`} />
            {formatClock(state.simNowMs)}
          </span>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => ctrl.toggleClockRunning()}
            title="Pause or resume real-time 10Hz simulation clock"
          >
            {state.clockRunning ? '❚❚ Pause' : '▶ Resume'}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => ctrl.advanceTimeMs(60_000, '+1m')}
            title="Advance virtual clock by 1 minute"
          >
            +1m
          </button>

          <button
            type="button"
            className={`btn btn-sm ${state.relay.status === 'connected' ? 'btn-primary' : ''}`}
            onClick={() => ctrl.toggleRelayConnection()}
            title="Optionally connect to local @contextos/relay WebSocket at ws://localhost:8787/ws"
          >
            <span
              className={`status-dot ${
                state.relay.status === 'connected'
                  ? 'live'
                  : state.relay.status === 'connecting'
                    ? 'warn'
                    : ''
              }`}
            />
            Relay WS
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => ctrl.toggleSound()}
            title="Toggle synthetic R1 Ring haptic beep"
          >
            {state.soundEnabled ? '🔊 Beep' : '🔇 Muted'}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => ctrl.resetWorld(true)}
          >
            ↺ Reset World
          </button>
        </div>
      </header>

      {/* Top Hero: Even G2 Optical Waveguide Lenses + Physical Even R1 Ring Pad */}
      <section className="hero-grid">
        <OpticalG2Lens
          activeCard={state.snapshot.activeCard}
          worldState={ws}
          simNowMs={state.simNowMs}
          scene={state.activeScene}
          manualSceneOverride={state.manualSceneOverride}
          switches={state.switches}
          micStatus={state.micStatus}
          contextMenuOpen={state.contextMenuOpen}
          menuSelectedIdx={state.menuSelectedIdx}
          navRouteLabel={state.navRouteLabel}
          onSelectScene={(scene) => ctrl.setManualScene(scene)}
          onSelectCardItem={(idx) => ctrl.selectActiveCardIndex(idx)}
          onSelectMenuItem={(itemId) => ctrl.selectContextMenuItem(itemId)}
          onCommitMic={() => ctrl.commitMicHandoff()}
          onCancelMic={() => ctrl.cancelMicHandoff()}
        />

        <RingHardwarePad
          switches={state.switches}
          ringPulsing={ringPulsing}
          lastGestureNote={state.lastGestureNote}
          contextMenuOpen={state.contextMenuOpen}
          onGesture={(type, src) => ctrl.triggerHardwareGesture(type, src)}
          onUpdateSwitch={(k, v) => ctrl.updateSwitch(k, v)}
        />
      </section>

      {/* Full-Day Scenario Stepper & 12 Instant Context Event Triggers */}
      <ScenarioInjectorBar
        steps={ctrl.scenarioSteps}
        activeStepIndex={state.activeStepIndex}
        autoPlayingDay={state.autoPlayingDay}
        latestToast={state.toasts[0] ?? null}
        onRunStep={(i) => ctrl.runScenarioStep(i)}
        onNextStep={() => ctrl.nextScenarioStep()}
        onToggleAutoPlay={() => ctrl.toggleAutoPlayDay()}
        triggers={{
          newSongWalk: () => ctrl.triggerNewSongWalk(),
          rapidSkipBurst: () => ctrl.triggerRapidSkipBurst(),
          podcastIgnored: () => ctrl.triggerPodcastIgnored(),
          startCommuteWalk: () => ctrl.triggerStartCommuteWalk(),
          indoorKitchenPacing: () => ctrl.triggerIndoorKitchenPacing(),
          crosswalkDefer: () => ctrl.triggerCrosswalkDefer(),
          externalSync8m: () => ctrl.triggerExternalMeetingIn8m(),
          heavyRainOnset: () => ctrl.triggerHeavyRainOnset(),
          sitAtMacBook: () => ctrl.triggerSitAtMacBook(),
          adHocZoomCall: () => ctrl.triggerAdHocZoomCall(),
          dictateViaG2Mic: () => {
            setActiveTab('continuity');
            ctrl.startMicHandoffDemo(true);
          },
          flyToTokyo: () => ctrl.triggerFlyToTokyo(),
        }}
      />

      {/* Multi-Tab Mission Control */}
      <nav className="tab-nav" aria-label="Mission Control Modules">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'day_map' ? 'active' : ''}`}
          onClick={() => setActiveTab('day_map')}
        >
          <span>1. Behavior & Day Map</span>
          <span className="tab-count">{state.snapshot.episodes.length} ep</span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'bandit' ? 'active' : ''}`}
          onClick={() => setActiveTab('bandit')}
        >
          <span>2. Per-Person Trainer & Bandit Brain</span>
          <span className="tab-count">{state.snapshot.decisions.length}</span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'continuity' ? 'active' : ''}`}
          onClick={() => setActiveTab('continuity')}
        >
          <span>3. Continuity & G2 Mic Handoff</span>
          <span className="tab-count">
            {state.micStatus.state !== 'IDLE' ? 'MIC ON' : ws.continuity.primarySurface.split('_')[0]}
          </span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'evals' ? 'active' : ''}`}
          onClick={() => setActiveTab('evals')}
        >
          <span>4. Live 5-Stage Eval Pipeline</span>
          <span className="tab-count">29 metrics</span>
        </button>
      </nav>

      <main>
        {activeTab === 'day_map' && (
          <DayMapPanel
            snapshot={state.snapshot}
            onCorrectEpisode={(epId, newSit) => ctrl.correctEpisodeLabel(epId, newSit)}
          />
        )}

        {activeTab === 'bandit' && (
          <BanditTrainerPanel
            snapshot={state.snapshot}
            banditWeightsByFamily={state.banditWeightsByFamily}
            onRateDecision={(id, r) => ctrl.rateDecision(id, r)}
            onUndoRating={(id) => ctrl.undoDecisionRating(id)}
            onPinNeverRule={(id) => ctrl.pinNeverRuleForDecision(id)}
            onAddPolicyRule={(rule) => ctrl.addPolicyRule(rule)}
            onTogglePolicyRule={(id) => ctrl.togglePolicyRule(id)}
            onRemovePolicyRule={(id) => ctrl.removePolicyRule(id)}
            onSimulate24hDecay={() => ctrl.simulate24hDailyDecay()}
          />
        )}

        {activeTab === 'continuity' && (
          <ContinuityPanel
            worldState={ws}
            micStatus={state.micStatus}
            switches={state.switches}
            relay={state.relay}
            activeHosts={state.activeHosts}
            activeMediaSourceMode={state.activeMediaSourceMode}
            multiHostSecondPcActive={state.multiHostSecondPcActive}
            macScreenLocked={state.macScreenLocked}
            beamformerFrames={state.beamformerFrames}
            macDraftBuffer={state.macDraftBuffer}
            committedDictations={state.committedDictations}
            onSetMediaMode={(m) => ctrl.setContinuityMediaMode(m)}
            onToggleMacLock={() => ctrl.toggleMacScreenLock()}
            onToggleSecondPc={() => ctrl.toggleSecondPcHost()}
            onStartMicManual={() => ctrl.startMicHandoffDemo(false)}
            onStartMicAutoScript={() => ctrl.startMicHandoffDemo(true)}
            onInjectSelfSpeech={() => ctrl.injectMicUserSpeech()}
            onInjectCoworkerSpeech={() => ctrl.injectMicCoworkerSpeech()}
            onCommitMic={() => ctrl.commitMicHandoff()}
            onCancelMic={() => ctrl.cancelMicHandoff()}
            onTakeOffGlassesMidSentence={() => ctrl.updateSwitch('isWearing', false)}
            onToggleRelay={() => ctrl.toggleRelayConnection()}
          />
        )}

        {activeTab === 'evals' && <EvalPipelinePanel />}
      </main>
    </div>
  );
};

export default App;
