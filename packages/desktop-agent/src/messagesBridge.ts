import os from 'node:os';
import path from 'node:path';
import type { CalendarEventItem } from '@contextos/core';
import { defaultCommandRunner, type CommandRunner } from './macSensors.js';

export interface IncomingTextRecord {
  id: string;
  sender: string;
  handle: string;
  body: string;
  channel: 'imessage' | 'sms' | 'other';
  receivedAtMs: number;
}

export interface MessageReplyResult {
  ok: boolean;
  backend: 'messages-applescript' | 'noop';
  error?: string;
}

/**
 * Extracts plain UTF-8 text from macOS Messages `attributedBody` hex blob (Ventura/Sonoma/Tahoe)
 * when the `message.text` column is NULL.
 */
export function extractAttributedBodyText(hexOrRaw: string | null | undefined): string | null {
  if (!hexOrRaw || typeof hexOrRaw !== 'string') return null;
  const trimmed = hexOrRaw.trim();
  if (!trimmed || !/^[0-9a-fA-F]+$/.test(trimmed) || trimmed.length % 2 !== 0) return null;
  try {
    const buf = Buffer.from(trimmed, 'hex');
    const marker = Buffer.from('NSString', 'ascii');
    const idx = buf.indexOf(marker);
    if (idx < 0) return null;
    // Skip past NSString + control header bytes (typically 5 bytes + 1-3 length bytes)
    const slice = buf.subarray(idx + marker.length);
    const plusIdx = slice.indexOf(0x2b); // '+' byte precedes the UTF-8 length byte(s) in typedstream
    if (plusIdx < 0 || plusIdx + 2 >= slice.length) return null;
    let offset = plusIdx + 1;
    let byteLen = slice[offset]!;
    offset += 1;
    if (byteLen === 0x81 && offset + 2 <= slice.length) {
      byteLen = slice.readUInt16LE(offset);
      offset += 2;
    } else if (byteLen === 0x82 && offset + 4 <= slice.length) {
      byteLen = slice.readUInt32LE(offset);
      offset += 4;
    }
    if (byteLen <= 0 || offset + byteLen > slice.length) return null;
    const text = slice.subarray(offset, offset + byteLen).toString('utf8').replace(/\uFFFC/g, '').trim();
    return text || null;
  } catch {
    return null;
  }
}

function cleanSenderName(handle: string): string {
  const h = handle.trim();
  if (!h) return 'Message';
  if (h.includes('@')) {
    const local = h.split('@')[0] ?? h;
    return local
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .slice(0, 24);
  }
  return h.slice(0, 24);
}

/**
 * Universal macOS Messages bridge:
 *  - Watches `~/Library/Messages/chat.db` read-only via `sqlite3` if Full Disk Access is granted
 *    (gracefully stays quiet without crashing if FDA isn't granted; iOS Shortcut `POST /api/message` still works).
 *  - Sends real iMessage/SMS replies safely via `osascript` `on run argv` (zero shell/string injection!).
 */
export class MacMessagesBridge {
  private readonly dbPath: string;
  private readonly runner: CommandRunner;
  private readonly onLog: (msg: string) => void;
  private lastRowId: number | null = null;
  private accessDeniedLogged = false;
  private dbUnavailable = false;

  constructor(options: { dbPath?: string; commandRunner?: CommandRunner; onLog?: (msg: string) => void } = {}) {
    this.dbPath = options.dbPath ?? path.join(os.homedir(), 'Library', 'Messages', 'chat.db');
    this.runner = options.commandRunner ?? defaultCommandRunner;
    this.onLog = options.onLog ?? (() => {});
  }

  async initWatermark(): Promise<boolean> {
    if (process.platform !== 'darwin' || this.dbUnavailable) return false;
    try {
      const { stdout } = await this.runner(
        'sqlite3',
        ['-readonly', this.dbPath, 'SELECT COALESCE(MAX(ROWID), 0) FROM message;'],
        1_500,
      );
      const parsed = Number(stdout.trim());
      if (Number.isFinite(parsed) && parsed >= 0) {
        this.lastRowId = parsed;
        return true;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/authorization denied|unable to open/i.test(msg)) {
        this.dbUnavailable = true;
        if (!this.accessDeniedLogged) {
          this.accessDeniedLogged = true;
          this.onLog(
            '[DesktopAgent] Messages chat.db needs macOS Full Disk Access for auto-watch (or forward texts via iOS Shortcut POST /api/message). Outbound replies still work!',
          );
        }
      }
    }
    return false;
  }

