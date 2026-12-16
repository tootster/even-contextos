import React from 'react';
import type { HostRecord, MicHandoffStatus, WorldState } from '@contextos/core';
import type {
  BeamformerFrame,
  CommittedDictation,
  HardwareSwitches,
  RelayState,
} from '../engine/simulatorController';

interface ContinuityPanelProps {
  worldState: WorldState;
  micStatus: MicHandoffStatus;
  switches: HardwareSwitches;
  relay: RelayState;
  activeHosts: HostRecord[];
  activeMediaSourceMode: 'iphone_airpods' | 'mac_spotify' | 'homepod_unattended';
  multiHostSecondPcActive: boolean;
  macScreenLocked: boolean;
  beamformerFrames: BeamformerFrame[];
  macDraftBuffer: string;
  committedDictations: CommittedDictation[];
  onSetMediaMode: (mode: 'iphone_airpods' | 'mac_spotify' | 'homepod_unattended') => void;
  onToggleMacLock: () => void;
  onToggleSecondPc: () => void;
  onStartMicManual: () => void;
  onStartMicAutoScript: () => void;
  onInjectSelfSpeech: () => void;
  onInjectCoworkerSpeech: () => void;
  onCommitMic: () => void;
  onCancelMic: () => void;
  onTakeOffGlassesMidSentence: () => void;
  onToggleRelay: () => void;
}

