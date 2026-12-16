# AGENTS.md — Guide for AI Coding Agents Contributing to Even ContextOS

Welcome! **Agent-authored PRs are first-class here.** Whether you are Claude Code, Codex, T3 Code, Cursor, OpenCode, or Antigravity, follow this guide so your PR passes every hardware constraint and merges cleanly on the first review.

---

## 1. The Golden Rule: Config-First Extensibility

**Never delete or break existing default behavior to add a personal preference.**

If you (or the user steering you) want a different HUD layout, card ranking behavior, feed cadence, icon style, or interaction flow:
1. Keep the existing behavior as the backwards-compatible default.
2. Expose your change behind a typed config field / toggle (persisted in `packages/relay/src/connectorStore.ts` + surfaced in `packages/relay/src/connectPortal.ts` or CLI flags / plugin settings).
3. Add unit tests covering **both** the default path and the new config option.

---

## 2. Repository Map

| Package | Responsibility | Key Entry Files |
|---|---|---|
| `packages/core` | 14-state HSMM situation classifier, 50-card context deck, 24-dim personalized bandit, `I(t)` interruptibility gate, continuity contracts | `src/contextCardDeck.ts`, `src/packs/`, `src/fusion/`, `src/personalization/` |
| `packages/relay` | Self-hosted Node/TS HTTP + WS Relay (`:8787`), Even OS 2.5.0 Dashboard Widget composer & `84×84` PNG renderer, Universal 5-min Feed Engine, 42-service Webhook Pool, T3 Code Bridge, `/connect` Safari portal | `src/server.ts`, `src/smartWidgetComposer.ts`, `src/widgetGraphics.ts`, `src/feedEngine.ts`, `src/integrationCatalog.ts`, `src/t3Bridge.ts`, `src/connectPortal.ts`, `src/g2Font.ts` |
| `packages/g2-hud-plugin` | Even Hub WebView plugin (`576×288` optical icon bento + 60Hz native firmware lists/readers + R1 gesture guard) + `public/widget/` | `src/main.ts`, `src/evenNativeHud.ts`, `src/gestureGuard.ts`, `src/hudRenderer.ts`, `src/lvglFormat.ts`, `public/widget/{layout,manifest}.json` |
| `packages/desktop-agent` | Optional macOS/Linux continuity daemon (local media sync, G2 4-mic Voice-to-Cursor dictation, optional notification mirroring) | `src/cli.ts`, `src/macMediaControl.ts`, `src/macNotificationsBridge.ts` |
| `packages/evals` | 5-stage evaluation harness (HSMM accuracy, safety/etiquette locks, 4-persona bandit sweep, latency) | `src/runEvals.ts`, `tests/evals.test.ts` |
| `packages/studio-simulator` | Browser optical G2 HUD simulator & eval inspector (`npm run dev:studio`) | `src/App.tsx` |
| `scripts/pack.mjs` | `.ehpk` packager (`npm run pack:ehpk` public vs `npm run pack:ehpk:personal` via gitignored `.env.personal.local`) | `scripts/pack.mjs` |

---

## 3. Non-Negotiable Even Realities G2 & Even App 2.5.0 Invariants

Breaking any of these will either fail automated tests or cause Even App 2.5.0 to silently reject the build on physical glasses:

1. **Dashboard Widget (`public/widget/layout.json` & `manifest.json`):**
   - `imageObject` containers MUST be **`20–100 px` on each side** (never `> 100 px`, even though full-screen plugin `ImageContainerProperty` allows `200×100`).
   - Every base64 PNG in `defaultData.response` and `/api/widget/data` MUST decode to the **exact `width × height`** declared in `layout.json`.
   - Initial `layout.json` text and `defaultData.response` text fields MUST be **`<= 32 UTF-8 bytes`**.
   - Live `/api/widget/data` text fields MUST be **`<= 512 UTF-8 bytes`** per container (`wideBody` capped at `480 B`).
   - `data.interval` and `notify.interval` MUST be integers **`>= 60`**.
   - Never add fake `"Tap to open"` copy inside widgets — Even OS widgets only expand on tap and do not support custom tap actions.
2. **Full-Screen Plugin (`packages/g2-hud-plugin`):**
   - Call `createStartUpPageContainer` **once** at boot; use `rebuildPageContainer` for screen switches and `textContainerUpgrade` / `updateImageRawData` for in-place refreshes.
   - Always handle `listEvent` **before** `sysEvent`, default missing list index with `?? 0`, and match tapped rows by `selectedName` before `selectedIndex`.
   - Keep Home `layoutKey` keyed on stable row keys (never ticking timers) so 10 s polls never reset R1 scroll focus.
   - Root double-tap MUST call `bridge.shutDownPageContainer(1)` (Even Hub QA requirement).
   - Use only verified G2 firmware glyphs (checked via `@evenrealities/pretext` in `g2Font.ts`); never emit raw color emoji.
   - Keep `textColor` in `2 | 3 | 4` for legibility; black (`#000000`) is transparent/unlit on additive micro-LED waveguides.
3. **Security & Privacy:**
   - Never commit personal domains, Tailscale IPs, LAN IPs (`10.x`, `192.168.x`, `100.64.x`), API keys, or `.env.personal.local`.
   - Any outbound URL fetcher MUST respect SSRF guards (block private/loopback/link-local/metadata ranges by default).
   - Stick strictly to documented, sanctioned Even Hub SDK (`0.0.16`) APIs so the app remains eligible for the public Even Hub store.

---

## 4. Verification Gate (Required Before Opening a PR)

Run from repo root:

```bash
npm run build && npx vitest run
```

All 6 workspaces must build cleanly and all Vitest suites (including the 5-stage eval pipeline and Even 2.5.0 widget schema checks) must pass with zero failures.