  async pollNewIncoming(): Promise<IncomingTextRecord[]> {
    if (process.platform !== 'darwin' || this.dbUnavailable) return [];
    if (this.lastRowId === null) {
      const ok = await this.initWatermark();
      if (!ok) return [];
      return [];
    }

    const query = `
      SELECT m.ROWID,
             COALESCE(h.id, ''),
             COALESCE(m.service, 'iMessage'),
             COALESCE(REPLACE(REPLACE(m.text, char(10), ' '), char(13), ' '), ''),
             COALESCE(HEX(m.attributedBody), '')
      FROM message m
      LEFT JOIN handle h ON m.handle_id = h.ROWID
      WHERE m.ROWID > ${Math.floor(this.lastRowId)}
        AND m.is_from_me = 0
      ORDER BY m.ROWID ASC
      LIMIT 10;
    `.replace(/\s+/g, ' ');

    try {
      const { stdout } = await this.runner('sqlite3', ['-readonly', '-separator', '|||', this.dbPath, query], 1_800);
      const lines = stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return [];

      const out: IncomingTextRecord[] = [];
      for (const line of lines) {
        const [rowRaw, handleRaw, serviceRaw, textRaw, attrHex] = line.split('|||');
        const rowId = Number(rowRaw);
        if (Number.isFinite(rowId) && rowId > (this.lastRowId ?? 0)) {
          this.lastRowId = rowId;
        }
        const handle = (handleRaw ?? '').trim();
        const body = (textRaw ?? '').trim() || extractAttributedBodyText(attrHex) || '';
        if (!handle || !body) continue;

        const svcLower = (serviceRaw ?? '').toLowerCase();
        const channel: IncomingTextRecord['channel'] = svcLower.includes('sms') ? 'sms' : 'imessage';
        out.push({
          id: `imsg_${rowId}`,
          sender: cleanSenderName(handle),
          handle,
          body: body.slice(0, 280),
          channel,
          receivedAtMs: Date.now(),
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * Sends a real iMessage/SMS reply via macOS Messages.app using argv parameters (zero injection).
   */
  async sendReply(params: {
    handle: string;
    replyText: string;
    channel?: 'imessage' | 'sms' | 'whatsapp' | 'other';
  }): Promise<MessageReplyResult> {
    if (process.platform !== 'darwin') {
      return { ok: false, backend: 'noop', error: 'Messages.app reply requires macOS' };
    }
    const handle = params.handle.trim();
    const replyText = params.replyText.trim();
    if (!handle || !replyText) {
      return { ok: false, backend: 'noop', error: 'Missing recipient handle or reply text' };
    }

    const script = [
      'on run argv',
      '  set targetHandle to item 1 of argv',
      '  set msgBody to item 2 of argv',
      '  tell application "Messages"',
      '    try',
      '      set targetService to 1st account whose service type = iMessage',
      '      set targetBuddy to participant targetHandle of targetService',
      '      send msgBody to targetBuddy',
      '      return "OK_IMESSAGE"',
      '    on error',
      '      try',
      '        set smsService to 1st account whose service type = SMS',
      '        set smsBuddy to participant targetHandle of smsService',
      '        send msgBody to smsBuddy',
      '        return "OK_SMS"',
      '      on error errMsg',
      '        return "ERR:" & errMsg',
      '      end try',
      '    end try',
      '  end tell',
      'end run',
    ].join('\n');

    try {
      const { stdout } = await this.runner('osascript', ['-e', script, '--', handle, replyText], 4_000);
      const out = stdout.trim();
      if (out === 'OK_IMESSAGE' || out === 'OK_SMS') {
        return { ok: true, backend: 'messages-applescript' };
      }
      return { ok: false, backend: 'messages-applescript', error: out || 'Messages.app did not confirm delivery' };
    } catch (err) {
      return {
        ok: false,
        backend: 'messages-applescript',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * Reads upcoming Calendar.app events in the next 4 hours via fast JXA (zero external deps, macOS native).
 */
export async function readMacCalendarEvents(
  runner: CommandRunner = defaultCommandRunner,
  horizonHours = 4,
): Promise<CalendarEventItem[]> {
  if (process.platform !== 'darwin') return [];
  const jxa = `
    const app = Application('Calendar');
    const now = new Date();
    const startWindow = new Date(now.getTime() - 30 * 60 * 1000);
    const endWindow = new Date(now.getTime() + ${Math.max(1, Math.min(24, horizonHours))} * 3600 * 1000);
    const out = [];
    const cals = app.calendars();
    for (let i = 0; i < cals.length; i++) {
      try {
        const evs = cals[i].events.whose({
          _and: [
            { endDate: { _greaterThan: startWindow } },
            { startDate: { _lessThan: endWindow } }
          ]
        })();
        for (let j = 0; j < evs.length && out.length < 16; j++) {
          const ev = evs[j];
          const title = String(ev.summary() || '').trim();
          if (!title) continue;
          const s = ev.startDate().getTime();
          const e = ev.endDate().getTime();
          const allDay = Boolean(ev.alldayEvent());
          const loc = ev.location() ? String(ev.location()).trim() : '';
          out.push({
            id: String(ev.uid() || (i + '_' + j + '_' + s)),
            title: title.slice(0, 80),
            startMs: s,
            endMs: e,
            isAllDay: allDay,
            isDeclined: false,
            isTentative: false,
            isFocusBlock: /focus|deep work|heads down/i.test(title),
            attendeeCount: 1,
            aiBrief: loc ? loc.slice(0, 80) : undefined
          });
        }
      } catch (e) {}
    }
    JSON.stringify(out);
  `;

  try {
    const { stdout } = await runner('osascript', ['-l', 'JavaScript', '-e', jxa], 4_500);
    const parsed = JSON.parse(stdout.trim() || '[]') as unknown;
    return Array.isArray(parsed) ? (parsed as CalendarEventItem[]) : [];
  } catch {
    return [];
  }
}
