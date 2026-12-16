/**
 * Production Even G2 + Even R1 Ring Input Normalizer & Glitch Guard.
 *
 * Implements EVERY verified hardware & SDK 0.0.16 quirk:
 *  1. Proto3 zero-value normalization:
 *     - `eventType === undefined` inside a present `sysEvent`/`textEvent`/`listEvent` -> `CLICK_EVENT (0)`
 *     - `listEvent.currentSelectItemIndex === undefined` -> `0`
 *  2. Dual hardware + simulator routing:
 *     - Real G2 hardware delivers taps/double-taps/long-presses on `sysEvent` and scroll boundaries
 *       on `textEvent`, while simulator builds may emit text clicks on `textEvent`. Both work seamlessly.
 *  3. Exact `EventSourceType` extraction (`TOUCH_EVENT_FROM_RING`, `GLASSES_R`, `GLASSES_L`,
 *     including exact SDK typo `TOUCH_EVENT_FORM_DUMMY_NULL`).
 *  4. Asymmetric scroll debounce: 320ms same direction, 50ms direction reversal.
 *  5. 80ms post-`textContainerUpgrade` phantom-scroll suppression.
 *  6. 110ms post-tap scroll crosstalk suppression + tap dedupe (90ms click / 140ms double / 220ms post-2x cooldown).
 *  7. 600ms duplicate foreground-transition (`FOREGROUND_ENTER` / `FOREGROUND_EXIT`) dedupe.
 */

