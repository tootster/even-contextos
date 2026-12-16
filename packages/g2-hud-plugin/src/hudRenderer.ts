/**
 * Lean `@evenrealities/even_hub_sdk@0.0.16` G2 Action Overlay Renderer.
 *
 * Uses ONE fast 3-container graphic topology (`1` invisible event-capture text container +
 * `2` centered `256x144` 4-bit PNG image tiles = `512x144` razor-sharp Action Overlay!)
 * so switching between Music Remote, Voice Dictation, and Proactive 3s Cards requires
 * ZERO page rebuilds and ZERO flicker!
 */

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  formatEvenHubPageContainerValidationError,
  validateEvenHubPageContainer,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import type { ActiveCardView, MicHandoffState } from '@contextos/core';
import {
  G2CanvasComposer,
  G2_HEIGHT,
  G2_WIDTH,
  OVERLAY_TILES,
  type ActionOverlayScene,
  type EncodedG2Tile,
} from './g2CanvasEngine.js';
import {
  buildNativeHybridPage,
  paintHybridMirrorCanvas,
  type NativeHybridPageSpec,
} from './evenNativeHud.js';
import { STANDBY_BLANK_CONTENT, formatMenuItem } from './lvglFormat.js';

export const HUD_CANVAS_WIDTH = G2_WIDTH;
export const HUD_CANVAS_HEIGHT = G2_HEIGHT;
export const EVENT_CAPTURE_ID = 1;
export const EVENT_CAPTURE_NAME = 'evt';

export const CONTEXTOS_MENU_IDS = {
  NOW_PLAYING: 1,
  DICTATE_TO_MAC: 2,
  HELPFUL: 3,
  LESS_LIKE_THIS: 4,
  EXIT_CONTEXTOS: 5,
} as const;

export type HudMode = 'standby' | 'hybrid' | 'remote' | 'card' | 'dictation';

export interface HudPreviewState {
  mode: HudMode;
  inForeground: boolean;
  startupComplete: boolean;
  bridgeAttached: boolean;
  lastLatencyMs: number | null;
  lastOp: string;
  frameVersion: number;
  overlayScene: ActionOverlayScene | null;
}

export interface G2HudRendererOptions {
  onFrameCommit?: (timestampMs: number) => void;
  onPreviewUpdate?: (preview: HudPreviewState) => void;
  onLog?: (msg: string) => void;
}

export function buildContextMenu(): MenuContainerProperty {
  return new MenuContainerProperty({
    menuItems: [
      new MenuItemProperty({ itemID: CONTEXTOS_MENU_IDS.NOW_PLAYING, itemName: formatMenuItem('Now Playing') }),
      new MenuItemProperty({ itemID: CONTEXTOS_MENU_IDS.DICTATE_TO_MAC, itemName: formatMenuItem('Dictate to Mac') }),
      new MenuItemProperty({ itemID: CONTEXTOS_MENU_IDS.HELPFUL, itemName: formatMenuItem('Helpful') }),
      new MenuItemProperty({ itemID: CONTEXTOS_MENU_IDS.LESS_LIKE_THIS, itemName: formatMenuItem('Less like this') }),
      new MenuItemProperty({ itemID: CONTEXTOS_MENU_IDS.EXIT_CONTEXTOS, itemName: formatMenuItem('Back to Even OS') }),
    ],
  });
}

function buildInvisibleEventCapture(zOrderIndex?: number): TextContainerProperty {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: HUD_CANVAS_WIDTH,
    height: HUD_CANVAS_HEIGHT,
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    paddingLength: 0,
    containerID: EVENT_CAPTURE_ID,
    containerName: EVENT_CAPTURE_NAME,
    isEventCapture: 1,
    content: STANDBY_BLANK_CONTENT,
    textColor: 0,
    ...(zOrderIndex !== undefined ? { zOrderIndex } : {}),
  });
}

