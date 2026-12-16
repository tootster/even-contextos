import React from 'react';
import type { HardwareSwitches } from '../engine/simulatorController';

interface RingHardwarePadProps {
  switches: HardwareSwitches;
  ringPulsing: boolean;
  lastGestureNote: string | null;
  contextMenuOpen: boolean;
  onGesture: (
    type: 'CLICK' | 'DOUBLE_CLICK' | 'SCROLL_UP' | 'SCROLL_DOWN' | 'LONG_PRESS',
    source?: 'ring' | 'glasses_r',
  ) => void;
  onUpdateSwitch: <K extends keyof HardwareSwitches>(key: K, value: HardwareSwitches[K]) => void;
}

export const RingHardwarePad: React.FC<RingHardwarePadProps> = ({
  switches,
  ringPulsing,
  lastGestureNote,
  contextMenuOpen,
  onGesture,
  onUpdateSwitch,
}) => {
  return (
    <div className="glass-panel hardware-pad">
      <div>
        <div className="panel-header">
          <h2 className="panel-title">
            <span>Even R1 Ring & G2 Temple</span>
            <span className="tag">{switches.ringConnected ? 'R1 BLE' : 'TEMPLE FALLBACK'}</span>
          </h2>
          <button
            type="button"
            className={`btn btn-xs ${switches.ringConnected ? 'btn-primary' : ''}`}
            onClick={() => onUpdateSwitch('ringConnected', !switches.ringConnected)}
            title="Test EC-39 automatic Ring tap -> Temple tap hint fallback"
          >
            R1: {switches.ringConnected ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Interactive Sculptural Even R1 Ring */}
        <div className="ring-stage">
          <div
            className={`r1-ring-shell ${ringPulsing ? 'pulsing' : ''} ${
              !switches.ringConnected ? 'disconnected' : ''
            }`}
          >
            <button
              type="button"
              className="r1-ring-btn top"
              onClick={() => onGesture('SCROLL_UP')}
              title="Ring Scroll Up (ArrowUp)"
            >
              ▲
            </button>
            <button
              type="button"
              className="r1-inner-hole"
              onClick={() => onGesture('CLICK')}
              title="Ring Tap Primary CTA (Space)"
            >
              <span>TAP</span>
              <span style={{ fontSize: 8.5, opacity: 0.72 }}>SPACE</span>
            </button>
            <button
              type="button"
              className="r1-ring-btn bottom"
              onClick={() => onGesture('SCROLL_DOWN')}
              title="Ring Scroll Down (ArrowDown)"
            >
              ▼
            </button>
          </div>

          <div className="ring-controls-stack">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onGesture('CLICK')}
              title="Execute Primary CTA (Space)"
            >
              Ring Tap <span className="kbd">Space</span>
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onGesture('DOUBLE_CLICK')}
              title="Dismiss card (<1.2s = Instant Annoyance -0.8)"
            >
              2× Dismiss <span className="kbd">D</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onGesture('SCROLL_DOWN')}
              title="Extend +5.5s & reveal [+ Good | - Less | Mute]"
            >
              Scroll Rail <span className="kbd">↑↓</span>
            </button>
            <button
              type="button"
              className={`btn ${contextMenuOpen ? 'btn-primary' : ''}`}
              onClick={() => onGesture('LONG_PRESS')}
              title="Toggle Native G2 Contextual Menu"
            >
              Long-Press <span className="kbd">L</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ gridColumn: '1 / -1' }}
              onClick={() => onGesture('CLICK', 'glasses_r')}
            >
              G2 Right Temple Tap · Last: {lastGestureNote ?? 'READY'}
            </button>
          </div>
        </div>
      </div>

      {/* Live Wear, Native-App & Safety Veto Switches */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="panel-title" style={{ fontSize: 11 }}>
          <span>Live Hardware & Safety Vetoes</span>
        </div>

        <div className="switch-grid">
          <button
            type="button"
            className={`veto-switch ${!switches.isWearing ? 'active-danger' : 'active-green'}`}
            onClick={() => onUpdateSwitch('isWearing', !switches.isWearing)}
          >
            <span>{switches.isWearing ? 'Take Off Glasses' : 'Glasses OFF (EC-30)'}</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.isWearing ? 'WORN' : 'VETO'}
            </span>
          </button>

          <button
            type="button"
            className={`veto-switch ${switches.nativeG2AppActive ? 'active-amber' : ''}`}
            onClick={() => onUpdateSwitch('nativeG2AppActive', !switches.nativeG2AppActive)}
          >
            <span>Open Native Teleprompt</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.nativeG2AppActive ? 'ACTIVE' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            className={`veto-switch ${switches.crossingStreet ? 'active-danger' : ''}`}
            onClick={() => onUpdateSwitch('crossingStreet', !switches.crossingStreet)}
          >
            <span>Crossing Street</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.crossingStreet ? 'DEFER' : 'SAFE'}
            </span>
          </button>

          <button
            type="button"
            className={`veto-switch ${switches.coworkerTalking ? 'active-danger' : ''}`}
            onClick={() => onUpdateSwitch('coworkerTalking', !switches.coworkerTalking)}
          >
            <span>Coworker Talking</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.coworkerTalking ? 'SILENT' : 'QUIET'}
            </span>
          </button>

          <button
            type="button"
            className={`veto-switch ${switches.carPlayDriving ? 'active-danger' : ''}`}
            onClick={() => onUpdateSwitch('carPlayDriving', !switches.carPlayDriving)}
          >
            <span>CarPlay Driving</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.carPlayDriving ? 'LOCK' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            className={`veto-switch ${switches.phoneScreenActive ? 'active-amber' : ''}`}
            onClick={() => onUpdateSwitch('phoneScreenActive', !switches.phoneScreenActive)}
          >
            <span>Phone Unlocked</span>
            <span className="mono" style={{ fontSize: 10 }}>
              {switches.phoneScreenActive ? 'EC-09' : 'LOCKED'}
            </span>
          </button>
        </div>

        {/* Battery Level Control (tests EC-31 <15% Power Saver & <=5% Critical P0) */}
        <div className="battery-bar-row">
          <span style={{ color: 'var(--text-secondary)' }}>G2 BATT</span>
          <input
            type="range"
            min={3}
            max={100}
            value={switches.glassesBatteryPct}
            onChange={(e) => onUpdateSwitch('glassesBatteryPct', Number(e.target.value))}
          />
          <strong
            style={{
              minWidth: 34,
              textAlign: 'right',
              color:
                switches.glassesBatteryPct <= 5
                  ? 'var(--red-accent)'
                  : switches.glassesBatteryPct < 15
                    ? 'var(--amber-accent)'
                    : 'var(--g2-phosphor)',
            }}
          >
            {switches.glassesBatteryPct}%
          </strong>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => onUpdateSwitch('glassesBatteryPct', 12)}
            title="Test EC-31 Low Battery Power Saver"
          >
            12%
          </button>
          <button
            type="button"
            className="btn btn-xs btn-danger"
            onClick={() => onUpdateSwitch('glassesBatteryPct', 4)}
            title="Test EC-31 Critical P0 Battery Alert"
          >
            4%
          </button>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => onUpdateSwitch('glassesBatteryPct', 96)}
          >
            96%
          </button>
        </div>
      </div>
    </div>
  );
};
