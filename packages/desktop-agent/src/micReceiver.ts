import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ContinuityMessage } from '@contextos/core';
import { readMacFrontmostInfo, type CommandRunner, defaultCommandRunner } from './macSensors.js';

const execFileAsync = promisify(execFile);

export type LocalDictationPhase = 'IDLE' | 'REQUESTING' | 'STREAMING' | 'FINALIZING';

export interface MicReceiverOptions {
  hostId: string;
  triggerHost?: string;
  triggerPort?: number;
  autoPaste?: boolean;
  defaultTargetSink?: 'focused_cursor' | 'clipboard' | 'ai_input';
  defaultSilenceMs?: number;
  whisperModelPath?: string;
  sendContinuity: (msg: ContinuityMessage) => boolean;
  commandRunner?: CommandRunner;
  clipboardWriter?: (text: string) => Promise<boolean>;
  onTranscriptCommitted?: (result: DictationCommitResult) => void;
  onStateChange?: (status: MicReceiverStatus) => void;
}

export interface DictationCommitResult {
  sessionId: string;
  finalText: string;
  source: 'commit_payload' | 'whisper_cli' | 'whisper_python' | 'iphone_asr_delta' | 'empty';
  pcmBytes: number;
  wavBytes: number;
  copied: boolean;
  pasted: boolean;
  skippedPasteReason?: string;
}

export interface MicReceiverStatus {
  phase: LocalDictationPhase;
  sessionId: string | null;
  targetSink: 'focused_cursor' | 'clipboard' | 'ai_input';
  autoPaste: boolean;
  triggerUrl: string | null;
  acceptedChunks: number;
  droppedOtherChunks: number;
  bufferedPcmBytes: number;
  partialTranscript: string;
  lastTranscript: string | null;
  lastError: string | null;
  whisperBackend: 'whisper-cli' | 'whisper' | 'none';
}

const SENSITIVE_PASTE_APPS = new Set([
  '1password',
  '1password 7',
  'keychain access',
  'bitwarden',
  'lastpass',
  'dashlane',
  'keepassxc',
  'securityagent',
  'loginwindow',
  'screensaverengine',
  'passwords',
]);

const MAX_AUTO_PASTE_CHARS = 4_000;

/**
 * Builds a clean RIFF/WAVE PCM buffer (default 16kHz mono signed 16-bit LE for Even G2 4-mic array).
 */
export function buildWavBuffer(
  pcmChunks: Buffer[],
  sampleRate = 16_000,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  const pcmData = pcmChunks.length === 1 ? pcmChunks[0] : Buffer.concat(pcmChunks);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

export function detectWhisperBinary(): { backend: 'whisper-cli' | 'whisper' | 'none'; binPath: string | null } {
  const dirs = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.env.PATH ?? '').split(':').filter(Boolean),
  ];

  for (const name of ['whisper-cli', 'whisper'] as const) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return { backend: name, binPath: candidate };
      } catch {
        // continue
      }
    }
  }
  return { backend: 'none', binPath: null };
}

export async function copyToMacClipboard(text: string): Promise<boolean> {
  if (process.platform !== 'darwin' || !text) return false;
  return new Promise<boolean>((resolve) => {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
    child.stdin.end(text, 'utf8');
  });
}

export async function deliverTranscriptToMac(
  text: string,
  opts: {
    autoPaste: boolean;
    targetSink: 'focused_cursor' | 'clipboard' | 'ai_input';
    runner?: CommandRunner;
    clipboardWriter?: (text: string) => Promise<boolean>;
  },
): Promise<{ copied: boolean; pasted: boolean; skippedPasteReason?: string }> {
  const clean = text.trim();
  if (!clean) {
    return { copied: false, pasted: false, skippedPasteReason: 'EMPTY_TRANSCRIPT' };
  }

  const writeClipboard = opts.clipboardWriter ?? copyToMacClipboard;
  const copied = await writeClipboard(clean);
  if (!opts.autoPaste || opts.targetSink === 'clipboard') {
    return { copied, pasted: false, skippedPasteReason: opts.autoPaste ? 'SINK_CLIPBOARD_ONLY' : 'AUTO_PASTE_DISABLED' };
  }

  if (process.platform !== 'darwin') {
    return { copied, pasted: false, skippedPasteReason: 'NON_MACOS' };
  }

  if (clean.length > MAX_AUTO_PASTE_CHARS) {
    return { copied, pasted: false, skippedPasteReason: 'TEXT_TOO_LONG_FOR_PASTE' };
  }

  // Safety guard: never auto-paste onto lock screen or into password managers!
  const runner = opts.runner ?? defaultCommandRunner;
  const front = await readMacFrontmostInfo(runner);
  if (front.screenLocked) {
    return { copied, pasted: false, skippedPasteReason: 'SCREEN_LOCKED' };
  }
  if (SENSITIVE_PASTE_APPS.has(front.frontmostApp.trim().toLowerCase())) {
    return { copied, pasted: false, skippedPasteReason: `SENSITIVE_APP:${front.frontmostApp}` };
  }

  try {
    await runner(
      'osascript',
      ['-e', 'tell application "System Events" to keystroke "v" using command down'],
      2_000,
    );
    return { copied, pasted: true };
  } catch {
    return { copied, pasted: false, skippedPasteReason: 'ACCESSIBILITY_PERMISSION_OR_OSASCRIPT_FAILED' };
  }
}

