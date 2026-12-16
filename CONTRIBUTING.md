# Contributing to Even ContextOS

**Pull requests are wide open — whether written by hand or built with your favorite coding agent (Claude Code, Codex, T3 Code, Cursor, OpenCode, Antigravity).**

Want a new context card, a new feed source, a HomeLab/consumer webhook integration, or a different HUD layout? Spin up your agent, build it, and open a PR — we'll review it and ship it together.

---

## Core Principle: Make Changes Configurable

If you want to change existing behavior (e.g., widget layout, card priority, rotation cadence, truncation style, quiet-mode sensitivity, or Home dock ordering):

- **Put it behind a clean config option or toggle** (e.g. Relay config in `packages/relay/src/connectorStore.ts`, UI toggle in `/connect`, or plugin setting) so existing defaults stay intact and nobody loses the original functionality.
- Keep everything **self-hostable and generic** — never hardcode personal domains, LAN/Tailscale IPs, or tokens. Put personal values in gitignored `.env.personal.local` and pack with `npm run pack:ehpk:personal`.

---

## Quick Recipes

### 1. Add a New Context Card
- Define the card sprite & evaluator in `packages/core/src/packs/` (or `packages/core/src/contextCardDeck.ts`).
- Wire intake classification rules in `packages/relay/src/signalClassifier.ts` if triggered by webhooks/notifications.
- Add tests in `packages/core/tests/unified50CardDeck.test.ts`.

### 2. Add a New Feed Adapter
- Extend `FeedSourceKind`, `smartBuildFeedSource`, and `fetchSingleSource` in `packages/relay/src/feedEngine.ts`.
- Add unit tests in `packages/relay/src/feedEngine.test.ts` (and keep full-width `g2Font.ts` fitting green).

### 3. Add a New Service Webhook Normalizer
- Add your service entry + normalizer to `packages/relay/src/integrationCatalog.ts`.
- It automatically appears in `/api/integrations` and the `/connect` portal!
- Add a test case in `packages/relay/tests/integrationCatalog.test.ts`.

### 4. Customize the G2 HUD or Dashboard Widget
- Read [`AGENTS.md`](AGENTS.md) first for the strict Even App 2.5.0 Widget limits (`20–100 px` `imageObject`, `<= 32 B` `defaultData`, `<= 512 B` live container text) and G2 hardware scroll/tap rules.
- Preview locally in the browser simulator with `npm run dev:studio`.

---

## Before You Open a PR

```bash
npm run build && npx vitest run
```

1. All 6 workspace packages compile cleanly (`tsc` + `vite`).
2. All unit tests + the 5-stage eval pipeline + Even 2.5.0 widget schema checks pass.
3. No personal URLs, private IPs, or credentials in staged files.
4. Keep your PR description concise — tell us what it adds, what config toggle controls it (if applicable), and drop a screenshot or eval summary if visual!
