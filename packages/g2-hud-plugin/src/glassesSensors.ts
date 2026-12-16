/**
 * Native `@evenrealities/even_hub_sdk@0.0.16` G2 Glasses Sensor Telemetry Controller.
 *
 * Consumes hardware telemetry directly from the G2 lenses:
 *  - `onDeviceStatusChanged` (`isWearing`, `isInCase`, `batteryLevel`, `connectType`)
 *  - `imuControl(true, ImuReportPace.P200)` (auto-throttles to `P1000` at <15% battery and
 *    disables when unworn, in-case, or <10% battery per EC-30 / EC-31)
 *    -> Computes head angular velocity, 3s yaw reversals (`CROSSING_STREET` EC-17), and pitch
 *       variance (`HEAD_STABLE_READING`).
 *  - `audioControl(true, AudioInputSource.Glasses)`
 *    -> Consumes `audioEvent.speakerRole` (`Self | Other | Unknown`) for conversation etiquette
 *       suppression (EC-27) AND streams `MIC_PCM_CHUNK` (16kHz S16LE base64) during Glasses -> Mac/PC
 *       Mic Handoff with guaranteed `try / finally { await bridge.audioControl(false) }` cleanup!
 *  - `startAppLocationUpdates` -> fallback GPS when running standalone without the iOS companion.
 */

import {
  AppLocationAccuracy,
  AudioInputSource,
  AudioSpeakerRole,
  DeviceConnectType,
  DeviceModel,
  ImuReportPace,
  type AppLocation,
  type AudioEvent,
  type DeviceStatus,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import type {
  ContinuityMessage,
  GlassesAudioRolePayload,
  GlassesImuPayload,
  GlassesStatusPayload,
  GpsPayload,
  SignalEnvelope,
} from '@contextos/core';

export type LookUpSensitivity = 'high' | 'medium' | 'low';

export type LookUpAxisMode = 'auto' | '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export interface ImuVec3 {
  x: number;
  y: number;
  z: number;
}

export interface LookUpConfig {
  enabled: boolean;
  sensitivity: LookUpSensitivity;
  axisMode: LookUpAxisMode;
  calibratedBaseline: ImuVec3 | null;
  calibratedLookUp: ImuVec3 | null;
}

export const DEFAULT_LOOKUP_CONFIG: LookUpConfig = {
  enabled: true,
  sensitivity: 'medium',
  axisMode: 'auto',
  calibratedBaseline: null,
  calibratedLookUp: null,
};

export interface GlassesTelemetrySnapshot {
  connectType: GlassesStatusPayload['connectType'];
  isWearing: boolean;
  isInCase: boolean;
  isCharging: boolean;
  batteryLevel: number;
  ringConnected: boolean;
  ringBatteryLevel: number | null;
  imuPace: ImuReportPace | null;
  micOpen: boolean;
  dictationSessionId: string | null;
  locationActive: boolean;
  lastSpeakerRole: 'self' | 'other' | 'unknown';
  yawReversals3s: number;
  angularVelocityDegPerSec: number;
  lastImu: ImuVec3 | null;
  imuSampleCount: number;
  baselineImu: ImuVec3 | null;
  lookUpTiltDeg: number;
  lookUpProgress: number;
  isLookingUp: boolean;
  lookUpConfig: LookUpConfig;
}

export interface GlassesSensorsCallbacks {
  onSignal: (signal: SignalEnvelope<unknown>) => void;
  onMicPcmChunk: (chunk: Extract<ContinuityMessage, { type: 'MIC_PCM_CHUNK' }>) => void;
  onHeadUpChange?: (isLookingUp: boolean, nowMs: number) => void;
  onTelemetryChange?: (snapshot: GlassesTelemetrySnapshot) => void;
  onLog?: (msg: string) => void;
}

interface ImuSample {
  tsMs: number;
  x: number;
  y: number;
  z: number;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function computeS16LeRms(pcm: Uint8Array): number {
  const sampleCount = Math.floor(pcm.byteLength / 2);
  if (sampleCount === 0) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, sampleCount * 2);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = view.getInt16(i * 2, true) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / sampleCount);
}

function mapSpeakerRole(role: AudioSpeakerRole | string | undefined): 'self' | 'other' | 'unknown' {
  if (role === AudioSpeakerRole.Self || role === 'self') return 'self';
  if (role === AudioSpeakerRole.Other || role === 'other') return 'other';
  return 'unknown';
}