/**
 * Receives G2 16kHz PCM audio (pre-filtered against coworker speech) and iPhone ASR deltas,
 * exposes local HTTP trigger `POST http://127.0.0.1:8791/dictate`, transcribes via local Whisper
 * when available, and delivers final text safely to macOS clipboard / cursor.
 */
export class MacMicReceiver {
  private readonly hostId: string;
  private readonly triggerHost: string;
  private readonly requestedPort: number;
  private readonly sendContinuity: (msg: ContinuityMessage) => boolean;
  private readonly runner: CommandRunner;
  private readonly clipboardWriter?: (text: string) => Promise<boolean>;
  private readonly whisperModelPath?: string;
  private readonly onTranscriptCommitted?: (result: DictationCommitResult) => void;
  private readonly onStateChange?: (status: MicReceiverStatus) => void;

  private autoPaste: boolean;
  private targetSink: 'focused_cursor' | 'clipboard' | 'ai_input';
  private readonly defaultSilenceMs: number;
  private readonly whisperInfo: { backend: 'whisper-cli' | 'whisper' | 'none'; binPath: string | null };

  private httpServer: http.Server | null = null;
  private boundPort = 0;

  private phase: LocalDictationPhase = 'IDLE';
  private sessionId: string | null = null;
  private pcmChunks = new Map<number, Buffer>();
  private acceptedChunks = 0;
  private droppedOtherChunks = 0;
  private bufferedPcmBytes = 0;
  private partialTranscript = '';
  private lastTranscript: string | null = null;
  private lastError: string | null = null;
  private sessionSeq = 0;

  constructor(options: MicReceiverOptions) {
    this.hostId = options.hostId;
    this.triggerHost = options.triggerHost ?? '127.0.0.1';
    this.requestedPort = options.triggerPort ?? 8791;
    this.autoPaste = options.autoPaste ?? false;
    this.targetSink = options.defaultTargetSink ?? 'focused_cursor';
    this.defaultSilenceMs = options.defaultSilenceMs ?? 2_200;
    this.whisperModelPath = options.whisperModelPath ?? process.env.CONTEXTOS_WHISPER_MODEL;
    this.sendContinuity = options.sendContinuity;
    this.runner = options.commandRunner ?? defaultCommandRunner;
    this.clipboardWriter = options.clipboardWriter;
    this.onTranscriptCommitted = options.onTranscriptCommitted;
    this.onStateChange = options.onStateChange;
    this.whisperInfo = detectWhisperBinary();
  }

  get triggerUrl(): string | null {
    return this.boundPort > 0 ? `http://${this.triggerHost}:${this.boundPort}/dictate` : null;
  }

  getStatus(): MicReceiverStatus {
    return {
      phase: this.phase,
      sessionId: this.sessionId,
      targetSink: this.targetSink,
      autoPaste: this.autoPaste,
      triggerUrl: this.triggerUrl,
      acceptedChunks: this.acceptedChunks,
      droppedOtherChunks: this.droppedOtherChunks,
      bufferedPcmBytes: this.bufferedPcmBytes,
      partialTranscript: this.partialTranscript,
      lastTranscript: this.lastTranscript,
      lastError: this.lastError,
      whisperBackend: this.whisperInfo.backend,
    };
  }

