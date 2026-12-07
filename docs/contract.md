# AppyRig contract

**Purpose**: the decisions behind the seam every part builds against (collector → hub → browser). The schemas themselves are the code in `shared/src/`; this file keeps the reasons. Original build plan: `/Users/davidcruwys/dev/ad/brains/appyrig/plan-2026-10-09-appyrig-build.md` (lead decisions D1–D9; lanes: hub D10–29, collector D30–49, ui D50–69).

**Caps**: the hub tells each collector which optional fields and side channels it understands (`HUB_CAPS` in `shared/src/snapshot.ts`, sent as `hub:caps` on connect and in every snapshot ack); a collector sends a newer field or event only to a hub that listed it, so an older strict hub never refuses it.

## Test tools

- `test/fixtures/snapshots/*.json`: AppyRig-shaped snapshots generated once from raw captures (`roamy` live, `m2` stopped seats, `roamy--blocked` a synthetic permission prompt).
- `npm run fake-collector -- --token <t> [--scenario roamy] [--once]` replays them into a hub. Stop it to test liveness.

## `xtermCount` hook (AC 11)

`window.__appyrig.xtermCount(): number` — live xterm.js Terminal instances (created, not disposed). 0 on the Wall, 1 in Focus, 0 after Esc. Installed in every build mode.

## Ports and `.env`

Each tree's root `.env` sets `PORT` (hub) and `CLIENT_URL` (client dev server); Vite reads both, Playwright reads `PLAYWRIGHT_BASE_URL` and runs its own hub on a temp `DATA_DIR` (never the tree's `data/`). main 7190/7191 · collector 7290 · hub 7300/7301 · ui 7310/7311 · qa-backend 7320/7321 · qa-ui 7330/7331. `HUB_TOKEN` (16+ chars) in `.env`; unset = every collector and browser refused.

Hub-only variables (blank or absent = default):

| Variable         | Default            | What it does                                                                                                                                                                                                                             |
| ---------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HUB_BIND_HOSTS` | `127.0.0.1,::1`    | Comma list of addresses the hub binds on `PORT`; nothing else is bound, and an address that will not bind stops start-up. **The M2 hub needs `HUB_BIND_HOSTS=127.0.0.1,::1,100.126.70.25`** or Roamy and the M4 cannot reach it (AC 15). |
| `DATA_DIR`       | `<repo root>/data` | Holds `snapshots/<machine>.json`, the last-known state a restarted hub serves at once (files 0600). Never under `src/`.                                                                                                                  |

## Lead decisions

- **D1** Zod 4 everywhere (`zod@^4.6.5`), so the vendored fli-core files and the shared schemas use one Zod.
- **D2** The scaffold's `cleanupPort` (`kill -9` on whatever holds the port) is removed. With seven seats on one machine it would kill another lane's or main's server. A busy port now exits 1 with a message.
- **D3** `fleet:update` carries whole machines: `full: true` with every machine on connect, then only changed machines. Client replaces each listed machine by `machine.id`.
- **D4** The pip state is `Seat.status` (`working | idle | blocked | stopped | unknown`), derived by the collector; `blocked` = `needsInput.count > 0` or a viewer-detected approval UI. `attention_required` stays in `lifecycleState`, not a pip.
- **D5** Snapshot fixtures in AppyRig's own shape, not a second parser outside the adapters (plan review M6).
- **D6** ESLint and Prettier ignore OpenRig's runtime files (`.openrig`, `.claude`, `.agents`, `.codex`, `CLAUDE.local.md`); Prettier also ignores `test/fixtures` (it holds no JS or TS, so ESLint needs no ignore for it).

## Running the hub as a service (P6)

`server/scripts/hub-service.sh install | uninstall | status | plist` writes and loads `~/Library/LaunchAgents/com.appydave.appyrig.hub.plist`: absolute `node` path, `NODE_ENV=production`, port 7191, `HUB_BIND_HOSTS=127.0.0.1,::1,100.126.70.25`, `HUB_TOKEN_FILE=~/.config/appyrig/token`, `DATA_DIR=<repo>/data`, `RunAtLoad`, `KeepAlive`, log `~/Library/Logs/appyrig-hub.log`. Needs `npm run build` first and a 0600 token file. Tests pass `--label <other> --port <lane port>` so they never touch the real job; `plist` prints without side effects.

## Collector notes (dev-collector, D30+)

- `QueueItem.summary` is the queue row's own summary when it has one, otherwise the first non-empty line of its body (redacted, at most 160 chars). The body itself never leaves the collector.
- `Seat.blockedDetail` (optional) is the question a blocked terminal is showing, e.g. "Allow this read outside the working directories?"; `blockedReason` keeps the daemon's short reason ("permission prompt"). A hub built from a `shared` without the field refuses such snapshots (strict schema), so hub and collector must come from the same main.
- `sources.daemon.ok=false` with an `error` can accompany seats: a rig or the queue that could not be read is reported, and everything that was read is kept.
- **CLI and API files (collector P4).** `bin/appyrig.mjs <verb> [key=value ...] [--input json] [--json] [--dry-run] [--as <principal>]` calls `POST /v1/rpc` only (plus `/v1/openrpc.json` for `verbs`); `appyrig docs` / `console` print the hub's page URLs. Exit 0 ok, 1 the hub refused, 2 usage or hub unreachable. `npm run api:gen` writes `api/openrpc.json` and `api/reference.html` from the verb registry; `npm run api:check` fails when either is stale and enforces that every verb is a read-only query, that `info.version` is the package version, and that the spec carries no fleet data. The reference page's date is the day its content last changed.