import {
  EventSourceType,
  OsEventTypeList,
  type AudioEvent,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';

export type NormalizedInputSource = 'ring' | 'glasses_r' | 'glasses_l' | 'studio';

export type NormalizedGestureKind =
  | 'CLICK'
  | 'DOUBLE_CLICK'
  | 'SCROLL_UP'
  | 'SCROLL_DOWN'
  | 'LONG_PRESS'
  | 'LONG_PRESS_RELEASE';

export type NormalizedLifecycleKind =
  | 'FOREGROUND_ENTER'
  | 'FOREGROUND_EXIT'
  | 'ABNORMAL_EXIT'
  | 'SYSTEM_EXIT';

export type NormalizedG2Event =
  | {
      kind: 'gesture';
      gesture: NormalizedGestureKind;
      source: NormalizedInputSource;
      containerKind: 'sys' | 'text' | 'list';
      selectedIndex?: number;
      selectedName?: string;
      timestampMs: number;
    }
  | {
      kind: 'menu';
      itemID: number;
      timestampMs: number;
    }
  | {
      kind: 'lifecycle';
      event: NormalizedLifecycleKind;
      systemExitReasonCode?: number;
      timestampMs: number;
    }
  | {
      kind: 'imu';
      x: number;
      y: number;
      z: number;
      timestampMs: number;
    }
  | {
      kind: 'audio';
      event: AudioEvent;
      timestampMs: number;
    };

export interface GestureGuardTimingConfig {
  scrollSameDirMs: number;
  scrollReverseMs: number;
  postTextUpgradeSuppressMs: number;
  postTapScrollSuppressMs: number;
  singleClickDedupeMs: number;
  doubleClickDedupeMs: number;
  postDoubleClickCooldownMs: number;
  foregroundDedupeMs: number;
}

export const DEFAULT_GESTURE_TIMING: GestureGuardTimingConfig = {
  scrollSameDirMs: 320,
  scrollReverseMs: 50,
  postTextUpgradeSuppressMs: 80,
  postTapScrollSuppressMs: 110,
  singleClickDedupeMs: 90,
  doubleClickDedupeMs: 140,
  postDoubleClickCooldownMs: 220,
  foregroundDedupeMs: 600,
};

function resolveEventType(raw: OsEventTypeList | number | string | undefined): OsEventTypeList {
  // CRITICAL Proto3 zero-value rule: missing eventType on a present event payload means CLICK_EVENT (0)
  if (raw === undefined || raw === null) {
    return OsEventTypeList.CLICK_EVENT;
  }
  if (typeof raw === 'number') {
    return raw as OsEventTypeList;
  }
  const parsed = OsEventTypeList.fromJson(raw);
  return parsed ?? OsEventTypeList.CLICK_EVENT;
}

export function mapEventSource(
  raw: EventSourceType | number | string | undefined,
  fallback: NormalizedInputSource,
): NormalizedInputSource {
  const parsed = raw !== undefined ? EventSourceType.fromJson(raw) ?? (raw as EventSourceType) : undefined;
  switch (parsed) {
    case EventSourceType.TOUCH_EVENT_FROM_RING:
      return 'ring';
    case EventSourceType.TOUCH_EVENT_FROM_GLASSES_R:
      return 'glasses_r';
    case EventSourceType.TOUCH_EVENT_FROM_GLASSES_L:
      return 'glasses_l';
    case EventSourceType.TOUCH_EVENT_FORM_DUMMY_NULL:
    default:
      return fallback;
  }
}

export class G2GestureGuard {
  private readonly cfg: GestureGuardTimingConfig;
  private lastKnownSource: NormalizedInputSource = 'ring';
  private lastTextUpgradeAtMs = -10_000;
  private lastTapAtMs = -10_000;
  private lastSingleClickAtMs = -10_000;
  private lastSingleClickKind: 'sys' | 'text' | 'list' | null = null;
  private lastDoubleClickAtMs = -10_000;
  private lastScrollAtMs = -10_000;
  private lastScrollDir: 'SCROLL_UP' | 'SCROLL_DOWN' | null = null;
  private lastForegroundTs: Record<'FOREGROUND_ENTER' | 'FOREGROUND_EXIT', number> = {
    FOREGROUND_ENTER: -10_000,
    FOREGROUND_EXIT: -10_000,
  };

  constructor(cfg: Partial<GestureGuardTimingConfig> = {}) {
    this.cfg = { ...DEFAULT_GESTURE_TIMING, ...cfg };
  }

  /**
   * Call immediately after every `textContainerUpgrade` so firmware's phantom re-layout
   * scroll events are suppressed for 80ms.
   */
  markTextUpgrade(nowMs = Date.now()): void {
    this.lastTextUpgradeAtMs = nowMs;
  }

  getLastKnownSource(): NormalizedInputSource {
    return this.lastKnownSource;
  }

  /**
   * Normalizes a raw `@evenrealities/even_hub_sdk@0.0.16` `EvenHubEvent` into zero or one
   * deduplicated, hardware-safe `NormalizedG2Event`.
   */
  normalize(event: EvenHubEvent, nowMs = Date.now()): NormalizedG2Event | null {
    // 1. Native contextual menu click (SDK 0.0.14+)
    if (event.menuItemClickEvent) {
      const itemID = event.menuItemClickEvent.itemID;
      if (typeof itemID === 'number' && Number.isInteger(itemID) && itemID > 0) {
        return { kind: 'menu', itemID, timestampMs: nowMs };
      }
      return null;
    }

    // 2. Audio PCM + speakerRole event (SDK 0.0.16)
    if (event.audioEvent) {
      return { kind: 'audio', event: event.audioEvent, timestampMs: nowMs };
    }

    // 3. List container events FIRST (so real hardware taps carry currentSelectItemIndex & Name!)
    if (event.listEvent) {
      const list = event.listEvent;
      const evType = resolveEventType(list.eventType);
      // Proto3 zero-value rule: first list row omits currentSelectItemIndex (0)
      const selectedIndex = list.currentSelectItemIndex ?? 0;
      const selectedName = list.currentSelectItemName;
      return this.filterGesture(evType, this.lastKnownSource, 'list', nowMs, selectedIndex, selectedName);
    }

    // 4. System events (real G2 hardware routes taps, double-taps, long-press, IMU, and lifecycle here)
    if (event.sysEvent) {
      const sys = event.sysEvent;

      // Check IMU data FIRST so a zero/omitted eventType on an IMU frame never becomes CLICK_EVENT
      if (sys.eventType === OsEventTypeList.IMU_DATA_REPORT || sys.imuData !== undefined) {
        const d = sys.imuData;
        if (d && (d.x !== undefined || d.y !== undefined || d.z !== undefined)) {
          return {
            kind: 'imu',
            x: d.x ?? 0,
            y: d.y ?? 0,
            z: d.z ?? 0,
            timestampMs: nowMs,
          };
        }
        return null;
      }

      const evType = resolveEventType(sys.eventType);

      // Lifecycle events
      if (evType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
        if (nowMs - this.lastForegroundTs.FOREGROUND_ENTER < this.cfg.foregroundDedupeMs) {
          return null;
        }
        this.lastForegroundTs.FOREGROUND_ENTER = nowMs;
        return { kind: 'lifecycle', event: 'FOREGROUND_ENTER', timestampMs: nowMs };
      }
      if (evType === OsEventTypeList.FOREGROUND_EXIT_EVENT) {
        if (nowMs - this.lastForegroundTs.FOREGROUND_EXIT < this.cfg.foregroundDedupeMs) {
          return null;
        }
        this.lastForegroundTs.FOREGROUND_EXIT = nowMs;
        return { kind: 'lifecycle', event: 'FOREGROUND_EXIT', timestampMs: nowMs };
      }
      if (evType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
        return { kind: 'lifecycle', event: 'ABNORMAL_EXIT', timestampMs: nowMs };
      }
      if (evType === OsEventTypeList.SYSTEM_EXIT_EVENT) {
        return {
          kind: 'lifecycle',
          event: 'SYSTEM_EXIT',
          systemExitReasonCode: sys.systemExitReasonCode,
          timestampMs: nowMs,
        };
      }

      const source = mapEventSource(sys.eventSource, this.lastKnownSource);
      if (
        sys.eventSource !== undefined &&
        sys.eventSource !== EventSourceType.TOUCH_EVENT_FORM_DUMMY_NULL
      ) {
        this.lastKnownSource = source;
      }

      return this.filterGesture(evType, source, 'sys', nowMs);
    }

    // 5. Text container events (scroll boundaries on real G2 hardware; clicks on older simulator builds)
    if (event.textEvent) {
      const evType = resolveEventType(event.textEvent.eventType);
      return this.filterGesture(evType, this.lastKnownSource, 'text', nowMs);
    }

    return null;
  }

  private filterGesture(
    evType: OsEventTypeList,
    source: NormalizedInputSource,
    containerKind: 'sys' | 'text' | 'list',
    nowMs: number,
    selectedIndex?: number,
    selectedName?: string,
  ): NormalizedG2Event | null {
    if (evType === OsEventTypeList.SCROLL_TOP_EVENT || evType === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
      // Suppress phantom scrolls emitted by firmware re-layout right after textContainerUpgrade
      if (nowMs - this.lastTextUpgradeAtMs < this.cfg.postTextUpgradeSuppressMs) {
        return null;
      }
      // Suppress tap-to-scroll crosstalk right after finger lift
      if (nowMs - this.lastTapAtMs < this.cfg.postTapScrollSuppressMs) {
        return null;
      }

      const dir: 'SCROLL_UP' | 'SCROLL_DOWN' =
        evType === OsEventTypeList.SCROLL_TOP_EVENT ? 'SCROLL_UP' : 'SCROLL_DOWN';

      // Asymmetric debounce: 320ms same direction, 50ms direction reversal
      const minGap =
        this.lastScrollDir === dir ? this.cfg.scrollSameDirMs : this.cfg.scrollReverseMs;
      if (nowMs - this.lastScrollAtMs < minGap) {
        return null;
      }

      this.lastScrollAtMs = nowMs;
      this.lastScrollDir = dir;
      return {
        kind: 'gesture',
        gesture: dir,
        source,
        containerKind,
        selectedIndex,
        selectedName,
        timestampMs: nowMs,
      };
    }

    if (evType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
      if (nowMs - this.lastDoubleClickAtMs < this.cfg.doubleClickDedupeMs) {
        return null;
      }
      this.lastDoubleClickAtMs = nowMs;
      this.lastTapAtMs = nowMs;
      return {
        kind: 'gesture',
        gesture: 'DOUBLE_CLICK',
        source,
        containerKind,
        selectedIndex,
        selectedName,
        timestampMs: nowMs,
      };
    }

    if (evType === OsEventTypeList.CLICK_EVENT) {
      const withinSingleDedupe = nowMs - this.lastSingleClickAtMs < this.cfg.singleClickDedupeMs;
      // NEVER let an ambiguous sysEvent click swallow a listEvent click that carries selectedIndex/Name!
      const allowListOverride = containerKind === 'list' && this.lastSingleClickKind === 'sys';
      if (
        (withinSingleDedupe && !allowListOverride) ||
        nowMs - this.lastDoubleClickAtMs < this.cfg.postDoubleClickCooldownMs
      ) {
        return null;
      }
      this.lastSingleClickAtMs = nowMs;
      this.lastSingleClickKind = containerKind;
      this.lastTapAtMs = nowMs;
      return {
        kind: 'gesture',
        gesture: 'CLICK',
        source,
        containerKind,
        selectedIndex,
        selectedName,
        timestampMs: nowMs,
      };
    }

    if (evType === OsEventTypeList.LONG_PRESS_EVENT) {
      this.lastTapAtMs = nowMs;
      return {
        kind: 'gesture',
        gesture: 'LONG_PRESS',
        source,
        containerKind,
        selectedIndex,
        selectedName,
        timestampMs: nowMs,
      };
    }

    if (evType === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) {
      return {
        kind: 'gesture',
        gesture: 'LONG_PRESS_RELEASE',
        source,
        containerKind,
        selectedIndex,
        selectedName,
        timestampMs: nowMs,
      };
    }

    return null;
  }
}