  async startTriggerServer(): Promise<string> {
    if (this.httpServer) return this.triggerUrl!;

    this.httpServer = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once('error', reject);
      this.httpServer!.listen(this.requestedPort, this.triggerHost, () => {
        this.httpServer!.off('error', reject);
        resolve();
      });
    });

    const addr = this.httpServer.address();
    this.boundPort = typeof addr === 'object' && addr ? addr.port : this.requestedPort;
    return this.triggerUrl!;
  }

  async stopTriggerServer(): Promise<void> {
    if (!this.httpServer) return;
    await new Promise<void>((resolve) => {
      this.httpServer!.close(() => resolve());
    });
    this.httpServer = null;
    this.boundPort = 0;
  }

  startDictation(opts: {
    initiator?: 'desktop_button' | 'desktop_hotkey' | 'ring_gesture' | 'studio';
    targetSink?: 'focused_cursor' | 'clipboard' | 'ai_input';
    autoPaste?: boolean;
    autoEndpointSilenceMs?: number;
  } = {}): { ok: boolean; sessionId?: string; error?: string } {
    if (this.phase !== 'IDLE') {
      return { ok: false, sessionId: this.sessionId ?? undefined, error: `Already in phase ${this.phase}` };
    }

    const sessionId = `mac_mic_${Date.now().toString(36)}_${++this.sessionSeq}`;
    if (opts.targetSink) this.targetSink = opts.targetSink;
    if (opts.autoPaste !== undefined) this.autoPaste = opts.autoPaste;

    this.resetSessionBuffers();
    this.sessionId = sessionId;
    this.phase = 'REQUESTING';
    this.lastError = null;

    const sent = this.sendContinuity({
      type: 'MIC_HANDOFF_REQ',
      sessionId,
      targetHostId: this.hostId,
      initiator: opts.initiator ?? 'desktop_hotkey',
      targetSink: this.targetSink,
      autoEndpointSilenceMs: opts.autoEndpointSilenceMs ?? this.defaultSilenceMs,
    });

    if (!sent) {
      this.phase = 'IDLE';
      this.sessionId = null;
      this.lastError = 'RELAY_DISCONNECTED';
      this.emitState();
      return { ok: false, error: 'Relay WebSocket is not connected' };
    }

    this.emitState();
    return { ok: true, sessionId };
  }

  async stopAndCommitDictation(explicitFinalText?: string): Promise<DictationCommitResult | null> {
    if (this.phase === 'IDLE' || !this.sessionId) return null;
    const sid = this.sessionId;
    this.phase = 'FINALIZING';
    this.emitState();

    const result = await this.finalizeSession(sid, explicitFinalText);
    this.sendContinuity({
      type: 'MIC_HANDOFF_COMMIT',
      sessionId: sid,
      finalText: result.finalText || undefined,
    });
    return result;
  }

  cancelDictation(reason = 'USER_CANCELED'): boolean {
    if (this.phase === 'IDLE' || !this.sessionId) return false;
    const sid = this.sessionId;
    this.sendContinuity({
      type: 'MIC_HANDOFF_CANCEL',
      sessionId: sid,
      reason,
    });
    this.resetSessionBuffers();
    this.sessionId = null;
    this.phase = 'IDLE';
    this.lastError = reason;
    this.emitState();
    return true;
  }

  async toggleDictation(opts: {
    initiator?: 'desktop_button' | 'desktop_hotkey' | 'ring_gesture' | 'studio';
    targetSink?: 'focused_cursor' | 'clipboard' | 'ai_input';
    autoPaste?: boolean;
  } = {}): Promise<{ action: 'started' | 'committed'; sessionId: string | null; result?: DictationCommitResult | null; error?: string }> {
    if (this.phase === 'IDLE') {
      const started = this.startDictation(opts);
      return { action: 'started', sessionId: started.sessionId ?? null, error: started.error };
    }
    const sid = this.sessionId;
    const result = await this.stopAndCommitDictation();
    return { action: 'committed', sessionId: sid, result };
  }

  /** Handles inbound Continuity messages pushed from @contextos/relay. */
  async handleInboundMessage(msg: ContinuityMessage): Promise<void> {
    if (msg.type === 'MIC_HANDOFF_REQ' && msg.targetHostId === this.hostId && this.phase === 'IDLE') {
      // Handoff initiated remotely (e.g. R1 ring gesture or iOS Shortcut targeting this Mac)
      this.resetSessionBuffers();
      this.sessionId = msg.sessionId;
      this.targetSink = msg.targetSink;
      this.phase = 'REQUESTING';
      this.lastError = null;
      this.emitState();
      return;
    }

    if (msg.type === 'MIC_HANDOFF_ACK') {
      if (this.sessionId && msg.sessionId !== this.sessionId) return;
      this.sessionId = msg.sessionId;
      this.phase = 'STREAMING';
      this.lastError = null;
      this.emitState();
      return;
    }

    if (msg.type === 'MIC_HANDOFF_NACK') {
      if (this.sessionId && msg.sessionId !== this.sessionId) return;
      this.lastError = msg.reason;
      this.phase = 'IDLE';
      this.sessionId = null;
      this.resetSessionBuffers();
      this.emitState();
      return;
    }

    if (msg.type === 'MIC_PCM_CHUNK') {
      if (this.sessionId !== msg.sessionId) return;
      if (this.phase !== 'STREAMING' && this.phase !== 'REQUESTING') return;
      this.phase = 'STREAMING';

      // Defense-in-depth EC-56 coworker filter
      if (msg.speakerRole === 'other') {
        this.droppedOtherChunks += 1;
        this.emitState();
        return;
      }

      const buf = Buffer.from(msg.pcmBase64, 'base64');
      if (buf.length > 0) {
        this.pcmChunks.set(msg.seq, buf);
        this.acceptedChunks += 1;
        this.bufferedPcmBytes += buf.length;
      }
      return;
    }

    if (msg.type === 'MIC_TRANSCRIPT_DELTA') {
      if (this.sessionId !== msg.sessionId) return;
      this.partialTranscript = msg.partialText;
      this.emitState();
      return;
    }

    if (msg.type === 'MIC_HANDOFF_COMMIT') {
      if (this.sessionId !== msg.sessionId) return;
      await this.finalizeSession(msg.sessionId, msg.finalText);
      return;
    }

    if (msg.type === 'MIC_HANDOFF_CANCEL') {
      if (this.sessionId !== msg.sessionId) return;
      this.lastError = msg.reason ?? 'REMOTE_CANCELED';
      this.phase = 'IDLE';
      this.sessionId = null;
      this.resetSessionBuffers();
      this.emitState();
    }
  }

  // ---------- Internal Transcription & Finalization ----------

  private async finalizeSession(sessionId: string, explicitFinalText?: string): Promise<DictationCommitResult> {
    const orderedChunks = Array.from(this.pcmChunks.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, buf]) => buf);

    const pcmBytes = orderedChunks.reduce((sum, b) => sum + b.length, 0);
    const wavBuffer = pcmBytes > 0 ? buildWavBuffer(orderedChunks, 16_000, 1, 16) : Buffer.alloc(0);

    let finalText = (explicitFinalText ?? '').trim();
    let source: DictationCommitResult['source'] = finalText ? 'commit_payload' : 'empty';

    if (!finalText && wavBuffer.length > 44 && this.whisperInfo.binPath) {
      const transcribed = await this.transcribeWavWithLocalWhisper(wavBuffer);
      if (transcribed) {
        finalText = transcribed.text;
        source = transcribed.source;
      }
    }

    if (!finalText && this.partialTranscript.trim()) {
      finalText = this.partialTranscript.trim();
      source = 'iphone_asr_delta';
    }

    const delivery = await deliverTranscriptToMac(finalText, {
      autoPaste: this.autoPaste,
      targetSink: this.targetSink,
      runner: this.runner,
      clipboardWriter: this.clipboardWriter,
    });

    const result: DictationCommitResult = {
      sessionId,
      finalText,
      source,
      pcmBytes,
      wavBytes: wavBuffer.length,
      copied: delivery.copied,
      pasted: delivery.pasted,
      skippedPasteReason: delivery.skippedPasteReason,
    };

    if (finalText) this.lastTranscript = finalText;
    this.resetSessionBuffers();
    this.sessionId = null;
    this.phase = 'IDLE';
    this.emitState();
    this.onTranscriptCommitted?.(result);
    return result;
  }

  private async transcribeWavWithLocalWhisper(
    wavBuffer: Buffer,
  ): Promise<{ text: string; source: 'whisper_cli' | 'whisper_python' } | null> {
    if (!this.whisperInfo.binPath) return null;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contextos-g2-mic-'));
    const wavPath = path.join(tmpDir, 'capture.wav');
    fs.writeFileSync(wavPath, wavBuffer);

    try {
      if (this.whisperInfo.backend === 'whisper-cli') {
        const modelPath = this.resolveWhisperModelPath();
        if (!modelPath) return null;
        const { stdout } = await execFileAsync(
          this.whisperInfo.binPath,
          ['-m', modelPath, '-f', wavPath, '--no-timestamps', '-nt'],
          { timeout: 25_000 },
        );
        const text = String(stdout ?? '')
          .replace(/\[[^\]]+\]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        return text ? { text, source: 'whisper_cli' } : null;
      }

      if (this.whisperInfo.backend === 'whisper') {
        await execFileAsync(
          this.whisperInfo.binPath,
          [wavPath, '--model', 'base.en', '--output_format', 'txt', '--output_dir', tmpDir],
          { timeout: 30_000 },
        );
        const txtPath = path.join(tmpDir, 'capture.txt');
        if (fs.existsSync(txtPath)) {
          const text = fs.readFileSync(txtPath, 'utf8').replace(/\s+/g, ' ').trim();
          return text ? { text, source: 'whisper_python' } : null;
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  private resolveWhisperModelPath(): string | null {
    const candidates = [
      this.whisperModelPath,
      path.join(os.homedir(), '.cache', 'whisper', 'ggml-base.en.bin'),
      path.join(os.homedir(), '.cache', 'whisper', 'ggml-small.en.bin'),
      '/opt/homebrew/share/whisper-cpp/ggml-base.en.bin',
    ].filter((x): x is string => Boolean(x));

    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  private resetSessionBuffers(): void {
    this.pcmChunks.clear();
    this.acceptedChunks = 0;
    this.droppedOtherChunks = 0;
    this.bufferedPcmBytes = 0;
    this.partialTranscript = '';
  }

  private emitState(): void {
    this.onStateChange?.(this.getStatus());
  }

  // ---------- Local HTTP Trigger Server (`POST http://127.0.0.1:8791/dictate`) ----------

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (method === 'GET' && (pathname === '/status' || pathname === '/health')) {
        this.respondJson(res, 200, this.getStatus());
        return;
      }

      if (method === 'POST' && pathname === '/dictate') {
        const body = (await this.readJsonBody(req)) as {
          action?: 'toggle' | 'start' | 'stop' | 'cancel';
          targetSink?: 'focused_cursor' | 'clipboard' | 'ai_input';
          autoPaste?: boolean;
          autoEndpointSilenceMs?: number;
        };
        const action = body.action ?? 'toggle';

        if (action === 'start') {
          const out = this.startDictation({
            initiator: 'desktop_hotkey',
            targetSink: body.targetSink,
            autoPaste: body.autoPaste,
            autoEndpointSilenceMs: body.autoEndpointSilenceMs,
          });
          this.respondJson(res, out.ok ? 200 : 409, { ...out, status: this.getStatus() });
          return;
        }
        if (action === 'stop') {
          const result = await this.stopAndCommitDictation();
          this.respondJson(res, 200, { ok: Boolean(result), result, status: this.getStatus() });
          return;
        }
        if (action === 'cancel') {
          const canceled = this.cancelDictation('HTTP_CANCELED');
          this.respondJson(res, 200, { ok: canceled, status: this.getStatus() });
          return;
        }

        const toggled = await this.toggleDictation({
          initiator: 'desktop_hotkey',
          targetSink: body.targetSink,
          autoPaste: body.autoPaste,
        });
        this.respondJson(res, toggled.error ? 503 : 200, { ...toggled, status: this.getStatus() });
        return;
      }

      if (method === 'POST' && pathname === '/dictate/start') {
        const out = this.startDictation({ initiator: 'desktop_hotkey' });
        this.respondJson(res, out.ok ? 200 : 409, { ...out, status: this.getStatus() });
        return;
      }

      if (method === 'POST' && pathname === '/dictate/stop') {
        const result = await this.stopAndCommitDictation();
        this.respondJson(res, 200, { ok: Boolean(result), result, status: this.getStatus() });
        return;
      }

      if (method === 'POST' && pathname === '/dictate/cancel') {
        const canceled = this.cancelDictation('HTTP_CANCELED');
        this.respondJson(res, 200, { ok: canceled, status: this.getStatus() });
        return;
      }

      this.respondJson(res, 404, { error: `Unknown route: ${method} ${pathname}` });
    } catch (err) {
      this.respondJson(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
    }
  }

  private respondJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
    const json = JSON.stringify(body);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(json, 'utf8'),
    });
    res.end(json);
  }

  private readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) return resolve({});
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          resolve(typeof parsed === 'object' && parsed !== null ? parsed : {});
        } catch {
          reject(new Error('Invalid JSON body'));
        }
      });
      req.on('error', reject);
    });
  }
}