function buildOverlayPage(): RebuildPageContainer {
  return new RebuildPageContainer({
    containerTotalNum: 1 + OVERLAY_TILES.length,
    textObject: [buildInvisibleEventCapture(0)],
    imageObject: OVERLAY_TILES.map(
      (t, idx) =>
        new ImageContainerProperty({
          containerID: t.id,
          containerName: t.name,
          xPosition: t.x,
          yPosition: t.y,
          width: t.w,
          height: t.h,
          zOrderIndex: idx + 1,
        }),
    ),
    menuObject: buildContextMenu(),
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class G2HudRenderer {
  public readonly composer = new G2CanvasComposer();

  private bridge: EvenAppBridge | null = null;
  private readonly opts: G2HudRendererOptions;

  private startupLatched = false;
  private startupSucceeded = false;

  private queue: Promise<void> = Promise.resolve();
  private graphicGen = 0;

  private overlayMounted = false;
  private activeHybridLayoutKey = '';
  private activeHybridSpec: NativeHybridPageSpec | null = null;
  private sentTileHashes = new Map<number, number>();
  private lastTiles: EncodedG2Tile[] = [];

  private mode: HudMode = 'standby';
  private overlayScene: ActionOverlayScene | null = null;
  private frameVersion = 0;

  private inForeground = true;
  private exited = false;
  private pendingExitModal = false;
  private pendingExitModalAtMs = 0;
  private lastLatencyMs: number | null = null;
  private lastOp = 'init';

  constructor(opts: G2HudRendererOptions = {}) {
    this.opts = opts;
  }

  attachBridge(bridge: EvenAppBridge | null): void {
    this.bridge = bridge;
    this.emitPreview();
  }

  getMode(): HudMode {
    return this.mode;
  }

  isInForeground(): boolean {
    return this.inForeground;
  }

  getPreviewState(): HudPreviewState {
    return {
      mode: this.mode,
      inForeground: this.inForeground,
      startupComplete: this.startupSucceeded,
      bridgeAttached: this.bridge !== null,
      lastLatencyMs: this.lastLatencyMs,
      lastOp: this.lastOp,
      frameVersion: this.frameVersion,
      overlayScene: this.overlayScene,
    };
  }

  paintMirror(canvas: HTMLCanvasElement): void {
    if (this.mode === 'hybrid' && this.activeHybridSpec) {
      paintHybridMirrorCanvas(canvas, this.activeHybridSpec);
      return;
    }
    if (this.mode === 'standby') {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        canvas.width = G2_WIDTH;
        canvas.height = G2_HEIGHT;
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, G2_WIDTH, G2_HEIGHT);
      }
      return;
    }
    this.composer.paintGreenMirror(canvas);
  }

  async initStartupPage(): Promise<StartUpPageCreateResult | null> {
    if (this.startupLatched) {
      return this.startupSucceeded ? StartUpPageCreateResult.success : StartUpPageCreateResult.invalid;
    }
    this.startupLatched = true;

    const startupPage = new CreateStartUpPageContainer({
      containerTotalNum: 1,
      textObject: [buildInvisibleEventCapture()],
      menuObject: buildContextMenu(),
    });

    const validation = validateEvenHubPageContainer(startupPage);
    if (!validation.valid) {
      this.log(`Startup validation failed: ${formatEvenHubPageContainerValidationError(validation)}`);
      return StartUpPageCreateResult.invalid;
    }

    if (!this.bridge) {
      this.startupSucceeded = true;
      this.mode = 'standby';
      this.overlayMounted = false;
      this.frameVersion += 1;
      this.emitPreview();
      return StartUpPageCreateResult.success;
    }

    let result: StartUpPageCreateResult = StartUpPageCreateResult.invalid;
    await this.enqueue('createStartUpPageContainer', async () => {
      const t0 = performance.now();
      result = await this.bridge!.createStartUpPageContainer(startupPage);
      this.lastLatencyMs = Math.round(performance.now() - t0);
      this.startupSucceeded = result === StartUpPageCreateResult.success;
      this.mode = 'standby';
      this.overlayMounted = false;
      this.sentTileHashes.clear();
    });
    this.frameVersion += 1;
    this.emitPreview();
    return result;
  }

  /**
   * Renders a hardware-validated Even-OS Native Hybrid screen (`<= 4` containers,
   * `<= 200x100` crisp optical image tiles, native 60Hz `ListContainerProperty` / Even News reader).
   * Avoids resetting native list scroll unless the layout/row signature actually changed!
   */
  async renderHybridPage(spec: NativeHybridPageSpec, forceRebuild = false): Promise<void> {
    const myGen = ++this.graphicGen;
    const prevSpec = this.activeHybridSpec;
    this.mode = 'hybrid';
    this.activeHybridSpec = spec;
    this.frameVersion += 1;
    this.emitPreview();

    if (!this.bridge || !this.inForeground || this.exited) {
      this.activeHybridLayoutKey = spec.layoutKey;
      return;
    }

    const sameLayout = !forceRebuild && this.activeHybridLayoutKey === spec.layoutKey && this.overlayMounted;

    await this.enqueue(`hybrid(${spec.layoutKey.slice(0, 18)})`, async () => {
      if (myGen !== this.graphicGen) return;
      if (!this.bridge || !this.inForeground || this.exited) return;

      const t0 = performance.now();
      if (!sameLayout) {
        const page = buildNativeHybridPage(spec, buildContextMenu());
        const validation = validateEvenHubPageContainer(page);
        if (!validation.valid) {
          this.log(`Hybrid page validation failed: ${formatEvenHubPageContainerValidationError(validation)}`);
          return;
        }
        await this.bridge.rebuildPageContainer(page);
        this.overlayMounted = true;
        this.activeHybridLayoutKey = spec.layoutKey;
        this.sentTileHashes.clear();
        if (spec.images.length > 0) {
          await sleep(75);
        }
      } else {
        // In-place text upgrades ONLY on non-capture containers so native scroll position never resets!
        if (!prevSpec || prevSpec.headerText !== spec.headerText) {
          await this.bridge.textContainerUpgrade(
            new TextContainerUpgrade({
              containerID: 1,
              containerName: 'hdr',
              contentOffset: 0,
              contentLength: spec.headerText.length,
              content: spec.headerText,
            }),
          );
        }
        for (const tb of spec.textBoxes) {
          if (tb.isEventCapture) continue;
          const prevTb = prevSpec?.textBoxes.find((p) => p.id === tb.id);
          if (!prevTb || prevTb.content !== tb.content) {
            await this.bridge.textContainerUpgrade(
              new TextContainerUpgrade({
                containerID: tb.id,
                containerName: tb.name,
                contentOffset: 0,
                contentLength: tb.content.length,
                content: tb.content,
              }),
            );
          }
        }
      }

      for (const tile of spec.images) {
        if (myGen !== this.graphicGen) return;
        if (!this.bridge || !this.inForeground || this.exited) return;
        if (this.sentTileHashes.get(tile.id) === tile.hash) continue;
        await this.bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID: tile.id,
            containerName: tile.name,
            imageData: Array.from(tile.bytes),
          }),
        );
        this.sentTileHashes.set(tile.id, tile.hash);
      }

      this.lastLatencyMs = Math.round(performance.now() - t0);
      this.opts.onFrameCommit?.(Date.now());
    });
    this.emitPreview();
  }

  async renderActionOverlay(scene: ActionOverlayScene): Promise<void> {
    this.mode = 'remote';
    this.activeHybridLayoutKey = '';
    this.activeHybridSpec = null;
    this.overlayScene = scene;
    const tiles = this.composer.renderActionOverlay(scene);
    this.lastTiles = tiles;
    this.frameVersion += 1;
    this.emitPreview();

    await this.commitOverlayTiles(tiles);
  }

  renderCard(card: ActiveCardView | null): void {
    if (!card) {
      if (this.mode === 'card') {
        void this.transitionToStandby();
      }
      return;
    }

    this.mode = 'card';
    const tiles = this.composer.renderToastCard(card);
    this.lastTiles = tiles;
    this.frameVersion += 1;
    this.emitPreview();

    void this.commitOverlayTiles(tiles);
  }

  renderDictationPill(params: {
    hostName: string;
    targetLabel?: string | null;
    elapsedSec: number;
    partialTranscript: string;
    state: MicHandoffState;
    noisyWarning?: boolean;
  }): void {
    this.mode = 'dictation';
    const tiles = this.composer.renderDictation(params);
    this.lastTiles = tiles;
    this.frameVersion += 1;
    this.emitPreview();

    void this.commitOverlayTiles(tiles);
  }

  async transitionToStandby(): Promise<void> {
    if (this.mode === 'standby' && !this.overlayMounted) return;
    const myGen = ++this.graphicGen;
    this.mode = 'standby';
    this.lastTiles = [];
    this.frameVersion += 1;
    this.emitPreview();

    if (!this.bridge || !this.inForeground || this.exited) {
      this.overlayMounted = false;
      this.sentTileHashes.clear();
      return;
    }

    const blankPage = new RebuildPageContainer({
      containerTotalNum: 1,
      textObject: [buildInvisibleEventCapture()],
      menuObject: buildContextMenu(),
    });

    await this.enqueue('rebuildPageContainer(standby)', async () => {
      if (myGen !== this.graphicGen) return;
      if (!this.bridge || !this.inForeground || this.exited) return;
      const t0 = performance.now();
      await this.bridge.rebuildPageContainer(blankPage);
      this.overlayMounted = false;
      this.sentTileHashes.clear();
      this.lastLatencyMs = Math.round(performance.now() - t0);
      this.opts.onFrameCommit?.(Date.now());
    });
    this.emitPreview();
  }

  async requestExitConfirmation(): Promise<boolean> {
    this.pendingExitModal = true;
    this.pendingExitModalAtMs = Date.now();
    this.log('Returning to Even OS via shutDownPageContainer(1)');

    if (!this.bridge) {
      this.lastOp = 'shutDownPageContainer(1)[preview]';
      this.emitPreview();
      return true;
    }

    let ok = false;
    await this.enqueue('shutDownPageContainer(1)', async () => {
      const t0 = performance.now();
      ok = await this.bridge!.shutDownPageContainer(1);
      this.lastLatencyMs = Math.round(performance.now() - t0);
    });
    this.emitPreview();
    return ok;
  }

  handleLifecycleEvent(
    event: 'FOREGROUND_ENTER' | 'FOREGROUND_EXIT' | 'ABNORMAL_EXIT' | 'SYSTEM_EXIT',
    nowMs = Date.now(),
  ): void {
    if (event === 'SYSTEM_EXIT' || event === 'ABNORMAL_EXIT') {
      this.inForeground = false;
      this.pendingExitModal = false;
      this.exited = event === 'SYSTEM_EXIT';
      this.lastOp = event;
      this.emitPreview();
      return;
    }

    if (event === 'FOREGROUND_EXIT') {
      if (this.pendingExitModal && nowMs - this.pendingExitModalAtMs < 15_000) {
        this.pendingExitModal = false;
        this.inForeground = true;
        this.lastOp = 'exit_canceled_recovered';
        this.emitPreview();
        return;
      }
      this.inForeground = false;
      this.lastOp = 'FOREGROUND_EXIT';
      this.emitPreview();
      return;
    }

    if (event === 'FOREGROUND_ENTER') {
      this.exited = false;
      this.inForeground = true;
      this.lastOp = 'FOREGROUND_ENTER';
      if (this.mode === 'hybrid' && this.activeHybridSpec) {
        this.sentTileHashes.clear();
        void this.renderHybridPage(this.activeHybridSpec, true);
      } else if (this.mode !== 'standby' && this.lastTiles.length > 0) {
        this.sentTileHashes.clear();
        void this.commitOverlayTiles(this.lastTiles, true);
      }
      this.emitPreview();
    }
  }

  dispose(): void {
    this.graphicGen += 1;
  }

  private async commitOverlayTiles(tiles: EncodedG2Tile[], forceRebuild = false): Promise<void> {
    const myGen = ++this.graphicGen;
    if (!this.bridge || !this.inForeground || this.exited) {
      this.overlayMounted = true;
      return;
    }

    const needsRebuild = forceRebuild || !this.overlayMounted;
    const page = needsRebuild ? buildOverlayPage() : null;
    if (page) {
      const validation = validateEvenHubPageContainer(page);
      if (!validation.valid) {
        this.log(`Overlay validation failed: ${formatEvenHubPageContainerValidationError(validation)}`);
        return;
      }
    }

    await this.enqueue('overlay(2tile)', async () => {
      if (myGen !== this.graphicGen) return;
      if (!this.bridge || !this.inForeground || this.exited) return;

      const t0 = performance.now();
      if (page) {
        await this.bridge.rebuildPageContainer(page);
        this.overlayMounted = true;
        this.sentTileHashes.clear();
        await sleep(75);
      }

      let sent = 0;
      for (const tile of tiles) {
        if (myGen !== this.graphicGen) return;
        if (!this.bridge || !this.inForeground || this.exited) return;
        if (this.sentTileHashes.get(tile.id) === tile.hash) continue;

        await this.bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID: tile.id,
            containerName: tile.name,
            imageData: Array.from(tile.bytes),
          }),
        );
        this.sentTileHashes.set(tile.id, tile.hash);
        sent += 1;
      }

      if (page || sent > 0) {
        this.lastLatencyMs = Math.round(performance.now() - t0);
        this.opts.onFrameCommit?.(Date.now());
        this.log(`Overlay: ${sent}/${tiles.length} tiles (${this.lastLatencyMs}ms)`);
      }
    });
    this.emitPreview();
  }

  private enqueue(opName: string, task: () => Promise<void>): Promise<void> {
    this.queue = this.queue
      .then(async () => {
        this.lastOp = opName;
        await task();
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.log(`Bridge error [${opName}]: ${message}`);
      });
    return this.queue;
  }

  private emitPreview(): void {
    this.opts.onPreviewUpdate?.(this.getPreviewState());
  }

  private log(msg: string): void {
    this.opts.onLog?.(`[HUD] ${msg}`);
  }
}
