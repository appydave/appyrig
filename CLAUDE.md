# CLAUDE.md

AppyRig is the visual layer over OpenRig: a live view of agent teams (rigs, seats, queues, missions)
across David's Macs. It only reads; it never drives a rig.

```
collector (one per Mac, launchd)  ──socket.io /collector──▶  hub (server/, the M2, :7191)  ──▶  browser (client/)
  reads tmux, OpenRig, transcripts      pushes every 3 s          keeps the last state, serves the UI and verbs
```

## Packages (npm workspaces)

| Folder       | Package               | What it is                                                               |
| ------------ | --------------------- | ------------------------------------------------------------------------ |
| `shared/`    | `@appydave/shared`    | The contract: Zod schemas, event names, caps. Bottom layer, imports none |
| `server/`    | `@appydave/server`    | The hub: Express 5 + Socket.IO, stores, verbs (`POST /v1/rpc`)           |
| `client/`    | `@appydave/client`    | React 19 + Vite UI                                                       |
| `collector/` | `@appydave/collector` | Per-Mac reader; adapters in `collector/src/adapters/` only               |

Ports: `.env` `PORT` (hub, 7191 on main) and `CLIENT_URL` (Vite, 7190). Worktrees and QA copies use
their own ports from their `.env`; never change another tree's.

## Layer rules (enforced by `npm run arch:check`)

- client, server and collector never import each other; what two of them need goes in `shared/`.
- client: `app → shell, pages → kit → domain`, `lib/` is a leaf. Business logic lives in `domain/`,
  which imports no UI; pages only wire it.
- collector: adapters never import the builder, pusher or `main`.
- The rule comments in `.dependency-cruiser.cjs` say why and how to fix a violation.

## Commands

```bash
npm run build -w shared   # first, after any change in shared/ (server, client, collector read its dist)
npm test                  # server + client + collector + test:root
npm run lint && npm run typecheck && npm run format:check
npm run api:gen           # after changing a verb; api:check fails when api/ is stale
npm run docs:gates        # after changing a gate's exemptions; a test fails when docs/gates.md is stale
```

The pre-push hook (`lint/hooks/pre-push.mjs`) runs knip, the arch gates, cohesion, coupling, scores,
folders, fast duplicates and typecheck. CI runs those plus oxlint, stylelint, the test-trust gate,
the full tests, coverage and e2e. Never `--no-verify`. Never raise a baseline to get green: the
baselines (`*-baseline.json`, `*-suppressions.json`) may shrink, never grow.

## Add a channel (a new kind of data, collector → hub)

Today one channel touches about seven places (audit 7 Dec, finding 2):

1. Schema and types in `shared/src/<kind>.ts`, exported from `shared/src/index.ts`.
2. The event in `CollectorClientToServerEvents` (`shared/src/events.ts`) and a cap in `HUB_CAPS` (`shared/src/snapshot.ts`).
3. Add the cap to the hub's hand-kept `HUB_CAP_LIST` (`server/src/hub/ingress/collectorIngest.ts`).
   Forget it and the collector silently never sends.
4. Ingest handler there, plus a bounded store in `server/src/hub/stores/`.
5. Reader in `collector/src/adapters/`, a row in `collector/src/pusher/channelTable.ts`, wired in `collector/src/main.ts`.
6. A verb in `server/src/core/verbs.ts` if the UI reads it, then `npm run api:gen`.
7. A test that `safeParse`s the adapter's real output against the hub's schema.

## Add a page

Make `client/src/pages/<name>/index.tsx` exporting `page: PageDef`; add its key to `PageKey`
(`client/src/app/types.ts`), the page to `allPages()` and a group in `NAV_GROUPS` (both in `client/src/app/registry.ts`).
Logic goes in `client/src/domain/<name>/`. `client/src/pages` is at its folder limit
(`folder-baseline.json`): a new page needs a regroup or David's ruling first.

## Pitfalls

- **Runtime data** goes in `<repo root>/data/` (or `DATA_DIR`), never under `src/`: nodemon watches
  `server/src`, so a file written there restarts the server mid-request.
- **Never restart, kill or re-port a server you did not start.** Several worktrees share a Mac, and
  :7191 on the M2 is the live hub. Look with `lsof -nP -iTCP:<port> -sTCP:LISTEN`; never kill by port.
- **Deploy is not yours.** The live hub (`server/scripts/hub-service.sh`) and the collectors
  (`collector/scripts/install.sh`) are launchd jobs; deploys go through the orchestrator. A PR says
  which machines need a rebuild.
- **Hub and collector come from the same main.** The hub's schemas are strict: a field the hub does
  not know refuses the whole push. New fields go behind a cap.
- Problems and fixes: `docs/troubleshooting.md`. Lead decisions D1–D6: `docs/contract.md`.
