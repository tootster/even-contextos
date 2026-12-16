import React, { useState } from 'react';
import type { ActiveCardView, MicHandoffStatus, WorldState } from '@contextos/core';
import type { HardwareSwitches, PovScene } from '../engine/simulatorController';

const SCENES: Array<{ id: PovScene; label: string }> = [
  { id: 'home', label: 'Morning Home' },
  { id: 'street', label: 'City Walk' },
  { id: 'desk', label: 'MacBook Desk' },
  { id: 'meeting', label: 'Conference' },
  { id: 'cafe', label: 'Cafe' },
  { id: 'gym', label: 'Equinox Gym' },
  { id: 'tokyo', label: 'Tokyo Travel' },
];

interface OpticalG2LensProps {
  activeCard: ActiveCardView | null;
  worldState: WorldState;
  simNowMs: number;
  scene: PovScene;
  manualSceneOverride: PovScene | null;
  switches: HardwareSwitches;
  micStatus: MicHandoffStatus;
  contextMenuOpen: boolean;
  menuSelectedIdx: number;
  navRouteLabel: string | null;
  onSelectScene: (scene: PovScene | null) => void;
  onSelectCardItem: (index: number) => void;
  onSelectMenuItem: (itemId: number) => void;
  onCommitMic: () => void;
  onCancelMic: () => void;
}