function fmtVec(v: ImuVec3): string {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lookUpThresholdDeg(sensitivity: LookUpSensitivity): number {
  if (sensitivity === 'high') return 15;
  if (sensitivity === 'low') return 29;
  return 21;
}

function lookUpCalibratedRatio(sensitivity: LookUpSensitivity): number {
  if (sensitivity === 'high') return 0.52;
  if (sensitivity === 'low') return 0.82;
  return 0.66;
}

function mapConnectType(
  raw: DeviceConnectType | string | undefined,
): GlassesStatusPayload['connectType'] {
  switch (raw) {
    case DeviceConnectType.Connected:
      return 'connected';
    case DeviceConnectType.Connecting:
      return 'connecting';
    case DeviceConnectType.Disconnected:
      return 'disconnected';
    case DeviceConnectType.ConnectionFailed:
      return 'connectionFailed';
    default:
      return 'none';
  }
}

export class G2GlassesSensors {
  private bridge: EvenAppBridge | null = null;
  private readonly cb: GlassesSensorsCallbacks;
  private unsubscribers: Array<() => void> = [];

  private status: GlassesStatusPayload = {
    connectType: 'connected',
    isWearing: true,
    isInCase: false,
    isCharging: false,
    batteryLevel: 90,
    ringConnected: true,
    ringBatteryLevel: null,
  };

  private currentImuPace: ImuReportPace | null = null;
  private imuSamples: ImuSample[] = [];
  private lastImuEmitMs = 0;
  private lastYawReversals3s = 0;
  private lastAngularVelocity = 0;

  // Auto-calibrating Head-Up Glance ("Look Up") detector state
  private lookUpConfig: LookUpConfig = { ...DEFAULT_LOOKUP_CONFIG };
  private lastImu: ImuVec3 | null = null;
  private imuSampleCount = 0;
  private baselineImu: ImuVec3 | null = null;
  private lookUpTiltDeg = 0;
  private lookUpProgress = 0;
  private isLookingUp = false;
  private lookUpCandidateSinceMs: number | null = null;
  private lookDownCandidateSinceMs: number | null = null;
  private lastLookUpExitAtMs = -10_000;
  private simulatedLookUp = false;

  private micOpen = false;
  private ambientEtiquetteMicWanted = false;
  private dictationSessionId: string | null = null;
  private dictationChunkSeq = 0;
  private lastAudioRoleEmitMs = 0;
  private lastSpeakerRole: 'self' | 'other' | 'unknown' = 'unknown';

  private locationActive = false;
  private seqCounter = 0;

  constructor(callbacks: GlassesSensorsCallbacks) {
    this.cb = callbacks;
  }

  getSnapshot(): GlassesTelemetrySnapshot {
    return {
      connectType: this.status.connectType,
      isWearing: this.status.isWearing,
      isInCase: this.status.isInCase,
      isCharging: this.status.isCharging,
      batteryLevel: this.status.batteryLevel,
      ringConnected: Boolean(this.status.ringConnected),
      ringBatteryLevel: this.status.ringBatteryLevel ?? null,
      imuPace: this.currentImuPace,
      micOpen: this.micOpen,
      dictationSessionId: this.dictationSessionId,
      locationActive: this.locationActive,
      lastSpeakerRole: this.lastSpeakerRole,
      yawReversals3s: this.lastYawReversals3s,
      angularVelocityDegPerSec: Number(this.lastAngularVelocity.toFixed(1)),
      lastImu: this.lastImu ? { ...this.lastImu } : null,
      imuSampleCount: this.imuSampleCount,
      baselineImu: this.baselineImu ? { ...this.baselineImu } : null,
      lookUpTiltDeg: Number(this.lookUpTiltDeg.toFixed(1)),
      lookUpProgress: Number(this.lookUpProgress.toFixed(2)),
      isLookingUp: this.isLookingUp,
      lookUpConfig: {
        ...this.lookUpConfig,
        calibratedBaseline: this.lookUpConfig.calibratedBaseline
          ? { ...this.lookUpConfig.calibratedBaseline }
          : null,
        calibratedLookUp: this.lookUpConfig.calibratedLookUp
          ? { ...this.lookUpConfig.calibratedLookUp }
          : null,
      },
    };
  }

  setLookUpConfig(partial: Partial<LookUpConfig>): LookUpConfig {
    this.lookUpConfig = {
      ...this.lookUpConfig,
      ...partial,
    };
    if (this.lookUpConfig.calibratedBaseline) {
      this.baselineImu = { ...this.lookUpConfig.calibratedBaseline };
    }
    if (!this.lookUpConfig.enabled && this.isLookingUp) {
      this.isLookingUp = false;
      this.simulatedLookUp = false;
      this.lookUpCandidateSinceMs = null;
      this.lookDownCandidateSinceMs = null;
      this.cb.onHeadUpChange?.(false, Date.now());
    }
    this.emitTelemetry();
    return this.getSnapshot().lookUpConfig;
  }

  /** Captures the current resting head posture as the neutral Look-Up baseline. */
  captureNeutralBaseline(): ImuVec3 | null {
    const sample = this.computeSmoothedRecentImu() ?? this.lastImu;
    if (!sample) return null;
    this.baselineImu = { ...sample };
    this.lookUpConfig.calibratedBaseline = { ...sample };
    this.lookUpTiltDeg = 0;
    this.lookUpProgress = 0;
    this.log(`Calibrated neutral head baseline (${fmtVec(sample)})`);
    this.emitTelemetry();
    return { ...sample };
  }

  /** Captures the current tilted-up head posture as the exact Look-Up target vector. */
  captureLookUpTarget(): { ok: boolean; baseline: ImuVec3 | null; target: ImuVec3 | null } {
    const sample = this.computeSmoothedRecentImu() ?? this.lastImu;
    const base = this.lookUpConfig.calibratedBaseline ?? this.baselineImu;
    if (!sample || !base) {
      return { ok: false, baseline: base ? { ...base } : null, target: null };
    }
    const dist = Math.hypot(sample.x - base.x, sample.y - base.y, sample.z - base.z);
    if (dist < 0.05) {
      this.log(`Look-Up target too close to neutral (delta=${dist.toFixed(3)}) — tilt head higher`);
      return { ok: false, baseline: { ...base }, target: null };
    }
    this.lookUpConfig.calibratedBaseline = { ...base };
    this.lookUpConfig.calibratedLookUp = { ...sample };
    this.baselineImu = { ...base };
    this.log(`Calibrated Look-Up target (${fmtVec(sample)}, delta=${dist.toFixed(2)})`);
    this.emitTelemetry();
    return { ok: true, baseline: { ...base }, target: { ...sample } };
  }

  /** Clears manual calibration and resumes automatic adaptive baseline tracking. */
  resetLookUpCalibration(): void {
    this.lookUpConfig.calibratedBaseline = null;
    this.lookUpConfig.calibratedLookUp = null;
    this.baselineImu = this.lastImu ? { ...this.lastImu } : null;
    this.lookUpTiltDeg = 0;
    this.lookUpProgress = 0;
    this.log('Reset Look-Up calibration to Auto');
    this.emitTelemetry();
  }

  /** Simulates a Look-Up / Look-Down head glance (useful in browser preview & phone controls). */
  simulateLookUp(active: boolean, nowMs = Date.now()): void {
    this.simulatedLookUp = active;
    if (active === this.isLookingUp) {
      this.emitTelemetry();
      return;
    }
    this.isLookingUp = active;
    this.lookUpTiltDeg = active ? 25 : 0;
    this.lookUpProgress = active ? 1 : 0;
    this.lookUpCandidateSinceMs = null;
    this.lookDownCandidateSinceMs = null;
    if (!active) {
      this.lastLookUpExitAtMs = nowMs;
    }
    this.log(`Head-Up Glance -> ${active ? 'LOOKING UP (simulated)' : 'LEVEL (simulated)'}`);
    this.cb.onHeadUpChange?.(active, nowMs);
    this.emitTelemetry();
  }

  async attach(bridge: EvenAppBridge | null): Promise<void> {
    await this.dispose();
    this.bridge = bridge;
    if (!bridge) {
      this.emitTelemetry();
      return;
    }

    // Subscribe to device status changes
    this.unsubscribers.push(
      bridge.onDeviceStatusChanged((deviceStatus) => {
        void this.handleDeviceStatus(deviceStatus);
      }),
    );

    // Subscribe to fallback App Location updates
    this.unsubscribers.push(
      bridge.onAppLocationChanged((loc) => {
        this.handleLocationUpdate(loc);
      }),
    );

    // Query initial device info
    try {
      const info = await bridge.getDeviceInfo();
      if (info) {
        if (info.model === DeviceModel.Ring1) {
          this.status.ringConnected = info.status.isConnected();
          this.status.ringBatteryLevel = info.status.batteryLevel ?? null;
        }
        await this.handleDeviceStatus(info.status);
      } else {
        await this.syncImuPowerPolicy();
      }
    } catch (err) {
      this.log(`getDeviceInfo fallback: ${err instanceof Error ? err.message : String(err)}`);
      await this.syncImuPowerPolicy();
    }
  }

  /**
   * Consumes `onDeviceStatusChanged` and enforces EC-30 / EC-31 hardware power rules.
   */
  async handleDeviceStatus(deviceStatus: DeviceStatus, nowMs = Date.now()): Promise<void> {
    const next: GlassesStatusPayload = {
      connectType: mapConnectType(deviceStatus.connectType),
      isWearing: deviceStatus.isWearing ?? this.status.isWearing,
      isInCase: deviceStatus.isInCase ?? this.status.isInCase,
      isCharging: deviceStatus.isCharging ?? this.status.isCharging,
      batteryLevel: deviceStatus.batteryLevel ?? this.status.batteryLevel,
      ringConnected: this.status.ringConnected,
      ringBatteryLevel: this.status.ringBatteryLevel,
    };
    this.status = next;

    this.cb.onSignal({
      id: `g2_status_${nowMs}_${++this.seqCounter}`,
      source: 'glasses.status',
      deviceId: deviceStatus.sn || 'even_g2',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.99,
      payload: next,
    });

    // Safety EC-30 / EC-31 / EC-55: Close mic immediately if unworn, in-case, disconnected, or battery < 10%
    if (
      !next.isWearing ||
      next.isInCase ||
      next.connectType !== 'connected' ||
      next.batteryLevel < 10
    ) {
      if (this.micOpen) {
        await this.safeCloseAudio('hardware_safety_stop');
      }
    }

    await this.syncImuPowerPolicy();
    this.emitTelemetry();
  }

  /**
   * Adapts IMU polling pace based on wear state and battery level (EC-30 / EC-31):
   *  - Unworn / in-case / disconnected / battery < 10% -> IMU OFF
   *  - Low battery 10..14% -> `ImuReportPace.P1000`
   *  - Active worn & >= 15% -> `ImuReportPace.P200`
   */
  async syncImuPowerPolicy(): Promise<void> {
    const connected = this.status.connectType === 'connected';
    let desiredPace: ImuReportPace | null = null;

    if (connected && this.status.isWearing && !this.status.isInCase && this.status.batteryLevel >= 10) {
      desiredPace = this.status.batteryLevel < 15 ? ImuReportPace.P1000 : ImuReportPace.P200;
    }

    if (desiredPace === this.currentImuPace) return;

    if (!this.bridge) {
      this.currentImuPace = desiredPace;
      this.emitTelemetry();
      return;
    }

    try {
      if (desiredPace === null) {
        await this.bridge.imuControl(false);
      } else {
        await this.bridge.imuControl(true, desiredPace);
      }
      this.currentImuPace = desiredPace;
      this.log(`IMU -> ${desiredPace === null ? 'OFF' : `ON (P${desiredPace})`}`);
    } catch (err) {
      this.log(`imuControl error: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.emitTelemetry();
  }

  /**
   * Processes raw `sysEvent.imuData` samples to compute:
   *  - `angularVelocityDegPerSec`
   *  - `yawReversals3s` (left-right head scan before crossing street, EC-17)
   *  - `pitchVarianceDeg` (for `HEAD_STABLE_READING`)
   *  - Auto-calibrating Head-Up Glance ("Look Up") detection with hysteresis & shake rejection
   */
  handleImuSample(x: number, y: number, z: number, nowMs = Date.now()): void {
    this.imuSampleCount += 1;
    this.lastImu = { x, y, z };
    this.imuSamples.push({ tsMs: nowMs, x, y, z });
    const cutoff = nowMs - 3_000;
    while (this.imuSamples.length > 0 && this.imuSamples[0].tsMs < cutoff) {
      this.imuSamples.shift();
    }

    // Compute yaw reversals over 3s window (ignore tiny drift under deadband)
    const yawDeadband = 6;
    let lastSign = 0;
    let yawReversals3s = 0;
    for (const sample of this.imuSamples) {
      const sign = sample.y > yawDeadband ? 1 : sample.y < -yawDeadband ? -1 : 0;
      if (sign !== 0) {
        if (lastSign !== 0 && sign !== lastSign) {
          yawReversals3s += 1;
        }
        lastSign = sign;
      }
    }

    // Compute pitch variance over last 1.5s for HEAD_STABLE_READING
    const recentPitch = this.imuSamples.filter((s) => s.tsMs >= nowMs - 1_500).map((s) => s.x);
    let pitchVarianceDeg = 0;
    if (recentPitch.length >= 2) {
      const mean = recentPitch.reduce((a, b) => a + b, 0) / recentPitch.length;
      const variance =
        recentPitch.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / recentPitch.length;
      pitchVarianceDeg = Math.sqrt(variance);
    }

    // Angular velocity magnitude (or raw vector norm)
    const angularVelocityDegPerSec = Math.hypot(x, y, z);
    const prevYawReversals = this.lastYawReversals3s;
    this.lastYawReversals3s = yawReversals3s;
    this.lastAngularVelocity = angularVelocityDegPerSec;

    // Evaluate Head-Up Glance ("Look Up") state machine on every sample
    const headUpChanged = this.evaluateLookUp(x, y, z, yawReversals3s, nowMs);

    // Emit immediately on crosswalk scan spike / Look-Up change, or throttled at 400ms
    const urgent =
      headUpChanged || (yawReversals3s >= 2 && yawReversals3s !== prevYawReversals);
    if (!urgent && nowMs - this.lastImuEmitMs < 400) return;
    this.lastImuEmitMs = nowMs;

    const payload: GlassesImuPayload = {
      x,
      y,
      z,
      yawReversals3s,
      angularVelocityDegPerSec: Number(angularVelocityDegPerSec.toFixed(2)),
      pitchVarianceDeg: Number(pitchVarianceDeg.toFixed(2)),
    };

    this.cb.onSignal({
      id: `g2_imu_${nowMs}_${++this.seqCounter}`,
      source: 'glasses.imu',
      deviceId: 'even_g2',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.92,
      payload,
    });
    this.emitTelemetry();
  }

  private computeSmoothedRecentImu(): ImuVec3 | null {
    const recent = this.imuSamples.slice(-4);
    if (recent.length === 0) return null;
    const sum = recent.reduce(
      (acc, s) => ({ x: acc.x + s.x, y: acc.y + s.y, z: acc.z + s.z }),
      { x: 0, y: 0, z: 0 },
    );
    return {
      x: sum.x / recent.length,
      y: sum.y / recent.length,
      z: sum.z / recent.length,
    };
  }

  /**
   * Scale-invariant Head-Up Glance ("Look Up") detector:
   *  - When 2-point calibrated (`calibratedBaseline` + `calibratedLookUp`), projects live vector
   *    onto the exact user-taught Look-Up direction (100% immune to unit/axis/sign differences
   *    and strictly rejects looking down or sideways!).
   *  - Before calibration, auto-detects gravity-vector mode (constant ||v|| > 0.35 -> acos angle)
   *    vs Euler-degree mode (pitch delta from slowly adapting neutral baseline), with optional
   *    axis override (`+x/-x/+y/-y/+z/-z`).
   *  - Applies hysteresis (220ms look-up dwell, 650ms look-down dwell, 900ms re-trigger cooldown)
   *    and suppresses false triggers during crosswalk head-shake scanning (`yawReversals3s >= 2`).
   */
  private evaluateLookUp(
    x: number,
    y: number,
    z: number,
    yawReversals3s: number,
    nowMs: number,
  ): boolean {
    if (this.simulatedLookUp) return false;

    const cur: ImuVec3 = { x, y, z };
    if (!this.baselineImu) {
      this.baselineImu = this.lookUpConfig.calibratedBaseline
        ? { ...this.lookUpConfig.calibratedBaseline }
        : { ...cur };
      this.lookUpTiltDeg = 0;
      this.lookUpProgress = 0;
      return false;
    }

    if (!this.lookUpConfig.enabled || !this.status.isWearing || this.status.isInCase) {
      if (this.isLookingUp) {
        this.isLookingUp = false;
        this.lookUpCandidateSinceMs = null;
        this.lookDownCandidateSinceMs = null;
        this.cb.onHeadUpChange?.(false, nowMs);
        return true;
      }
      return false;
    }

    const enterThresholdDeg = lookUpThresholdDeg(this.lookUpConfig.sensitivity);
    const exitThresholdDeg = enterThresholdDeg * 0.55;
    let isAboveEnter = false;
    let isBelowExit = true;

    const calBase = this.lookUpConfig.calibratedBaseline;
    const calUp = this.lookUpConfig.calibratedLookUp;

    if (calBase && calUp) {
      // Exact 2-point calibrated vector projection (unit- and axis-agnostic, UP-only!)
      const dx = calUp.x - calBase.x;
      const dy = calUp.y - calBase.y;
      const dz = calUp.z - calBase.z;
      const dLenSq = dx * dx + dy * dy + dz * dz;
      if (dLenSq > 1e-6) {
        const vx = cur.x - calBase.x;
        const vy = cur.y - calBase.y;
        const vz = cur.z - calBase.z;
        const proj = (vx * dx + vy * dy + vz * dz) / dLenSq;

        // Compute orthogonal displacement so sideways roll/yaw never triggers Look-Up
        const ox = vx - proj * dx;
        const oy = vy - proj * dy;
        const oz = vz - proj * dz;
        const orthRatio = Math.sqrt((ox * ox + oy * oy + oz * oz) / dLenSq);

        const enterRatio = lookUpCalibratedRatio(this.lookUpConfig.sensitivity);
        const exitRatio = enterRatio * 0.55;
        this.lookUpProgress = clamp(proj, -1, 2);
        this.lookUpTiltDeg = Math.max(0, proj * enterThresholdDeg);

        isAboveEnter = proj >= enterRatio && orthRatio <= 0.9;
        isBelowExit = proj <= exitRatio || orthRatio > 1.15;
      }
    } else if (this.lookUpConfig.axisMode !== 'auto') {
      // Explicit signed single-axis mode (+x/-x/+y/-y/+z/-z): strictly directional!
      const base = this.baselineImu;
      const baseMag = Math.hypot(base.x, base.y, base.z);
      const curMag = Math.hypot(cur.x, cur.y, cur.z);
      const isGravityLike = baseMag > 0.35 && curMag > 0.35;
      const sign = this.lookUpConfig.axisMode.startsWith('-') ? -1 : 1;
      const axis = this.lookUpConfig.axisMode[1] as 'x' | 'y' | 'z';

      const metricDeg = isGravityLike
        ? (Math.asin(clamp(sign * (cur[axis] / curMag - base[axis] / baseMag), -1, 1)) * 180) / Math.PI
        : sign * (cur[axis] - base[axis]);

      this.lookUpTiltDeg = Math.max(0, metricDeg);
      this.lookUpProgress = clamp(metricDeg / enterThresholdDeg, -1, 2);

      isAboveEnter = metricDeg >= enterThresholdDeg;
      isBelowExit = metricDeg <= exitThresholdDeg;

      if (!this.isLookingUp && !this.lookUpConfig.calibratedBaseline && isBelowExit && yawReversals3s === 0) {
        const alpha = this.imuSampleCount <= 5 ? 0.35 : 0.015;
        this.baselineImu = {
          x: base.x + (cur.x - base.x) * alpha,
          y: base.y + (cur.y - base.y) * alpha,
          z: base.z + (cur.z - base.z) * alpha,
        };
      }
    } else {
      // Uncalibrated 'auto' mode: track resting baseline quietly without false omnidirectional
      // triggers (so looking down at your phone never falsely triggers Look-Up!).
      const base = this.baselineImu;
      const baseMag = Math.hypot(base.x, base.y, base.z);
      const curMag = Math.hypot(cur.x, cur.y, cur.z);
      if (baseMag > 0.35 && curMag > 0.35) {
        const dot = (cur.x * base.x + cur.y * base.y + cur.z * base.z) / (curMag * baseMag);
        this.lookUpTiltDeg = (Math.acos(clamp(dot, -1, 1)) * 180) / Math.PI;
      } else {
        this.lookUpTiltDeg = Math.hypot(cur.x - base.x, cur.y - base.y, cur.z - base.z);
      }
      this.lookUpProgress = 0;
      if (!this.lookUpConfig.calibratedBaseline && yawReversals3s === 0) {
        const alpha = this.imuSampleCount <= 5 ? 0.35 : 0.02;
        this.baselineImu = {
          x: base.x + (cur.x - base.x) * alpha,
          y: base.y + (cur.y - base.y) * alpha,
          z: base.z + (cur.z - base.z) * alpha,
        };
      }
      return false;
    }

    // Reject Look-Up triggers during rapid crosswalk head-shake scanning (EC-17)
    if (yawReversals3s >= 2) {
      this.lookUpCandidateSinceMs = null;
      return false;
    }

    // Hysteresis state machine
    if (!this.isLookingUp) {
      this.lookDownCandidateSinceMs = null;
      if (isAboveEnter && nowMs - this.lastLookUpExitAtMs >= 900) {
        if (this.lookUpCandidateSinceMs === null) {
          this.lookUpCandidateSinceMs = nowMs;
        } else if (nowMs - this.lookUpCandidateSinceMs >= 200) {
          this.isLookingUp = true;
          this.lookUpCandidateSinceMs = null;
          this.log(
            `Head-Up Glance -> LOOKING UP (tilt=${this.lookUpTiltDeg.toFixed(1)}deg, prog=${this.lookUpProgress.toFixed(2)})`,
          );
          this.cb.onHeadUpChange?.(true, nowMs);
          return true;
        }
      } else {
        this.lookUpCandidateSinceMs = null;
      }
    } else {
      this.lookUpCandidateSinceMs = null;
      if (isBelowExit) {
        if (this.lookDownCandidateSinceMs === null) {
          this.lookDownCandidateSinceMs = nowMs;
        } else if (nowMs - this.lookDownCandidateSinceMs >= 600) {
          this.isLookingUp = false;
          this.lookDownCandidateSinceMs = null;
          this.lastLookUpExitAtMs = nowMs;
          this.log('Head-Up Glance -> LEVEL');
          this.cb.onHeadUpChange?.(false, nowMs);
          return true;
        }
      } else {
        this.lookDownCandidateSinceMs = null;
      }
    }

    return false;
  }

  /**
   * Enables or disables ambient speaker-role etiquette detection (`EC-27`).
   */
  async setAmbientEtiquetteMicEnabled(enabled: boolean): Promise<boolean> {
    this.ambientEtiquetteMicWanted = enabled;
    if (this.dictationSessionId) {
      // Dictation already owns the mic stream
      return true;
    }
    if (!enabled) {
      await this.safeCloseAudio('etiquette_disabled');
      return true;
    }
    return this.openGlassesAudio('ambient_etiquette');
  }

  /**
   * Opens the G2 4-mic array for live Glasses -> Mac/PC Dictation Handoff.
   * Any failure guarantees `bridge.audioControl(false)` via `try / finally`.
   */
  async startDictationMic(sessionId: string): Promise<boolean> {
    this.dictationSessionId = sessionId;
    this.dictationChunkSeq = 0;

    let armed = false;
    try {
      armed = await this.openGlassesAudio(`dictation:${sessionId}`);
      if (!armed) {
        this.dictationSessionId = null;
      }
      return armed;
    } finally {
      if (!armed) {
        this.dictationSessionId = null;
        await this.safeCloseAudio('dictation_arm_failed');
      }
      this.emitTelemetry();
    }
  }

  /**
   * Stops live dictation and GUARANTEES `bridge.audioControl(false)` via `finally`
   * (unless ambient etiquette mic was explicitly requested by the user).
   */
  async stopDictationMic(): Promise<void> {
    try {
      this.dictationSessionId = null;
      this.dictationChunkSeq = 0;
    } finally {
      if (!this.ambientEtiquetteMicWanted) {
        await this.safeCloseAudio('dictation_stopped');
      }
      this.emitTelemetry();
    }
  }

  /**
   * Consumes native SDK 0.0.16 `audioEvent` frames (16kHz S16LE PCM + `speakerRole` + `direction`).
   */
  handleAudioEvent(audioEvent: AudioEvent, nowMs = Date.now()): void {
    const speakerRole = mapSpeakerRole(audioEvent.speakerRole);
    const direction = audioEvent.direction ?? null;
    const pcm = audioEvent.audioPcm;
    const energyRms = computeS16LeRms(pcm);
    this.lastSpeakerRole = speakerRole;

    // 1. Always emit throttled `glasses.audio_role` signal for hallway conversation suppression (EC-27)
    if (nowMs - this.lastAudioRoleEmitMs >= 350 || speakerRole === 'other') {
      this.lastAudioRoleEmitMs = nowMs;
      const rolePayload: GlassesAudioRolePayload = {
        speakerRole,
        direction,
        energyRms: Number(energyRms.toFixed(4)),
      };
      this.cb.onSignal({
        id: `g2_audio_role_${nowMs}_${++this.seqCounter}`,
        source: 'glasses.audio_role',
        deviceId: 'even_g2',
        observedAtMs: nowMs,
        receivedAtMs: nowMs,
        rawConfidence: speakerRole === 'unknown' ? 0.55 : 0.9,
        payload: rolePayload,
      });
    }

    // 2. If dictation handoff is active, forward 16kHz S16LE PCM chunk to host/relay
    if (this.dictationSessionId && pcm.byteLength > 0) {
      this.dictationChunkSeq += 1;
      this.cb.onMicPcmChunk({
        type: 'MIC_PCM_CHUNK',
        sessionId: this.dictationSessionId,
        seq: this.dictationChunkSeq,
        speakerRole,
        direction,
        pcmBase64: uint8ToBase64(pcm),
      });
    }
  }

  /**
   * Enables or disables native Even App fallback GPS updates when running standalone
   * without the iOS companion app.
   */
  async setStandaloneLocationEnabled(enabled: boolean): Promise<void> {
    if (enabled === this.locationActive) return;

    if (!this.bridge) {
      this.locationActive = enabled;
      this.emitTelemetry();
      return;
    }

    try {
      if (enabled) {
        const ok = await this.bridge.startAppLocationUpdates({
          accuracy: AppLocationAccuracy.Medium,
          distanceFilter: 15,
          intervalMs: 10_000,
        });
        this.locationActive = ok;
        this.log(`App location updates -> ${ok ? 'ON' : 'DENIED'}`);
      } else {
        await this.bridge.stopAppLocationUpdates();
        this.locationActive = false;
        this.log('App location updates -> OFF');
      }
    } catch (err) {
      this.log(`Location control error: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.emitTelemetry();
  }

  private handleLocationUpdate(loc: AppLocation): void {
    const nowMs = Date.now();
    const payload: GpsPayload = {
      lat: loc.latitude,
      lon: loc.longitude,
      horizontalAccuracyM: loc.accuracy ?? 20,
      speedMps: loc.speed !== undefined && loc.speed >= 0 ? loc.speed : undefined,
      courseDeg: loc.heading !== undefined && loc.heading >= 0 ? loc.heading : undefined,
    };

    this.cb.onSignal({
      id: `app_loc_${nowMs}_${++this.seqCounter}`,
      source: 'loc.gps',
      deviceId: 'even_app_fallback',
      observedAtMs: loc.timestamp ?? nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.85,
      payload,
    });
  }

  private async openGlassesAudio(reason: string): Promise<boolean> {
    if (
      !this.status.isWearing ||
      this.status.isInCase ||
      this.status.connectType !== 'connected' ||
      this.status.batteryLevel < 10
    ) {
      this.log(`Refusing audioControl(true) [${reason}]: glasses unworn/low-battery/disconnected`);
      return false;
    }

    if (!this.bridge) {
      this.micOpen = true;
      this.emitTelemetry();
      return true;
    }

    if (this.micOpen) return true;

    try {
      const ok = await this.bridge.audioControl(true, AudioInputSource.Glasses);
      this.micOpen = ok;
      this.log(`audioControl(true, Glasses) [${reason}] -> ${ok}`);
      this.emitTelemetry();
      return ok;
    } catch (err) {
      this.log(`audioControl(true) failed: ${err instanceof Error ? err.message : String(err)}`);
      await this.safeCloseAudio('open_exception');
      return false;
    }
  }

  private async safeCloseAudio(reason: string): Promise<void> {
    this.micOpen = false;
    this.dictationSessionId = null;
    if (!this.bridge) {
      this.emitTelemetry();
      return;
    }
    try {
      await this.bridge.audioControl(false);
      this.log(`audioControl(false) [${reason}]`);
    } catch (err) {
      this.log(`audioControl(false) error [${reason}]: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.micOpen = false;
      this.emitTelemetry();
    }
  }

  async dispose(): Promise<void> {
    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    this.unsubscribers = [];

    try {
      if (this.bridge && this.locationActive) {
        await this.bridge.stopAppLocationUpdates().catch(() => false);
      }
      if (this.bridge && this.currentImuPace !== null) {
        await this.bridge.imuControl(false).catch(() => false);
      }
    } finally {
      this.locationActive = false;
      this.currentImuPace = null;
      await this.safeCloseAudio('dispose');
      this.bridge = null;
    }
  }

  private emitTelemetry(): void {
    this.cb.onTelemetryChange?.(this.getSnapshot());
  }

  private log(msg: string): void {
    this.cb.onLog?.(`[Sensors] ${msg}`);
  }
}
