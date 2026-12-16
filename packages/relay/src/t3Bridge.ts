/**
 * Native T3 Code Bridge for ContextOS Relay.
 *
 * Connects directly to T3 Code (auto-discovering local `t3` CLI + `http://127.0.0.1:3773`
 * OR pairing against any remote T3 server via `/oauth/token` pairing code) so ContextOS
 * becomes a single unified Even G2 experience — no switching between separate apps!
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

export interface T3UsageMeter {
  provider: string;
  tag: string;
  usedPercent: number;
  reset?: string;
  secondaryTag?: string;
  secondaryUsedPercent?: number;
  secondaryReset?: string;
  free?: number;
  counted?: number;
}

export interface T3ThreadSummary {
  id: string;
  title: string;
  project: string;
  status: 'ask' | 'run' | 'failed' | 'done' | 'idle';
  rawStatus: string;
  needsInput: boolean;
  wants: string;
  pendingRequestId?: string;
  pendingKind?: string;
  updatedAt: string;
  runStartedAt: string | null;
  elapsedLabel: string;
  modelLabel: string;
  branch?: string;
  pinned: boolean;
}

export interface T3PendingPrompt {
  kind: 'approval' | 'question';
  requestId: string;
  what: string;
  detail: string;
  options: Array<{ decision: string; label: string; questionId?: string }>;
}

export interface T3ThreadMessageView {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
  streaming: boolean;
}

export interface T3ThreadDetail {
  thread: T3ThreadSummary;
  messages: T3ThreadMessageView[];
  pending: T3PendingPrompt | null;
  activeStep: string | null;
  readerText: string;
  canOperate: boolean;
}

export interface T3BridgeSnapshot {
  connected: boolean;
  canOperate: boolean;
  origin: string;
  serverLabel: string;
  counts: { ask: number; run: number; failed: number; done: number; total: number };
  threads: T3ThreadSummary[];
  recentlyCompleted: T3ThreadSummary[];
  usage: T3UsageMeter[];
  fetchedAtMs: number;
  error?: string;
}

interface StoredT3Cred {
  origin: string;
  accessToken: string;
  issuedAt: number;
  expiresAt?: number;
  scope: string;
  source: 'local_cli' | 'paired';
  serverLabel?: string;
}

interface RawThreadShell {
  id: string;
  projectId: string;
  title: string;
  status: string;
  pinnedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  deletedAt: string | null;
  pendingRuntimeRequest?: { id: string; kind: string; createdAt: string } | null;
  activityRunStartedAt?: string | null;
  activityRunStatus?: string | null;
  settledOverride?: string | null;
  snoozedUntil?: string | null;
  modelSelection?: { model?: string; instanceId?: string } | null;
  branch?: string | null;
  lineage?: { relationshipToParent?: string | null };
}

interface RawShellSnapshot {
  threads?: RawThreadShell[];
  projects?: Array<{ id: string; title: string }>;
}

interface RawTurnItem {
  id?: string;
  type?: string;
  status?: string;
  requestId?: string | number;
  requestKind?: string;
  prompt?: string;
  reason?: string;
  options?: Array<{ decision: string; label: string }>;
  questions?: Array<{
    id: string;
    header?: string;
    question: string;
    options?: Array<{ label: string; value?: string; description?: string }>;
  }>;
  questionAnswer?: unknown;
  toolName?: string;
  fileName?: string;
  input?: unknown;
  streaming?: boolean;
}

const PROTOCOL_HEADERS = { 'x-t3-orchestration-protocol': '2' };
const LIVE_STATUSES = new Set(['running', 'starting', 'preparing', 'queued']);
const ACTIVE_ITEM_STATUSES = new Set(['pending', 'waiting', 'running', 'idle']);
const APPROVAL_WHAT: Record<string, string> = {
  command: 'Run a command?',
  'file-read': 'Read a file?',
  'file-change': 'Change files?',
  'mcp-elicitation': 'Tool needs input',
  permission: 'Permission needed',
  user_input: 'A question',
  auth_refresh: 'Sign in again',
};

const CLI_CANDIDATES = [
  process.env.T3_CLI,
  path.join(os.homedir(), '.local/bin/t3'),
  path.join(os.homedir(), '.t3/bin/t3'),
  '/opt/homebrew/bin/t3',
  '/usr/local/bin/t3',
].filter((p): p is string => Boolean(p));

function findT3Cli(): string | null {
  for (const candidate of CLI_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}

function formatAgeShort(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts > nowMs) return 'now';
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

function formatModelShort(model: string | undefined): string {
  if (!model) return '';
  const lower = model.toLowerCase();
  if (lower.includes('opus')) return 'Opus';
  if (lower.includes('sonnet')) return 'Sonnet';
  if (lower.includes('haiku')) return 'Haiku';
  if (lower.includes('gemini')) return 'Gemini';
  if (lower.includes('codex')) return 'Codex';
  if (lower.includes('gpt-5') || lower.includes('gpt5')) return 'GPT-5';
  if (lower.includes('o3')) return 'o3';
  return model.split('/').pop()?.slice(0, 14) ?? '';
}

function summarizeToolStep(item: RawTurnItem): string | null {
  if (!item.type || !ACTIVE_ITEM_STATUSES.has(item.status ?? '')) return null;
  if (item.type === 'approval_request') return 'Needs approval';
  if (item.type === 'user_input_request') return 'Asking a question';
  if (item.type === 'command_execution') {
    const cmd = typeof item.input === 'string' ? item.input.replace(/\s+/g, ' ').trim() : '';
    return cmd ? `$ ${cmd.slice(0, 44)}` : 'Running command';
  }
  if (item.type === 'file_change') {
    const base = item.fileName ? path.basename(item.fileName) : 'file';
    return `Editing ${base}`;
  }
  if (item.type === 'dynamic_tool') {
    return `Tool: ${item.toolName ?? 'working'}`;
  }
  if (item.type === 'reasoning') return 'Thinking...';
  if (item.type === 'assistant_message' && item.streaming) return 'Writing reply...';
  return null;
}

export interface T3BridgeOptions {
  t3Origin?: string;
  summaryUrl?: string | null;
  credPath?: string | null;
  nowFn?: () => number;
}

export class T3NativeBridge {
  private readonly defaultOrigin: string;
  private readonly summaryUrl: string | null;
  private readonly credPath: string | null;
  private readonly nowFn: () => number;

  private cred: StoredT3Cred | null = null;
  private cachedSnapshot: T3BridgeSnapshot;
  private lastCliAttemptMs = 0;
  private inflightRefresh: Promise<T3BridgeSnapshot> | null = null;

  constructor(options: T3BridgeOptions = {}) {
    this.defaultOrigin = (options.t3Origin ?? process.env.T3_ORIGIN ?? 'http://127.0.0.1:3773').replace(/\/+$/, '');
    this.summaryUrl = options.summaryUrl ?? null;
    this.credPath =
      options.credPath !== undefined
        ? options.credPath
        : path.join(os.homedir(), '.config/contextos/t3-credential.json');
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.cachedSnapshot = {
      connected: false,
      canOperate: false,
      origin: this.defaultOrigin,
      serverLabel: 'T3 Code',
      counts: { ask: 0, run: 0, failed: 0, done: 0, total: 0 },
      threads: [],
      recentlyCompleted: [],
      usage: [],
      fetchedAtMs: 0,
    };
    this.loadCred();
  }

  private loadCred(): void {
    if (!this.credPath) return;
    try {
      if (!fs.existsSync(this.credPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.credPath, 'utf8')) as Partial<StoredT3Cred>;
      if (parsed.accessToken && parsed.origin) {
        this.cred = {
          origin: parsed.origin.replace(/\/+$/, ''),
          accessToken: parsed.accessToken,
          issuedAt: typeof parsed.issuedAt === 'number' ? parsed.issuedAt : this.nowFn(),
          expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined,
          scope: typeof parsed.scope === 'string' ? parsed.scope : 'orchestration:read orchestration:operate',
          source: parsed.source === 'paired' ? 'paired' : 'local_cli',
          serverLabel: parsed.serverLabel,
        };
      }
    } catch {
      // ignore corrupted file
    }
  }

  private saveCred(cred: StoredT3Cred | null): void {
    this.cred = cred;
    if (!this.credPath) return;
    try {
      if (!cred) {
        if (fs.existsSync(this.credPath)) fs.unlinkSync(this.credPath);
        return;
      }
      fs.mkdirSync(path.dirname(this.credPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.credPath, JSON.stringify(cred, null, 2), { mode: 0o600 });
    } catch {
      // non-fatal
    }
  }

  getLatest(): T3BridgeSnapshot {
    return this.cachedSnapshot;
  }

  private canOperateCred(cred: StoredT3Cred | null): boolean {
    if (!cred) return false;
    return cred.scope.includes('orchestration:operate');
  }

  /** Issues a local T3 bearer token automatically when running on the user's T3 machine. */
  private async ensureLocalToken(force = false): Promise<StoredT3Cred | null> {
    const now = this.nowFn();
    if (!force && this.cred && (!this.cred.expiresAt || now < this.cred.expiresAt - 3_600_000)) {
      return this.cred;
    }
    if (!force && this.cred?.source === 'paired') {
      return this.cred;
    }
    if (!force && now - this.lastCliAttemptMs < 60_000) {
      return this.cred;
    }
    this.lastCliAttemptMs = now;
    const cli = findT3Cli();
    if (!cli) return this.cred;

    // Probe local T3 server descriptor first so we never invoke CLI if T3 isn't running
    let serverLabel = 'T3 Code';
    try {
      const envRes = await fetch(`${this.defaultOrigin}/.well-known/t3/environment`, {
        signal: AbortSignal.timeout(2_500),
      });
      if (!envRes.ok) return this.cred;
      const envData = (await envRes.json()) as { label?: string };
      if (envData.label) serverLabel = envData.label;
    } catch {
      return this.cred;
    }

    try {
      const token = await new Promise<string>((resolve, reject) => {
        execFile(
          cli,
          [
            'auth',
            'session',
            'issue',
            '--scope',
            'orchestration:read',
            '--scope',
            'orchestration:operate',
            '--scope',
            'diagnostics:read',
            '--ttl',
            '30d',
            '--label',
            'contextos-g2-bridge',
            '--token-only',
          ],
          { timeout: 25_000 },
          (err, stdout) => {
            const trimmed = String(stdout ?? '').trim();
            if (err || !/^\S{16,}$/.test(trimmed)) {
              reject(err ?? new Error('No token printed by t3 CLI'));
              return;
            }
            resolve(trimmed);
          },
        );
      });

      const next: StoredT3Cred = {
        origin: this.defaultOrigin,
        accessToken: token,
        issuedAt: now,
        expiresAt: now + 30 * 86_400_000,
        scope: 'orchestration:read orchestration:operate diagnostics:read',
        source: 'local_cli',
        serverLabel,
      };
      this.saveCred(next);
      return next;
    } catch {
      return this.cred;
    }
  }

  /** Universal T3 pairing for ANY user (local or remote T3 server via 1-time pairing code). */
  async pairWithCode(originInput: string, pairingCode: string, label = 'Even ContextOS G2'): Promise<T3BridgeSnapshot> {
    const origin = originInput.trim().replace(/\/+$/, '');
    const code = pairingCode.trim();
    if (!origin || !code) {
      throw new Error('Server URL and pairing code are required.');
    }

    let serverLabel = new URL(origin).host;
    try {
      const descRes = await fetch(`${origin}/.well-known/t3/environment`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (descRes.ok) {
        const desc = (await descRes.json()) as { label?: string };
        if (desc.label) serverLabel = desc.label;
      }
    } catch {
      // continue to token exchange
    }

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: code,
      subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'orchestration:read orchestration:operate diagnostics:read providers:manage',
      client_label: label,
      client_device_type: 'mobile',
    });

    const res = await fetch(`${origin}/oauth/token`, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 400 || res.status === 401
          ? 'Pairing code rejected or expired. Generate a fresh T3 pairing code and retry.'
          : `T3 server returned HTTP ${res.status}`,
      );
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number; scope?: string };
    const now = this.nowFn();
    this.saveCred({
      origin,
      accessToken: data.access_token,
      issuedAt: now,
      expiresAt: now + (data.expires_in ?? 30 * 86_400) * 1000,
      scope: data.scope ?? 'orchestration:read orchestration:operate',
      source: 'paired',
      serverLabel,
    });
    return this.refresh(true);
  }

  disconnect(): void {
    this.saveCred(null);
    this.cachedSnapshot = {
      connected: false,
      canOperate: false,
      origin: this.defaultOrigin,
      serverLabel: 'T3 Code',
      counts: { ask: 0, run: 0, failed: 0, done: 0, total: 0 },
      threads: [],
      recentlyCompleted: [],
      usage: [],
      fetchedAtMs: this.nowFn(),
    };
  }

  private async fetchUsageMeters(): Promise<T3UsageMeter[]> {
    if (!this.summaryUrl) return this.cachedSnapshot.usage;
    try {
      const res = await fetch(this.summaryUrl, { signal: AbortSignal.timeout(1_500) });
      if (!res.ok) return this.cachedSnapshot.usage;
      const data = (await res.json()) as { usage?: T3UsageMeter[] };
      return Array.isArray(data.usage) ? data.usage : this.cachedSnapshot.usage;
    } catch {
      return this.cachedSnapshot.usage;
    }
  }

  async refresh(force = false): Promise<T3BridgeSnapshot> {
    const now = this.nowFn();
    if (!force && this.cachedSnapshot.fetchedAtMs > 0 && now - this.cachedSnapshot.fetchedAtMs < 4_000) {
      return this.cachedSnapshot;
    }
    if (this.inflightRefresh) return this.inflightRefresh;

    this.inflightRefresh = this.doRefresh().finally(() => {
      this.inflightRefresh = null;
    });
    return this.inflightRefresh;
  }

  private async doRefresh(): Promise<T3BridgeSnapshot> {
    const now = this.nowFn();
    const [cred, usage] = await Promise.all([this.ensureLocalToken(false), this.fetchUsageMeters()]);
    if (!cred) {
      this.cachedSnapshot = {
        ...this.cachedSnapshot,
        connected: false,
        canOperate: false,
        usage,
        fetchedAtMs: now,
      };
      return this.cachedSnapshot;
    }

    try {
      let res = await fetch(`${cred.origin}/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1`, {
        headers: {
          authorization: `Bearer ${cred.accessToken}`,
          ...PROTOCOL_HEADERS,
        },
        signal: AbortSignal.timeout(5_000),
      });

      // Auto-renew once if local CLI token was revoked
      if (res.status === 401 && cred.source === 'local_cli') {
        const renewed = await this.ensureLocalToken(true);
        if (renewed) {
          res = await fetch(`${renewed.origin}/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1`, {
            headers: {
              authorization: `Bearer ${renewed.accessToken}`,
              ...PROTOCOL_HEADERS,
            },
            signal: AbortSignal.timeout(5_000),
          });
        }
      }

      if (!res.ok) {
        this.cachedSnapshot = {
          ...this.cachedSnapshot,
          connected: false,
          canOperate: this.canOperateCred(this.cred),
          usage,
          fetchedAtMs: now,
          error: `T3 HTTP ${res.status}`,
        };
        return this.cachedSnapshot;
      }

      const shell = (await res.json()) as RawShellSnapshot;
      const projects = new Map((shell.projects ?? []).map((p) => [p.id, p.title]));
      const rawThreads = (shell.threads ?? []).filter((t) => {
        if (t.archivedAt || t.deletedAt) return false;
        if (t.settledOverride === 'settled') return false;
        if (t.lineage?.relationshipToParent) return false; // skip subagent children
        return true;
      });

      const mapped: T3ThreadSummary[] = rawThreads.map((t) => {
        const effStatus = (t.activityRunStatus ?? t.status ?? 'idle').toLowerCase();
        const pending = t.pendingRuntimeRequest ?? null;
        const needsInput = Boolean(pending);
        const isRunning = !needsInput && LIVE_STATUSES.has(effStatus);
        const isFailed = !needsInput && effStatus === 'failed';
        const updatedMs = Date.parse(t.updatedAt);
        const isRecentDone =
          !needsInput &&
          !isRunning &&
          !isFailed &&
          (effStatus === 'completed' || effStatus === 'waiting' || effStatus === 'idle') &&
          Number.isFinite(updatedMs) &&
          now - updatedMs <= 6 * 3_600_000;
        const status: T3ThreadSummary['status'] = needsInput
          ? 'ask'
          : isFailed
            ? 'failed'
            : isRunning
              ? 'run'
              : isRecentDone
                ? 'done'
                : 'idle';
        const wants = pending
          ? APPROVAL_WHAT[pending.kind] ?? 'Waiting for you'
          : isFailed
            ? 'Run failed'
            : isRunning
              ? 'Running'
              : isRecentDone
                ? 'Completed'
                : 'Idle';
        const refTs = isRunning ? (t.activityRunStartedAt ?? t.updatedAt) : t.updatedAt;
        return {
          id: t.id,
          title: (t.title || 'Untitled thread').trim(),
          project: projects.get(t.projectId) ?? '',
          status,
          rawStatus: effStatus,
          needsInput,
          wants,
          pendingRequestId: pending?.id,
          pendingKind: pending?.kind,
          updatedAt: t.updatedAt,
          runStartedAt: isRunning ? (t.activityRunStartedAt ?? t.updatedAt) : null,
          elapsedLabel: formatAgeShort(refTs, now),
          modelLabel: formatModelShort(t.modelSelection?.model),
          branch: t.branch ?? undefined,
          pinned: Boolean(t.pinnedAt),
        };
      });

      const rankWeight = (s: T3ThreadSummary['status']): number =>
        s === 'ask' ? 0 : s === 'failed' ? 1 : s === 'run' ? 2 : s === 'done' ? 3 : 4;

      mapped.sort((a, b) => {
        const rw = rankWeight(a.status) - rankWeight(b.status);
        if (rw !== 0) return rw;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      });

      const recentlyCompleted = mapped
        .filter((t) => t.status === 'done')
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .slice(0, 5);

      const counts = {
        ask: mapped.filter((t) => t.status === 'ask').length,
        run: mapped.filter((t) => t.status === 'run').length,
        failed: mapped.filter((t) => t.status === 'failed').length,
        done: recentlyCompleted.length,
        total: mapped.length,
      };

      this.cachedSnapshot = {
        connected: true,
        canOperate: this.canOperateCred(this.cred),
        origin: cred.origin,
        serverLabel: cred.serverLabel ?? 'T3 Code',
        counts,
        threads: mapped.slice(0, 20),
        recentlyCompleted,
        usage,
        fetchedAtMs: now,
      };
      return this.cachedSnapshot;
    } catch (err) {
      this.cachedSnapshot = {
        ...this.cachedSnapshot,
        connected: false,
        canOperate: this.canOperateCred(this.cred),
        usage,
        fetchedAtMs: now,
        error: err instanceof Error ? err.message : 'T3 unreachable',
      };
      return this.cachedSnapshot;
    }
  }

  /** Fetches full bounded conversation + active pending approval/question for one T3 thread. */
  async getThreadDetail(threadId: string): Promise<T3ThreadDetail> {
    const cred = await this.ensureLocalToken(false);
    if (!cred) throw new Error('T3 Code is not connected.');

    const res = await fetch(
      `${cred.origin}/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?compactTurnItems=1&dedupeBodies=1`,
      {
        headers: {
          authorization: `Bearer ${cred.accessToken}`,
          ...PROTOCOL_HEADERS,
        },
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) throw new Error(`Failed to load thread (HTTP ${res.status})`);

    const raw = (await res.json()) as {
      projection?: {
        messages?: Array<{
          id?: string | number;
          role?: string;
          text?: string;
          streaming?: boolean;
          createdAt?: string;
        }>;
        turnItems?: RawTurnItem[];
      };
      turnItems?: RawTurnItem[];
    };

    const existing = this.cachedSnapshot.threads.find((t) => t.id === threadId);
    const thread: T3ThreadSummary = existing ?? {
      id: threadId,
      title: 'T3 Thread',
      project: '',
      status: 'idle',
      rawStatus: 'idle',
      needsInput: false,
      wants: '',
      updatedAt: new Date(this.nowFn()).toISOString(),
      runStartedAt: null,
      elapsedLabel: 'now',
      modelLabel: '',
      pinned: false,
    };

    const rawMsgs = raw.projection?.messages ?? [];
    const messages: T3ThreadMessageView[] = rawMsgs
      .filter((m) => typeof m.text === 'string' && m.text.trim().length > 0)
      .slice(-8)
      .map((m, idx) => ({
        id: String(m.id ?? idx),
        role: m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant',
        text: (m.text ?? '').trim(),
        createdAt: m.createdAt ?? '',
        streaming: Boolean(m.streaming),
      }));

    const items = raw.projection?.turnItems ?? raw.turnItems ?? [];
    let pending: T3PendingPrompt | null = null;
    let activeStep: string | null = null;

    for (const item of items) {
      const step = summarizeToolStep(item);
      if (step) activeStep = step;
      if (item.requestId !== undefined && item.requestId !== null && ACTIVE_ITEM_STATUSES.has(item.status ?? '')) {
        const reqId = String(item.requestId);
        if (item.type === 'approval_request') {
          pending = {
            kind: 'approval',
            requestId: reqId,
            what: APPROVAL_WHAT[item.requestKind ?? ''] ?? 'Approval needed',
            detail: (item.prompt || item.reason || '').trim(),
            options:
              item.options && item.options.length > 0
                ? item.options.map((o) => ({ decision: o.decision, label: o.label }))
                : [
                    { decision: 'accept', label: 'Allow' },
                    { decision: 'acceptForSession', label: 'Allow Session' },
                    { decision: 'decline', label: 'Deny' },
                  ],
          };
        } else if (item.type === 'user_input_request' && item.questions?.length && item.questionAnswer === undefined) {
          const q = item.questions[0]!;
          pending = {
            kind: 'question',
            requestId: reqId,
            what: q.header || 'Question',
            detail: q.question,
            options: (q.options ?? []).map((opt) => ({
              decision: opt.value ?? opt.label,
              label: opt.label,
              questionId: q.id,
            })),
          };
        }
      }
    }

    // Fallback pending prompt from thread shell metadata if bounded turnItems omitted it
    if (!pending && thread.pendingRequestId) {
      pending = {
        kind: thread.pendingKind === 'user_input' ? 'question' : 'approval',
        requestId: thread.pendingRequestId,
        what: thread.wants || 'Needs attention',
        detail: `${thread.title} is waiting for your confirmation.`,
        options: [
          { decision: 'accept', label: 'Allow' },
          { decision: 'acceptForSession', label: 'Allow Session' },
          { decision: 'decline', label: 'Deny' },
        ],
      };
    }

    // Format clean Even News-style scrollable transcript for G2 60Hz reading
    const sections: string[] = [];
    if (pending) {
      sections.push(`[NEEDS YOU] ${pending.what}\n${pending.detail}`);
    } else if (activeStep) {
      sections.push(`[LIVE] ${activeStep}`);
    }
    for (const msg of messages.slice(-4).reverse()) {
      const prefix = msg.role === 'user' ? 'YOU:' : 'AGENT:';
      const cleaned = msg.text.replace(/```[\s\S]*?```/g, '[code block]').replace(/\s+/g, ' ').trim();
      sections.push(`${prefix} ${cleaned.slice(0, 420)}`);
    }
    const readerText =
      sections.length > 0 ? sections.join('\n\n') : `${thread.title}\nNo messages yet.`;

    return {
      thread,
      messages,
      pending,
      activeStep,
      readerText,
      canOperate: this.canOperateCred(cred),
    };
  }

  /** Executes one T3 orchestration WebSocket RPC call (approve, answer, steer, stop, settle). */
  private async rpcCall<T = unknown>(tag: string, payload: unknown): Promise<T> {
    const cred = await this.ensureLocalToken(false);
    if (!cred) throw new Error('T3 Code is not connected.');
    if (!this.canOperateCred(cred)) {
      throw new Error('Connected T3 session is read-only. Re-pair with operate scope.');
    }

    const ticketRes = await fetch(`${cred.origin}/api/auth/websocket-ticket`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cred.accessToken}`,
        'content-type': 'application/json',
        ...PROTOCOL_HEADERS,
      },
      body: '{}',
      signal: AbortSignal.timeout(5_000),
    });
    if (!ticketRes.ok) {
      throw new Error(`T3 ticket failed (HTTP ${ticketRes.status})`);
    }
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const wsUrl = `${cred.origin.replace(/^http/, 'ws')}/ws?${new URLSearchParams({
      clientSurface: 'mobile',
      clientDeviceType: 'mobile',
      connectionMethod: 'direct',
      orchestrationProtocol: '2',
      wsTicket: ticket,
    }).toString()}`;

    return new Promise<T>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const reqId = `ctx-${crypto.randomUUID().slice(0, 8)}`;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error('T3 RPC timed out'));
      }, 12_000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ _tag: 'Request', id: reqId, tag, payload, headers: [] }));
      });
      ws.on('message', (raw) => {
        try {
          const frame = JSON.parse(String(raw)) as {
            _tag?: string;
            requestId?: string;
            exit?: { _tag?: string; value?: T; cause?: Array<{ error?: { message?: string } }> };
          };
          if (frame._tag !== 'Exit' || String(frame.requestId) !== reqId) return;
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch { /* ignore */ }
          if (frame.exit?._tag === 'Success') {
            resolve(frame.exit.value as T);
          } else {
            const msg = frame.exit?.cause?.find((c) => c.error?.message)?.error?.message ?? 'T3 rejected command';
            reject(new Error(msg));
          }
        } catch {
          // ignore non-json frames
        }
      });
      ws.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async respondToRequest(
    threadId: string,
    requestId: string,
    response: { decision: string } | { answers: Record<string, string | string[]> },
  ): Promise<void> {
    await this.rpcCall('orchestration.dispatchCommand', {
      type: 'runtime-request.respond',
      commandId: crypto.randomUUID(),
      threadId,
      requestId: String(requestId),
      ...('decision' in response ? { decision: response.decision } : { answers: response.answers }),
    });
    void this.refresh(true);
  }

  async sendMessage(threadId: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('Empty message');
    await this.rpcCall('orchestration.dispatchCommand', {
      type: 'message.dispatch',
      commandId: crypto.randomUUID(),
      createdBy: 'user',
      creationSource: 'mobile',
      threadId,
      messageId: crypto.randomUUID(),
      text: trimmed,
      attachments: [],
      deliveryIntent: 'steer',
      dispatchMode: { type: 'start_immediately' },
    });
    void this.refresh(true);
  }

  async stopThread(threadId: string): Promise<void> {
    await this.rpcCall('orchestration.dispatchCommand', {
      type: 'thread.stop',
      commandId: crypto.randomUUID(),
      threadId,
      reason: 'Stopped from Even ContextOS G2',
      stopDelegatedTasks: true,
    });
    void this.refresh(true);
  }

  async settleThread(threadId: string): Promise<void> {
    await this.rpcCall('orchestration.dispatchCommand', {
      type: 'thread.settle',
      commandId: crypto.randomUUID(),
      threadId,
    });
    void this.refresh(true);
  }
}
