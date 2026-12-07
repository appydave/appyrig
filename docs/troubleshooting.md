# Troubleshooting

Common problems and how to fix them.

---

## EADDRINUSE: address already in use

**Symptom**: Server crashes on startup with:

```
Error: listen EADDRINUSE: address already in use :::7191
```

**Cause A — something already holds the port**: the hub's own launchd job, or another lane's dev server (several share one machine). Find out who it is first; look, don't kill:

```bash
lsof -nP -iTCP:7191 -sTCP:LISTEN   # the hub's port (PORT in .env); use your lane's port for a dev server
```

If it is the hub or a collector, stop or restart it by its launchd label, never by port:

```bash
launchctl kickstart -k gui/$(id -u)/com.appydave.appyrig.hub        # restart the hub
launchctl kickstart -k gui/$(id -u)/com.appydave.appyrig.collector  # restart the collector
launchctl bootout gui/$(id -u)/com.appydave.appyrig.hub             # stop the hub (KeepAlive would restart a plain kill)
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.appydave.appyrig.hub.plist  # start it again
```

If it is a dev server you started, stop it where you started it (`overmind stop`, or Ctrl+C in its terminal).

**Never `kill -9` by port** (`lsof -ti :PORT | xargs kill -9`). It kills whatever holds the port, which on a shared machine may be the live hub or another lane's server, and `-9` gives it no chance to shut down cleanly. It is the suspected cause of the hub's SIGKILL on 5 Dec 2026.

**Cause B — nodemon restart race**: nodemon restarted the server (because a file changed) before the old process fully released the port. This usually means a runtime-written file landed inside `server/src/`, triggering nodemon.

Fix: make sure no server writes happen inside `server/src/`. All runtime data (JSON records, SQLite files, uploads) must go to `<monorepo-root>/data/`. See [Data Directory](#data-directory-files-written-at-runtime-end-up-inside-src).

---

## Data directory: files written at runtime end up inside `src/`

**Symptom**: Every time the server writes a data file, nodemon restarts. You see repeated `[nodemon] restarting due to changes...` in the server log, often followed by EADDRINUSE.

**Cause**: nodemon watches `server/src/**/*.ts`. If data files are written anywhere under `server/src/` (e.g. `server/src/data/records/`), nodemon treats them as source file changes.

**Fix**: Data must live at the monorepo root, not inside any package's `src/`:

```
<app-root>/
├── data/                   ← runtime data goes here
│   └── companies/
│       └── acme-corp-x9q2m.json
├── server/
│   └── src/               ← source code only, nodemon watches this
└── client/
```

**Path construction in `server/src/data/fileStore.ts`**:

```ts
import path from 'path';

// process.cwd() = server/ when nodemon runs, so '../data' = monorepo root /data
const DATA_ROOT = process.env.DATA_DIR ?? path.resolve(process.cwd(), '..', 'data');
```

Override with `DATA_DIR` env var if your deployment has a different layout.

---

## Socket.io connection refused (client can't connect)

**Symptom**: Browser console shows `net::ERR_CONNECTION_REFUSED` for socket.io requests. The `SERVER` indicator in the UI shows disconnected.

**Cause A — server not running**: Check `lsof -i :5501 | grep LISTEN`. If nothing, the server isn't up.

**Cause B — wrong port in env**: Vite proxies `/socket.io` to `VITE_API_URL`. Make sure `client/.env` has the correct server port.

**Cause C — multiple socket connections**: If a React component creates a `socket.io-client` connection directly instead of using the `entitySocket` singleton, you'll get duplicate connections and missed events. Always import from `client/src/sockets/entitySocket.ts`, never call `io()` inside a component or hook.

---

## TypeScript errors after adding a new shared type

**Symptom**: `tsc` errors saying the new type can't be found, even though you added it to `shared/src/types.ts`.

**Fix**: Rebuild shared before server/client:

```bash
npm run build -w shared
```

Or run the full build in dependency order:

```bash
npm run build
```

The full build always rebuilds shared first. In dev (`npm run dev`), shared is compiled on-demand via workspace resolution — but if you add a new export, you may need to restart the dev server once.

---

## `tsc-alias` path aliases not resolving in production build

**Symptom**: Production build fails at runtime with "Cannot find module '@shared/...'" or similar path alias errors.

**Fix**: The server build must run `tsc-alias` after `tsc`:

```bash
tsc && tsc-alias
```

Check `server/package.json` — the `build` script should include both steps. `tsc-alias` rewrites the compiled JS to replace path aliases with relative paths.

---

## Vite HMR not reflecting server changes

**Symptom**: You changed a server file but the browser isn't updating.

**Note**: Vite HMR only applies to the client. Server-side changes require a server restart (handled automatically by nodemon when `.ts` files change). The browser client reconnects automatically via Socket.io's reconnection logic once the server is back up.

If the browser still shows stale data after the server restarted, do a hard refresh (`Cmd+Shift+R`) to clear Vite's module cache.

---

## Hub: `EADDRNOTAVAIL` / "not on this machine yet" at login

**Symptom**: right after a login or reboot the hub log shows lines like

```
100.126.70.25:7191 not on this machine yet (attempt 3, waited 1.5s), retrying in 2s
```

**Cause**: the hub's launchd job starts in the same second as Tailscale, so the Tailscale address in `HUB_BIND_HOSTS` does not exist yet. The hub keeps the addresses it has already bound (localhost serves during the wait) and retries the missing one with backoff (0.5 s doubling to 5 s) for up to 120 s. The 120 s is **per address**: each address that is late gets its own 120 s, so with two late addresses the worst case is about 240 s. This is normal; the longest wait seen was 38 s.

During the wait `/health` on `127.0.0.1` already answers 200, because localhost is bound first. A 200 there does **not** mean the Tailscale address is bound yet: other machines cannot reach the hub until the log shows `Hub listening on … 100.x.x.x:7191`.

If it gives up, it logs `Cannot start the hub … (address still not on this machine after a 120s wait for that address; each address gets its own wait — check HUB_BIND_HOSTS / Tailscale)` and exits; launchd restarts it. Check `tailscale ip -4` matches `HUB_BIND_HOSTS`. Any other bind error (`EADDRINUSE`, `EACCES`) still fails at once, with no wait.

---

## Hub and collector logs

| Log                                    | Written by                                                            |
| -------------------------------------- | --------------------------------------------------------------------- |
| `~/Library/Logs/appyrig-hub.log`       | launchd job `com.appydave.appyrig.hub` (stdout and stderr, same file) |
| `~/Library/Logs/appyrig-collector.log` | the collector's launchd job (stdout and stderr, same file)            |

AppyRig does not rotate these itself. The fleet job `com.appydave.log-rotate` (daily 04:00, `appystack/scripts/rotate-launchd-logs.sh`) rotates every log named in a `~/Library/LaunchAgents` plist once it passes **25 MB**: it copies the file to `<log>.1` and truncates it in place, keeping one old copy (about 50 MB at most per log). Growth is about 55 KB/day per log, so rotation is rare.

**Never rotate these by rename** (`mv log log.1`): launchd holds the file open with `O_APPEND` and keeps writing to the renamed file. Copy-then-truncate is safe. Do not add a second rotator for the same file: two copy-and-truncate passes can overwrite `.1` with a near-empty copy.