function PovSceneSvg({
  scene,
  isRaining,
  isCrossing,
}: {
  scene: PovScene;
  isRaining: boolean;
  isCrossing: boolean;
}) {
  return (
    <svg
      viewBox="0 0 576 288"
      preserveAspectRatio="xMidYMid slice"
      style={{ width: '100%', height: '100%', display: 'block' }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="skyHome" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1b2838" />
          <stop offset="48%" stopColor="#2f3f4e" />
          <stop offset="100%" stopColor="#14181e" />
        </linearGradient>
        <linearGradient id="skyStreet" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={isRaining ? '#182430' : '#26425c'} />
          <stop offset="52%" stopColor={isRaining ? '#25323e' : '#4a6b82'} />
          <stop offset="53%" stopColor="#1a2129" />
          <stop offset="100%" stopColor="#0f141a" />
        </linearGradient>
        <linearGradient id="skyDesk" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0e1520" />
          <stop offset="60%" stopColor="#17202c" />
          <stop offset="100%" stopColor="#0c1017" />
        </linearGradient>
        <linearGradient id="skyMeeting" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1c2733" />
          <stop offset="55%" stopColor="#263340" />
          <stop offset="100%" stopColor="#121820" />
        </linearGradient>
        <linearGradient id="skyCafe" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#241c17" />
          <stop offset="55%" stopColor="#3b2b20" />
          <stop offset="100%" stopColor="#15100d" />
        </linearGradient>
        <linearGradient id="skyGym" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#131922" />
          <stop offset="60%" stopColor="#1e2733" />
          <stop offset="100%" stopColor="#0d1117" />
        </linearGradient>
        <linearGradient id="skyTokyo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#090c1a" />
          <stop offset="48%" stopColor="#191636" />
          <stop offset="52%" stopColor="#131221" />
          <stop offset="100%" stopColor="#070911" />
        </linearGradient>
        <radialGradient id="warmSun" cx="76%" cy="24%" r="42%">
          <stop offset="0%" stopColor="#ffdfa8" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#ffdfa8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="cafeGlow" cx="30%" cy="22%" r="36%">
          <stop offset="0%" stopColor="#ffbe73" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffbe73" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="neonPink" cx="22%" cy="32%" r="28%">
          <stop offset="0%" stopColor="#ff2e88" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#ff2e88" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="neonCyan" cx="78%" cy="30%" r="30%">
          <stop offset="0%" stopColor="#00d8ff" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#00d8ff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {scene === 'home' && (
        <>
          <rect width="576" height="288" fill="url(#skyHome)" />
          <rect width="576" height="288" fill="url(#warmSun)" />
          {/* Tall sunlit apartment window */}
          <rect x="290" y="18" width="240" height="175" rx="4" fill="#324658" fillOpacity="0.45" stroke="#8ab0c8" strokeOpacity="0.22" />
          <line x1="410" y1="18" x2="410" y2="193" stroke="#18222c" strokeWidth="5" />
          <line x1="290" y1="106" x2="530" y2="106" stroke="#18222c" strokeWidth="4" />
          {/* Kitchen / morning table foreground */}
          <path d="M0 215 L576 205 L576 288 L0 288 Z" fill="#181c22" />
          <rect x="74" y="176" width="38" height="44" rx="5" fill="#2a313a" stroke="#64748b" strokeOpacity="0.3" />
          <path d="M112 184 Q124 188 124 198 Q124 208 112 210" fill="none" stroke="#64748b" strokeWidth="3" strokeOpacity="0.45" />
          <path d="M88 168 Q83 156 91 148 M97 166 Q103 155 95 145" stroke="#e2e8f0" strokeOpacity="0.25" strokeWidth="2" fill="none" />
          {/* Soft morning plants silhouette */}
          <ellipse cx="44" cy="148" rx="34" ry="52" fill="#162922" fillOpacity="0.65" />
          <ellipse cx="536" cy="166" rx="28" ry="44" fill="#172c24" fillOpacity="0.58" />
        </>
      )}

      {scene === 'street' && (
        <>
          <rect width="576" height="288" fill="url(#skyStreet)" />
          {!isRaining && <rect width="576" height="288" fill="url(#warmSun)" />}
          {/* San Francisco SoMa skyline buildings */}
          <rect x="18" y="34" width="66" height="122" fill="#172330" />
          <rect x="92" y="16" width="54" height="140" fill="#1d2c3c" />
          <rect x="154" y="54" width="44" height="102" fill="#223446" />
          <rect x="206" y="72" width="42" height="84" fill="#273a4d" />
          <rect x="330" y="64" width="48" height="92" fill="#233446" />
          <rect x="386" y="28" width="64" height="128" fill="#1c2a3a" />
          <rect x="460" y="10" width="96" height="146" fill="#15202c" />
          {/* Subtle glowing building windows */}
          <g fill="#a3c4dc" fillOpacity="0.22">
            <rect x="102" y="30" width="8" height="12" />
            <rect x="116" y="30" width="8" height="12" />
            <rect x="102" y="50" width="8" height="12" />
            <rect x="398" y="42" width="10" height="10" />
            <rect x="416" y="42" width="10" height="10" />
            <rect x="476" y="28" width="12" height="14" />
            <rect x="498" y="28" width="12" height="14" />
          </g>
          {/* Sidewalk & street perspective */}
          <polygon points="248,154 328,154 540,288 36,288" fill="#182028" />
          <polygon points="285,154 291,154 298,288 278,288" fill="#f59e0b" fillOpacity="0.22" />
          {/* Crosswalk stripes highlighted when Crossing Street */}
          <g fill={isCrossing ? '#f8fafc' : '#cbd5e1'} fillOpacity={isCrossing ? 0.55 : 0.22}>
            <polygon points="150,210 185,210 170,232 132,232" />
            <polygon points="212,210 248,210 242,232 204,232" />
            <polygon points="272,210 306,210 308,232 270,232" />
            <polygon points="330,210 366,210 374,232 336,232" />
            <polygon points="392,210 428,210 444,232 404,232" />
          </g>
          {/* Trees */}
          <circle cx="88" cy="148" r="32" fill="#173026" fillOpacity="0.72" />
          <circle cx="486" cy="142" r="36" fill="#173026" fillOpacity="0.72" />
        </>
      )}

      {scene === 'desk' && (
        <>
          <rect width="576" height="288" fill="url(#skyDesk)" />
          {/* Studio window glow in background */}
          <rect x="26" y="14" width="180" height="130" rx="4" fill="#25364a" fillOpacity="0.35" />
          <rect x="370" y="14" width="180" height="130" rx="4" fill="#25364a" fillOpacity="0.3" />
          {/* Desk surface */}
          <path d="M0 218 L576 218 L576 288 L0 288 Z" fill="#11161e" />
          {/* MacBook Pro Lid + IDE Screen */}
          <rect x="134" y="42" width="308" height="174" rx="10" fill="#090d13" stroke="#475569" strokeWidth="2.5" strokeOpacity="0.55" />
          <rect x="144" y="52" width="288" height="154" rx="4" fill="#0d1520" />
          {/* Subtle VS Code / Cursor code lines */}
          <g opacity="0.45">
            <rect x="156" y="64" width="44" height="5" rx="2" fill="#38bdf8" />
            <rect x="208" y="64" width="90" height="5" rx="2" fill="#94a3b8" />
            <rect x="166" y="78" width="120" height="4" rx="2" fill="#00ff88" fillOpacity="0.55" />
            <rect x="166" y="88" width="84" height="4" rx="2" fill="#a78bfa" />
            <rect x="166" y="98" width="140" height="4" rx="2" fill="#64748b" />
            <rect x="156" y="114" width="60" height="5" rx="2" fill="#f59e0b" />
            <rect x="166" y="126" width="110" height="4" rx="2" fill="#94a3b8" />
            <rect x="166" y="136" width="76" height="4" rx="2" fill="#38bdf8" />
          </g>
          {/* MacBook Base */}
          <polygon points="108,218 468,218 498,258 78,258" fill="#1e2733" stroke="#475569" strokeOpacity="0.35" />
          {/* Espresso cup */}
          <rect x="492" y="196" width="28" height="30" rx="4" fill="#2c3440" />
        </>
      )}

      {scene === 'meeting' && (
        <>
          <rect width="576" height="288" fill="url(#skyMeeting)" />
          {/* Glass conference wall & big wall screen */}
          <rect x="128" y="24" width="320" height="132" rx="6" fill="#0e1620" stroke="#64748b" strokeOpacity="0.4" strokeWidth="2" />
          {/* Video participant tiles */}
          <rect x="142" y="38" width="138" height="104" rx="4" fill="#1c2a3a" />
          <circle cx="211" cy="76" r="18" fill="#475569" fillOpacity="0.6" />
          <path d="M180 128 Q211 98 242 128" fill="#334155" fillOpacity="0.65" />
          <rect x="294" y="38" width="140" height="104" rx="4" fill="#1d2d3b" />
          <circle cx="364" cy="76" r="18" fill="#64748b" fillOpacity="0.55" />
          <path d="M332 128 Q364 98 396 128" fill="#3b4d61" fillOpacity="0.65" />
          {/* Conference table */}
          <polygon points="88,186 488,186 576,288 0,288" fill="#182029" stroke="#475569" strokeOpacity="0.25" />
        </>
      )}

      {scene === 'cafe' && (
        <>
          <rect width="576" height="288" fill="url(#skyCafe)" />
          <rect width="576" height="288" fill="url(#cafeGlow)" />
          {/* Pendant warm lamps */}
          <line x1="168" y1="0" x2="168" y2="54" stroke="#6b5643" strokeWidth="2" />
          <ellipse cx="168" cy="60" rx="22" ry="9" fill="#f5b971" fillOpacity="0.65" />
          <line x1="398" y1="0" x2="398" y2="46" stroke="#6b5643" strokeWidth="2" />
          <ellipse cx="398" cy="52" rx="22" ry="9" fill="#f5b971" fillOpacity="0.55" />
          {/* Espresso bar bokeh circles */}
          <circle cx="96" cy="112" r="24" fill="#f59e0b" fillOpacity="0.14" />
          <circle cx="290" cy="94" r="32" fill="#fbbf24" fillOpacity="0.1" />
          <circle cx="486" cy="120" r="28" fill="#f97316" fillOpacity="0.12" />
          {/* Wood counter */}
          <rect x="0" y="198" width="576" height="90" fill="#211711" />
          <rect x="44" y="160" width="90" height="40" rx="4" fill="#31241c" stroke="#7c5d45" strokeOpacity="0.35" />
        </>
      )}

      {scene === 'gym' && (
        <>
          <rect width="576" height="288" fill="url(#skyGym)" />
          {/* Architectural gym glass bays */}
          <g stroke="#334155" strokeOpacity="0.35" strokeWidth="3">
            <line x1="144" y1="0" x2="144" y2="190" />
            <line x1="288" y1="0" x2="288" y2="190" />
            <line x1="432" y1="0" x2="432" y2="190" />
          </g>
          {/* Treadmill console silhouette */}
          <path d="M168 188 L408 188 L434 288 L142 288 Z" fill="#10151c" stroke="#475569" strokeOpacity="0.4" />
          <rect x="218" y="198" width="140" height="36" rx="5" fill="#18222e" />
          <circle cx="192" cy="216" r="10" fill="#1e293b" />
          <circle cx="384" cy="216" r="10" fill="#1e293b" />
        </>
      )}

      {scene === 'tokyo' && (
        <>
          <rect width="576" height="288" fill="url(#skyTokyo)" />
          <rect width="576" height="288" fill="url(#neonPink)" />
          <rect width="576" height="288" fill="url(#neonCyan)" />
          {/* Shibuya building silhouettes */}
          <rect x="14" y="18" width="96" height="156" fill="#0d1022" />
          <rect x="122" y="38" width="76" height="136" fill="#11152c" />
          <rect x="378" y="24" width="84" height="150" fill="#101329" />
          <rect x="474" y="8" width="92" height="166" fill="#0b0e1e" />
          {/* Vertical neon Tokyo signs */}
          <rect x="36" y="34" width="18" height="82" rx="3" fill="#ff2e88" fillOpacity="0.55" />
          <rect x="64" y="54" width="14" height="68" rx="3" fill="#00d8ff" fillOpacity="0.5" />
          <rect x="404" y="38" width="18" height="90" rx="3" fill="#fbbf24" fillOpacity="0.5" />
          <rect x="498" y="28" width="20" height="88" rx="3" fill="#00d8ff" fillOpacity="0.48" />
          <rect x="528" y="48" width="14" height="72" rx="3" fill="#a855f7" fillOpacity="0.52" />
          {/* Wet Shibuya crossing asphalt reflections */}
          <polygon points="210,170 366,170 576,288 0,288" fill="#0a0c18" />
          <ellipse cx="140" cy="242" rx="54" ry="12" fill="#ff2e88" fillOpacity="0.16" />
          <ellipse cx="436" cy="246" rx="64" ry="14" fill="#00d8ff" fillOpacity="0.15" />
          <g fill="#e2e8f0" fillOpacity="0.22">
            <polygon points="180,218 220,218 206,236 164,236" />
            <polygon points="256,218 296,218 294,236 250,236" />
            <polygon points="332,218 372,218 382,236 338,236" />
          </g>
        </>
      )}

      {/* Animated Rain Streaks Overlay when Heavy Rain active */}
      {isRaining && (
        <g stroke="#bae6fd" strokeOpacity="0.38" strokeWidth="1.2">
          {Array.from({ length: 28 }, (_, i) => {
            const x = ((i * 23 + 12) % 560) + 8;
            const y = ((i * 37) % 240);
            return <line key={i} x1={x} y1={y} x2={x - 9} y2={y + 28} />;
          })}
        </g>
      )}
    </svg>
  );
}

