# Troubleshooting

Common problems and how to fix them.

---

## EADDRINUSE: address already in use

**Symptom**: Server crashes on startup with:

```
Error: listen EADDRINUSE: address already in use 127.0.0.1:7191
```

**Cause A — something already holds the port**: the hub's own launchd job, or another lane's dev server (several share one machine). Find out who it is first; look, don't kill:

```bash
lsof -nP -iTCP:7191 -sTCP:LISTEN   # the hub's port (PORT in .env); use your lane's port for a dev server
```

If it is the hub or a collector, **leave it alone unless restarting it is your job**: on the M2, :7191 is the live hub that every Mac reports to, and restarts happen only in a deploy with the owner's go. If you are not doing a deploy, stop and tell the orchestrator. When restarting it is your job, stop and start it by its launchd label, never by port. Use `bootout` then `bootstrap`:

```bash
launchctl bootout gui/$(id -u)/com.appydave.appyrig.hub                                 # stop (KeepAlive would restart a plain kill)
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.appydave.appyrig.hub.plist  # start again
```

The same two lines with `com.appydave.appyrig.collector` restart the collector. `bootout` stops the job the documented way: SIGTERM, then SIGKILL only if it has not exited after its `ExitTimeOut` (`man launchd.plist`), so the hub's SIGTERM handler gets to shut down cleanly. If `bootstrap` says `Bootstrap failed: 5: Input/output error`, the old job is usually still being torn down: wait a few seconds and run it again.

Avoid `launchctl kickstart -k`: `man launchctl` only says it will "kill the running instance" and names no signal, and the hub's last exit has shown as -9 (SIGKILL) after deploys that used it (inferred, not proved), so it may give the hub no chance to shut down.

If it is a dev server you started, stop it where you started it (`overmind stop`, or Ctrl+C in its terminal).

**Never `kill -9` by port** (`lsof -ti :PORT | xargs kill -9`). It kills whatever holds the port, which on a shared machine may be the live hub or another lane's server, and `-9` gives it no chance to shut down cleanly. It is the suspected cause of the hub's SIGKILL on 5 Dec 2026.

**Cause B — nodemon restart loop**: a runtime file written under `server/src/` makes nodemon restart the server mid-run. Runtime data belongs in `<repo root>/data/` (or `DATA_DIR`), never under `src/`.

---

## Socket.io connection refused (client can't connect)

**Symptom**: Browser console shows `net::ERR_CONNECTION_REFUSED` for socket.io requests.

**Cause — hub not running**: check `lsof -nP -iTCP:7191 -sTCP:LISTEN` (or your lane's `PORT`). If nothing is listening, the hub is down; see its log below.

---

## TypeScript errors after adding a new shared type

**Symptom**: `tsc` errors saying the new type can't be found, even though you added it to a file in `shared/src/`.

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

The `build` scripts of `server/` and `collector/` run both steps. `tsc-alias` rewrites the compiled JS to replace path aliases with relative paths.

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

**Cause**: the hub's launchd job starts in the same second as Tailscale, so the Tailscale address in `HUB_BIND_HOSTS` does not exist yet. The hub keeps the addresses it has already bound (localhost serves during the wait) and retries the missing one with backoff (1 s doubling to 30 s) for up to 300 s. The 300 s is **per address**: each address that is late gets its own 300 s, so with two late addresses the worst case is about 600 s. This is normal; the longest wait seen was 38 s.

During the wait `/health` on `127.0.0.1` already answers 200, because localhost is bound first. A 200 there does **not** mean the Tailscale address is bound yet: other machines cannot reach the hub until the log shows `Hub listening on … 100.x.x.x:7191`.

If it gives up, it logs `Cannot start the hub … (address still not on this machine after a 300s wait for that address; each address gets its own wait — check HUB_BIND_HOSTS / Tailscale)` and exits; launchd restarts it. Check `tailscale ip -4` matches `HUB_BIND_HOSTS`. Any other bind error (`EADDRINUSE`, `EACCES`) still fails at once, with no wait.

---

## History is empty on a Mac after OpenRig restarts

**Symptom**: the hub holds 0 queue transitions for a Mac while `retained` is in the thousands, and History says no machine has reported any.

**Cause**: after a restart OpenRig answers an old bookmark with HTTP 200, no rows, `nextCursor: null` and a `restartCursor`, not with an error. Collectors from before 30 Dec 2026 kept the dead bookmark.

**Fix**: rebuild that Mac's collector. It now drops what it holds and reads again from the oldest kept row. While a long history is re-read (about 1,500 rows every 20 seconds) the rows shown are older ones; they catch up by themselves. On an old collector, restarting it clears the symptom until OpenRig next restarts.

---

## Hub and collector logs

| Log                                    | Written by                                                            |
| -------------------------------------- | --------------------------------------------------------------------- |
| `~/Library/Logs/appyrig-hub.log`       | launchd job `com.appydave.appyrig.hub` (stdout and stderr, same file) |
| `~/Library/Logs/appyrig-collector.log` | the collector's launchd job (stdout and stderr, same file)            |

AppyRig does not rotate these itself. The fleet job `com.appydave.log-rotate` (daily 04:00, `appystack/scripts/rotate-launchd-logs.sh`) rotates every log named in a `~/Library/LaunchAgents` plist once it passes **25 MB**: it copies the file to `<log>.1` and truncates it in place, keeping one old copy (about 50 MB at most per log). Growth is about 55 KB/day per log, so rotation is rare.

**Never rotate these by rename** (`mv log log.1`): launchd holds the file open with `O_APPEND` and keeps writing to the renamed file. Copy-then-truncate is safe. Do not add a second rotator for the same file: two copy-and-truncate passes can overwrite `.1` with a near-empty copy.