export const ContinuityPanel: React.FC<ContinuityPanelProps> = ({
  worldState,
  micStatus,
  switches,
  relay,
  activeHosts,
  activeMediaSourceMode,
  multiHostSecondPcActive,
  macScreenLocked,
  beamformerFrames,
  macDraftBuffer,
  committedDictations,
  onSetMediaMode,
  onToggleMacLock,
  onToggleSecondPc,
  onStartMicManual,
  onStartMicAutoScript,
  onInjectSelfSpeech,
  onInjectCoworkerSpeech,
  onCommitMic,
  onCancelMic,
  onTakeOffGlassesMidSentence,
  onToggleRelay,
}) => {
  const { continuity, media } = worldState;
  const isMicActive = micStatus.state !== 'IDLE';
  const deskOnline = continuity.atDeskActive || activeHosts.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Live Device Topology Diagram */}
      <div className="glass-panel">
        <div className="panel-header">
          <h3 className="panel-title">
            <span>Cross-Device Continuity Topology</span>
            <span className="tag">PRIMARY: {continuity.primarySurface}</span>
          </h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className={`pill-badge ${relay.status === 'connected' ? 'green' : 'gray'}`}>
              Relay: {relay.status.toUpperCase()}
            </span>
            <button type="button" className="btn btn-xs" onClick={onToggleRelay}>
              {relay.status === 'connected' ? 'Disconnect WS' : `Connect ${relay.url}`}
            </button>
          </div>
        </div>

        <svg
          viewBox="0 0 980 175"
          style={{ width: '100%', height: 'auto', display: 'block', background: 'rgba(0,0,0,0.24)', borderRadius: 12, border: '1px solid var(--border-subtle)' }}
        >
          {/* Connection lines */}
          <line
            x1="215"
            y1="86"
            x2="310"
            y2="86"
            stroke={switches.isWearing ? '#00ff88' : '#475569'}
            strokeWidth={isMicActive ? 3.5 : 2}
            strokeDasharray={isMicActive ? '7 4' : undefined}
          />
          <line
            x1="490"
            y1="86"
            x2="570"
            y2="86"
            stroke={relay.status === 'connected' || deskOnline ? '#38bdf8' : '#475569'}
            strokeWidth={isMicActive ? 3.5 : 2}
            strokeDasharray={isMicActive ? '7 4' : undefined}
          />
          <line
            x1="710"
            y1="86"
            x2="780"
            y2="86"
            stroke={deskOnline ? '#00ff88' : '#475569'}
            strokeWidth={isMicActive || continuity.atDeskActive ? 3.5 : 2}
            strokeDasharray={isMicActive ? '7 4' : undefined}
          />

          {/* Link labels */}
          <text x="262" y="75" textAnchor="middle" fill="#8ea1b2" fontSize="10" fontFamily="JetBrains Mono, monospace">
            {isMicActive ? 'BLE 16kHz PCM' : 'BLE GATT'}
          </text>
          <text x="530" y="75" textAnchor="middle" fill="#8ea1b2" fontSize="10" fontFamily="JetBrains Mono, monospace">
            {relay.status === 'connected' ? 'WS LIVE' : 'LOCAL BUS'}
          </text>
          <text x="745" y="75" textAnchor="middle" fill="#8ea1b2" fontSize="10" fontFamily="JetBrains Mono, monospace">
            {isMicActive ? 'ASR STREAM' : 'HEARTBEAT'}
          </text>

          {/* Node 1: Even G2 + R1 Ring */}
          <g transform="translate(24, 28)">
            <rect
              width="190"
              height="116"
              rx="12"
              fill={switches.isWearing ? 'rgba(0,255,136,0.08)' : 'rgba(255,77,109,0.08)'}
              stroke={switches.isWearing ? '#00ff88' : '#ff4d6d'}
              strokeWidth="1.5"
            />
            <text x="14" y="26" fill="#00ff88" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
              EVEN G2 + R1 RING
            </text>
            <text x="14" y="48" fill="#e8f1f5" fontSize="11.5" fontFamily="Inter, sans-serif">
              {switches.isWearing ? 'Worn · Waveguide Ready' : 'Taken Off (Veto)'}
            </text>
            <text x="14" y="68" fill="#8ea1b2" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              Batt {switches.glassesBatteryPct}% · R1 {switches.ringConnected ? '88%' : 'OFF'}
            </text>
            <text x="14" y="92" fill={isMicActive ? '#00ff88' : '#586a7a'} fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              4-Mic: {isMicActive ? 'ACTIVE STREAM' : 'CLOSED (0 mW)'}
            </text>
          </g>

          {/* Node 2: iPhone 26 Companion */}
          <g transform="translate(310, 28)">
            <rect
              width="180"
              height="116"
              rx="12"
              fill="rgba(56,189,248,0.07)"
              stroke={continuity.primarySurface === 'IPHONE' ? '#38bdf8' : 'rgba(148,178,198,0.3)'}
              strokeWidth="1.5"
            />
            <text x="14" y="26" fill="#38bdf8" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
              iPHONE 26 COMPANION
            </text>
            <text x="14" y="48" fill="#e8f1f5" fontSize="11.5" fontFamily="Inter, sans-serif">
              ContextOS Brain + ASR
            </text>
            <text x="14" y="68" fill="#8ea1b2" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              AirPods: {media.earbudsWorn ? 'WORN' : 'OFF'}
            </text>
            <text x="14" y="92" fill="#8ea1b2" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              Screen: {switches.phoneScreenActive ? 'UNLOCKED' : 'POCKET'}
            </text>
          </g>

          {/* Node 3: Relay */}
          <g transform="translate(570, 38)">
            <rect
              width="140"
              height="96"
              rx="12"
              fill="rgba(167,139,250,0.08)"
              stroke={relay.status === 'connected' ? '#00ff88' : 'rgba(167,139,250,0.45)'}
              strokeWidth="1.5"
            />
            <text x="70" y="30" textAnchor="middle" fill="#a78bfa" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
              LAN RELAY
            </text>
            <text x="70" y="52" textAnchor="middle" fill="#e8f1f5" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              :8787/ws
            </text>
            <text x="70" y="76" textAnchor="middle" fill="#8ea1b2" fontSize="10" fontFamily="JetBrains Mono, monospace">
              {relay.status === 'connected' ? 'CONNECTED' : 'IN-BROWSER'}
            </text>
          </g>

          {/* Node 4: MacBook Pro / Desktop Host */}
          <g transform="translate(780, 28)">
            <rect
              width="176"
              height="116"
              rx="12"
              fill={continuity.atDeskActive ? 'rgba(0,255,136,0.09)' : 'rgba(255,255,255,0.025)'}
              stroke={continuity.desktopCallActive ? '#ff4d6d' : continuity.atDeskActive ? '#00ff88' : 'rgba(148,178,198,0.28)'}
              strokeWidth="1.5"
            />
            <text x="14" y="26" fill={continuity.atDeskActive ? '#00ff88' : '#8ea1b2'} fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
              {continuity.activeHostName?.toUpperCase() ?? 'MACBOOK PRO'}
            </text>
            <text x="14" y="48" fill="#e8f1f5" fontSize="11.5" fontFamily="Inter, sans-serif">
              {continuity.desktopCallActive
                ? 'Active Call (EC-51)'
                : continuity.atDeskActive
                  ? `AT_DESK · ${continuity.desktopAppCategory ?? 'active'}`
                  : macScreenLocked
                    ? 'Screen Locked (EC-50)'
                    : 'Away / Standby'}
            </text>
            <text x="14" y="68" fill="#8ea1b2" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              Hosts online: {activeHosts.length}
            </text>
            <text x="14" y="92" fill={continuity.activeMediaOwner.kind === 'mac' ? '#00ff88' : '#586a7a'} fontSize="10.5" fontFamily="JetBrains Mono, monospace">
              Media: {continuity.activeMediaOwner.kind === 'mac' ? 'OWNS AUDIO' : 'IDLE'}
            </text>
          </g>
        </svg>
      </div>

      {/* Bottom Split: Active Media Owner Arbiter | Live G2 Mic -> MacBook Handoff Tester */}
      <div className="two-col">
        {/* Active Media Owner & Multi-Host Desk Arbiter */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3 className="panel-title">
              <span>Active Media Owner & Multi-Host Arbiter</span>
              <span className="tag">EC-07 / EC-49 / EC-53</span>
            </h3>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 11,
              background: 'rgba(0,0,0,0.3)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                WINNING MEDIA OWNER
              </span>
              <span className={`pill-badge ${continuity.activeMediaOwner.kind === 'none' ? 'red' : 'green'}`}>
                {continuity.activeMediaOwner.kind.toUpperCase()} ({Math.round(continuity.activeMediaOwner.confidence * 100)}%)
              </span>
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>
              {media.title ? `${media.title} — ${media.artist ?? ''}` : 'No active music stream'}
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
              Device: {continuity.activeMediaOwner.deviceId ?? 'none'} · Control Endpoint:{' '}
              {continuity.activeMediaOwner.controlEndpoint ?? 'suppressed'}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${activeMediaSourceMode === 'iphone_airpods' ? 'btn-primary' : ''}`}
              onClick={() => onSetMediaMode('iphone_airpods')}
            >
              Play on iPhone AirPods
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeMediaSourceMode === 'mac_spotify' ? 'btn-primary' : ''}`}
              onClick={() => onSetMediaMode('mac_spotify')}
            >
              Play on MacBook Pro (EC-49)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeMediaSourceMode === 'homepod_unattended' ? 'btn-danger' : ''}`}
              onClick={() => onSetMediaMode('homepod_unattended')}
            >
              Unattended HomePod (EC-07)
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="panel-title" style={{ fontSize: 11 }}>
                Desktop Host Presence Records ({activeHosts.length})
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-xs" onClick={onToggleMacLock}>
                  {macScreenLocked ? 'Unlock Mac' : 'Lock Mac (EC-50)'}
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${multiHostSecondPcActive ? 'btn-primary' : ''}`}
                  onClick={onToggleSecondPc}
                >
                  {multiHostSecondPcActive ? 'Disconnect 2nd PC' : '+ Add 2nd PC Host (EC-53)'}
                </button>
              </div>
            </div>

            {activeHosts.length === 0 ? (
              <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                No desktop host heartbeats active. Click “Sit at MacBook (Continuity)” above to test AT_DESK handoff.
              </div>
            ) : (
              activeHosts.map((h) => (
                <div key={h.hostId} className="episode-row">
                  <div>
                    <strong>{h.hostName}</strong>{' '}
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      ({h.os} · {h.presence.frontmostApp ?? h.presence.appCategory})
                    </span>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      idle {h.presence.hidIdleSec}s · locked={String(h.presence.screenLocked)} · mic={String(h.presence.micInUse)}
                    </div>
                  </div>
                  <span className={`pill-badge ${continuity.activeHostId === h.hostId ? 'green' : 'gray'}`}>
                    score {h.deskScore.toFixed(2)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Interactive Glasses -> MacBook Mic Handoff Tester (EC-54, EC-55, EC-56) */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3 className="panel-title">
              <span>G2 4-Mic → MacBook Live Handoff</span>
              <span className="tag">{micStatus.state}</span>
            </h3>
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
              self:{micStatus.acceptedSelfFrames} · dropped:{micStatus.droppedOtherFrames}
            </span>
          </div>

          {/* Interactive Test Controls */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {!isMicActive ? (
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={onStartMicManual}>
                  🎤 Dictate via G2 Mic
                </button>
                <button type="button" className="btn btn-sm" onClick={onStartMicAutoScript}>
                  ▶ Auto-Demo (Self + Coworker EC-56)
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={onInjectSelfSpeech}>
                  + User Speech (self)
                </button>
                <button type="button" className="btn btn-sm btn-amber" onClick={onInjectCoworkerSpeech}>
                  + Coworker Speech (other · EC-56)
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={onTakeOffGlassesMidSentence}>
                  Take Off Glasses Mid-Sentence (EC-55)
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={onCommitMic}>
                  ✓ Commit
                </button>
                <button type="button" className="btn btn-sm" onClick={onCancelMic}>
                  Cancel
                </button>
              </>
            )}
          </div>

          {micStatus.noisyWarning && (
            <div className="pill-badge amber" style={{ width: 'fit-content' }}>
              NOISY ROOM WARNING: &gt;60% ambient coworker frames rejected (EC-56)
            </div>
          )}

          {micStatus.lastError && !isMicActive && (
            <div className="pill-badge red" style={{ width: 'fit-content' }}>
              LAST ABORT: {micStatus.lastError} (BLE mic cleanly closed)
            </div>
          )}

          {/* Beamformer Frame Rejection Visualizer */}
          {beamformerFrames.length > 0 && (
            <div className="beamformer-strip">
              {beamformerFrames.slice(0, 10).map((f) => (
                <span key={f.id} className={`bf-frame ${f.role === 'self' ? 'self' : 'other'}`}>
                  {f.role === 'self' ? '✓ SELF' : '✕ OTHER'}: {f.label.slice(0, 26)}
                </span>
              ))}
            </div>
          )}

          {/* Mock MacBook Pro Focused Cursor / Clipboard Sink */}
          <div className="mac-editor-mock">
            <div className="mac-editor-chrome">
              <div className="traffic-lights">
                <span className="tl-dot" style={{ background: '#ff5f56' }} />
                <span className="tl-dot" style={{ background: '#ffbd2e' }} />
                <span className="tl-dot" style={{ background: '#27c93f' }} />
              </div>
              <span>MacBook Pro — Cursor / Focused Notes Sink</span>
              <span style={{ color: isMicActive ? 'var(--g2-phosphor)' : 'var(--text-muted)' }}>
                {isMicActive ? '● RECEIVING G2 MIC' : 'IDLE'}
              </span>
            </div>
            <div className="mac-editor-body">
              {isMicActive ? (
                <div>
                  <span style={{ color: 'var(--g2-phosphor)' }}>
                    {macDraftBuffer || 'Waiting for speakerRole="self" speech frames…'}
                  </span>
                  <span className="caret-blink" />
                </div>
              ) : committedDictations.length === 0 ? (
                <div style={{ color: 'var(--text-muted)' }}>
                  // Click “Dictate via G2 Mic” above to stream clean beamformed dictation from Even G2 into this MacBook editor. Coworker frames (speakerRole=&apos;other&apos;) are dropped before ASR commit!
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {committedDictations.slice(0, 4).map((d) => (
                    <div
                      key={d.id}
                      style={{
                        paddingBottom: 7,
                        borderBottom: '1px solid rgba(148,178,198,0.1)',
                      }}
                    >
                      <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 2 }}>
                        <span
                          className={`pill-badge ${d.status === 'COMMITTED' ? 'green' : 'amber'}`}
                          style={{ marginRight: 6 }}
                        >
                          {d.status}
                        </span>
                        self:{d.acceptedSelfFrames} · coworker dropped:{d.droppedOtherFrames}
                      </div>
                      <div>{d.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
