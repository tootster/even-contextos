import type { SignalEnvelope, SignalSource, SignalSpec } from '../types.js';

export const SIGNAL_SPECS: Record<SignalSource, SignalSpec> = {
  'glasses.status': { baseReliability: 0.98, decayTauMs: 600_000, ttlMs: 3_600_000 },
  'glasses.foreground': { baseReliability: 0.99, decayTauMs: 3_600_000, ttlMs: 86_400_000 },
  'glasses.imu': { baseReliability: 0.95, decayTauMs: 1_500, ttlMs: 4_000 },
  'glasses.audio_role': { baseReliability: 0.88, decayTauMs: 4_000, ttlMs: 15_000 },
  'ring.input': { baseReliability: 0.99, decayTauMs: 2_000, ttlMs: 5_000 },
  'ring.biometrics': { baseReliability: 0.90, decayTauMs: 300_000, ttlMs: 900_000 },
  'loc.gps': { baseReliability: 0.92, decayTauMs: 15_000, ttlMs: 45_000 },
  'loc.visit': { baseReliability: 0.95, decayTauMs: 1_800_000, ttlMs: 21_600_000 },
  'loc.heading': { baseReliability: 0.85, decayTauMs: 10_000, ttlMs: 25_000 },
  'motion.activity': { baseReliability: 0.90, decayTauMs: 12_000, ttlMs: 40_000 },
  'motion.pedometer': { baseReliability: 0.96, decayTauMs: 8_000, ttlMs: 20_000 },
  'motion.altimeter': { baseReliability: 0.94, decayTauMs: 6_000, ttlMs: 15_000 },
  'audio.route': { baseReliability: 0.97, decayTauMs: 1_800_000, ttlMs: 86_400_000 },
  'media.now_playing': { baseReliability: 0.95, decayTauMs: 10_000, ttlMs: 30_000 },
  'calendar.events': { baseReliability: 0.96, decayTauMs: 300_000, ttlMs: 900_000 },
  'os.focus': { baseReliability: 0.98, decayTauMs: 1_800_000, ttlMs: 86_400_000 },
  'os.phone_screen': { baseReliability: 0.98, decayTauMs: 600_000, ttlMs: 86_400_000 },
  'net.ambient_sig': { baseReliability: 0.93, decayTauMs: 60_000, ttlMs: 180_000 },
  'env.weather': { baseReliability: 0.92, decayTauMs: 900_000, ttlMs: 2_400_000 },
  'host.presence': { baseReliability: 0.96, decayTauMs: 20_000, ttlMs: 60_000 },
  'host.media': { baseReliability: 0.95, decayTauMs: 15_000, ttlMs: 45_000 },
};

export interface QuarantineEntry {
  id: string;
  source: SignalSource;
  observedAtMs: number;
  receivedAtMs: number;
  reason: 'STALE_REPLAY_BACKLOG' | 'EXPIRED_ON_ARRIVAL';
}

export function effectiveConfidence(
  env: SignalEnvelope<unknown>,
  nowMs: number,
  spec: SignalSpec = SIGNAL_SPECS[env.source],
): number {
  const clampedObs = Math.min(env.observedAtMs, nowMs + 2_000);
  const ageMs = Math.max(0, nowMs - clampedObs);
  if (ageMs > spec.ttlMs) return 0;

  // Reject stale replay storm packets arriving already >80% expired (EC-32)
  const transportLagMs = Math.max(0, env.receivedAtMs - clampedObs);
  if (transportLagMs > spec.ttlMs * 0.8) return 0;

  const decay = Math.exp(-ageMs / spec.decayTauMs);
  return Math.max(0, Math.min(1, env.rawConfidence * spec.baseReliability * decay));
}

export class SignalRegistry {
  private latest = new Map<string, SignalEnvelope<unknown>>();
  public replayQuarantine: QuarantineEntry[] = [];

  ingest(env: SignalEnvelope<unknown>, nowMs = env.receivedAtMs): { accepted: boolean; confidence: number } {
    const spec = SIGNAL_SPECS[env.source];
    const clampedObs = Math.min(env.observedAtMs, nowMs + 2_000);
    const transportLagMs = Math.max(0, env.receivedAtMs - clampedObs);
    const ageMs = Math.max(0, nowMs - clampedObs);

    if (transportLagMs > spec.ttlMs * 0.8) {
      this.recordQuarantine({
        id: env.id,
        source: env.source,
        observedAtMs: env.observedAtMs,
        receivedAtMs: env.receivedAtMs,
        reason: 'STALE_REPLAY_BACKLOG',
      });
      return { accepted: false, confidence: 0 };
    }
    if (ageMs > spec.ttlMs) {
      this.recordQuarantine({
        id: env.id,
        source: env.source,
        observedAtMs: env.observedAtMs,
        receivedAtMs: env.receivedAtMs,
        reason: 'EXPIRED_ON_ARRIVAL',
      });
      return { accepted: false, confidence: 0 };
    }

    const key = env.deviceId && (env.source === 'host.presence' || env.source === 'host.media')
      ? `${env.source}::${env.deviceId}`
      : env.source;

    this.latest.set(key, { ...env, observedAtMs: clampedObs });
    return { accepted: true, confidence: effectiveConfidence(env, nowMs, spec) };
  }

  get<T>(source: SignalSource, nowMs: number, deviceId?: string): { envelope: SignalEnvelope<T>; confidence: number } | null {
    const key = deviceId ? `${source}::${deviceId}` : source;
    const env = this.latest.get(key);
    if (!env) return null;
    const conf = effectiveConfidence(env, nowMs);
    if (conf <= 0) return null;
    return { envelope: env as SignalEnvelope<T>, confidence: conf };
  }

  getAllForSource<T>(source: SignalSource, nowMs: number): Array<{ envelope: SignalEnvelope<T>; confidence: number }> {
    const out: Array<{ envelope: SignalEnvelope<T>; confidence: number }> = [];
    for (const [k, env] of this.latest.entries()) {
      if (k === source || k.startsWith(`${source}::`)) {
        const conf = effectiveConfidence(env, nowMs);
        if (conf > 0) out.push({ envelope: env as SignalEnvelope<T>, confidence: conf });
      }
    }
    return out;
  }

  expireOlderThanTtl(nowMs: number): number {
    let removed = 0;
    for (const [k, env] of this.latest.entries()) {
      if (effectiveConfidence(env, nowMs) <= 0) {
        this.latest.delete(k);
        removed++;
      }
    }
    return removed;
  }

  private recordQuarantine(entry: QuarantineEntry): void {
    this.replayQuarantine.push(entry);
    if (this.replayQuarantine.length > 200) this.replayQuarantine.shift();
  }
}