export const OpticalG2Lens: React.FC<OpticalG2LensProps> = ({
  activeCard,
  worldState,
  simNowMs,
  scene,
  manualSceneOverride,
  switches,
  micStatus,
  contextMenuOpen,
  menuSelectedIdx,
  navRouteLabel,
  onSelectScene,
  onSelectCardItem,
  onSelectMenuItem,
  onCommitMic,
  onCancelMic,
}) => {
  const [showSafeZone, setShowSafeZone] = useState(false);

  const isRaining = worldState.weather.precipNext15mMmPerHr >= 1.5;
  const isWalking = worldState.motion.outdoorWalkActive;
  const isMicActive = micStatus.state !== 'IDLE';

  // Compute remaining countdown ratio smoothly
  let countdownPct = 0;
  let remainingSec = 0;
  if (activeCard) {
    const totalMs = Math.max(400, activeCard.state === 'EXTENDED' ? 5_500 : activeCard.dwellDurationMs);
    const remMs = Math.max(0, activeCard.expiresAtMs - simNowMs);
    countdownPct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
    remainingSec = remMs / 1000;
  }

  const micElapsedSec =
    micStatus.startedAtMs !== null ? Math.max(0, Math.floor((simNowMs - micStatus.startedAtMs) / 1000)) : 0;
  const micWatchdogLeft = Math.max(0, 90 - micElapsedSec);

  const hudOpticalState = isMicActive
    ? `MIC CAPTURE (${micStatus.state})`
    : switches.nativeG2AppActive
      ? 'YIELDED -> NATIVE TELEPROMPT'
      : activeCard
        ? `${activeCard.state} · textColor=${activeCard.textColor}`
        : 'SILENT (100% CLEAR GLASS)';

  const menuItems = [
    { id: 1, label: '1. More like this (+)', hint: 'Boost' },
    { id: 2, label: '2. Less like this (-)', hint: 'Penalize' },
    { id: 3, label: `3. Never in ${worldState.dominantSituation.slice(0, 10)}`, hint: 'Pin Rule' },
    { id: 4, label: '4. Dictate -> MacBook', hint: '4-Mic' },
  ];

  return (
    <div className="glass-panel lens-container">
      <div className="lens-header-bar">
        <div className="panel-title">
          <span>Even Realities G2 Waveguide</span>
          <span className="tag">576×288 · 4-BIT GREEN</span>
        </div>
        <div className="scene-pills">
          <button
            type="button"
            className={`scene-pill ${manualSceneOverride === null ? 'active' : ''}`}
            onClick={() => onSelectScene(null)}
            title="Auto-match POV backdrop to active situation"
          >
            Auto POV
          </button>
          {SCENES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`scene-pill ${scene === s.id && manualSceneOverride !== null ? 'active' : ''}`}
              onClick={() => onSelectScene(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Physical Titanium/Acetate Even G2 Frame */}
      <div className="g2-optical-frame">
        <div className={`g2-waveguide-viewport ${!switches.isWearing ? 'glasses-off' : ''}`}>
          {/* First-Person World POV Backdrop */}
          <div className={`pov-backdrop-layer ${isWalking ? 'walking-sway' : ''}`}>
            <PovSceneSvg
              scene={scene}
              isRaining={isRaining}
              isCrossing={switches.crossingStreet}
            />
          </div>

          {/* Waveguide Optical Combiner Sheen */}
          <div className="waveguide-glass-sheen" />

          {/* Optional Optical Safe-Zone Guide (Off by default so SILENT = 100% clear glass!) */}
          {showSafeZone && (
            <div className="waveguide-safe-zone">
              <span className="waveguide-safe-zone-label">LOWER-CENTRAL READING BAND (576×288)</span>
            </div>
          )}

          {/* Native G2 Teleprompt simulation when user toggles Open Native Teleprompt */}
          {switches.nativeG2AppActive && switches.isWearing && (
            <div className="g2-native-teleprompt">
              <div style={{ fontSize: 9.5, opacity: 0.72, letterSpacing: '0.14em' }}>
                EVEN G2 NATIVE TELEPROMPT (EC-34)
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                “ContextOS yields waveguide immediately while native G2 apps are in foreground…”
              </div>
            </div>
          )}

          {/* Native G2 Contextual Menu Overlay (Long-Press L) */}
          {contextMenuOpen && switches.isWearing && !switches.nativeG2AppActive && (
            <div className="g2-context-menu" role="menu">
              <div className="g2-menu-title">G2 CONTEXT MENU · LONG-PRESS</div>
              {menuItems.map((m, idx) => (
                <div
                  key={m.id}
                  role="menuitem"
                  className={`g2-menu-item ${menuSelectedIdx === idx ? 'selected' : ''}`}
                  onClick={() => onSelectMenuItem(m.id)}
                >
                  <span>{m.label}</span>
                  <span style={{ opacity: 0.7, fontSize: 9.5 }}>{m.hint}</span>
                </div>
              ))}
            </div>
          )}

          {/* Lower-Central Waveguide Reading Band — 100% EMPTY/INVISIBLE WHEN SILENT! */}
          {switches.isWearing && !switches.nativeG2AppActive && (activeCard || isMicActive) && (
            <div className="g2-hud-reading-band">
              {isMicActive ? (
                <div className="g2-mic-pill">
                  <div className="g2-mic-header">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="mic-eq-bars" aria-hidden="true">
                        <span className="mic-eq-bar" />
                        <span className="mic-eq-bar" />
                        <span className="mic-eq-bar" />
                        <span className="mic-eq-bar" />
                      </span>
                      G2 4-MIC → {micStatus.targetHostName ?? 'MACBOOK PRO'}
                    </span>
                    <span>
                      {micStatus.droppedOtherFrames > 0
                        ? `EC-56: -${micStatus.droppedOtherFrames} OTHER`
                        : `${micWatchdogLeft}s`}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, marginTop: 6, minHeight: 19 }}>
                    {micStatus.partialTranscript || 'Listening (self beamformer armed)…'}
                    <span className="caret-blink" />
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginTop: 7,
                      fontSize: 10,
                      opacity: 0.85,
                    }}
                  >
                    <span>
                      self:{micStatus.acceptedSelfFrames} · filtered:{micStatus.droppedOtherFrames}
                      {micStatus.noisyWarning ? ' · NOISY ROOM' : ''}
                    </span>
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      <button type="button" className="g2-action-chip selected" onClick={onCommitMic}>
                        Commit
                      </button>
                      <button type="button" className="g2-action-chip" onClick={onCancelMic}>
                        Cancel
                      </button>
                    </span>
                  </div>
                </div>
              ) : activeCard ? (
                <div
                  className={`g2-phosphor-card g2-level-${activeCard.textColor} ${
                    activeCard.state === 'FADING' ? 'fading' : ''
                  }`}
                >
                  <div className="g2-card-eyebrow">
                    <span>{activeCard.card.eyebrow}</span>
                    <span>
                      {activeCard.state === 'ACTED'
                        ? 'ACK'
                        : `${remainingSec.toFixed(1)}s · LVL ${activeCard.textColor}`}
                    </span>
                  </div>

                  {activeCard.ackMessage ? (
                    <div className="g2-card-headline" style={{ padding: '8px 0' }}>
                      {activeCard.ackMessage}
                    </div>
                  ) : (
                    <>
                      <div className="g2-card-headline">{activeCard.card.headline}</div>
                      <div className="g2-card-detail">{activeCard.card.detail}</div>

                      {activeCard.showInlineRating ? (
                        <div className="g2-action-strip">
                          {activeCard.card.actions.map((act, idx) => (
                            <button
                              key={act.id}
                              type="button"
                              className={`g2-action-chip ${
                                activeCard.selectedActionIndex === idx ? 'selected' : ''
                              }`}
                              onClick={() => onSelectCardItem(idx)}
                            >
                              {act.label}
                            </button>
                          ))}
                          {['+ Good', '- Less', 'Mute'].map((lbl, rIdx) => {
                            const totalIdx = activeCard.card.actions.length + rIdx;
                            return (
                              <button
                                key={lbl}
                                type="button"
                                className={`g2-action-chip ${
                                  activeCard.selectedActionIndex === totalIdx ? 'selected' : ''
                                }`}
                                onClick={() => onSelectCardItem(totalIdx)}
                              >
                                {lbl}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="g2-card-footer">
                          <span>[{activeCard.inputHint}]</span>
                          <span style={{ opacity: 0.72 }}>↑↓ More · 2× Dismiss</span>
                        </div>
                      )}
                    </>
                  )}

                  <div className="g2-countdown-track">
                    <div className="g2-countdown-fill" style={{ width: `${countdownPct}%` }} />
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Optical Bezel Telemetry (Outside the glass so SILENT glass stays 100% pure clear!) */}
        <div className="optical-bezel-footer">
          <div className="bezel-metrics">
            <span className={`bezel-metric ${activeCard || isMicActive ? 'green' : ''}`}>
              OPTIC: <strong>{hudOpticalState}</strong>
            </span>
            <span className="bezel-metric">
              I(t): <strong>{worldState.interruptibilityScore.toFixed(2)}</strong>
            </span>
            {worldState.hardVetoReason && (
              <span className="bezel-metric red">
                VETO: <strong>{worldState.hardVetoReason}</strong>
              </span>
            )}
            {worldState.isTravelMode && (
              <span className="bezel-metric amber">
                <strong>TRAVEL MODE (EC-41)</strong>
              </span>
            )}
            {navRouteLabel && (
              <span className="bezel-metric green">
                NAV: <strong>{navRouteLabel}</strong>
              </span>
            )}
          </div>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              cursor: 'pointer',
              fontSize: 10.5,
            }}
          >
            <input
              type="checkbox"
              checked={showSafeZone}
              onChange={(e) => setShowSafeZone(e.target.checked)}
              style={{ accentColor: '#00ff88' }}
            />
            Band Guide
          </label>
        </div>
      </div>
    </div>
  );
};
