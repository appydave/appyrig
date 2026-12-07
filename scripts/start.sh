#!/bin/bash
# AppyStack — Dev Server Launcher
cd "$(dirname "$0")/.."

ENV_FILE=".env"

# ── Helpers ─────────────────────────────────────────────────────────────────

env_val()        { grep "^$1=" "$ENV_FILE" 2>/dev/null | cut -d= -f2- | tr -d '"'; }
port_of_url()    { echo "$1" | grep -oE '[0-9]+$'; }
pid_on_port()    { lsof -ti ":$1" 2>/dev/null || true; }
proc_on_port()   { lsof -i ":$1" 2>/dev/null | grep LISTEN | awk '{print $1" (pid "$2")"}' | head -1; }

# Open a page, except on a build Mac (machines.json "no_show": true, e.g. the M2):
# pages open only on the Mac David is at (David, 3 Dec 2026). Unreadable machines.json → open as before.
open_page() {
  if python3 -c 'import json,os,socket,sys
h=socket.gethostname().split(".")[0].lower()
d=json.load(open(os.path.expanduser(os.environ.get("APPYDAVE_MACHINES_JSON","~/.config/appydave/machines.json"))))
def walk(o):
    if isinstance(o,dict):
        if str(o.get("tailscale_name","")).lower()==h: yield o
        for v in o.values(): yield from walk(v)
    elif isinstance(o,list):
        for v in o: yield from walk(v)
sys.exit(0 if any(m.get("no_show") for m in walk(d)) else 1)' 2>/dev/null; then
    echo "Not opening a browser on $(hostname -s) (build Mac, no_show): $1"
  else
    open "$1"
  fi
}

# ── Validate .env ────────────────────────────────────────────────────────────

if [[ ! -f "$ENV_FILE" ]]; then
  if [[ -f ".env.example" ]]; then
    echo "No .env found — creating one from .env.example ..."
    cp .env.example "$ENV_FILE"
    echo ""
  else
    echo "ERROR: No .env or .env.example file found."
    exit 1
  fi
fi

SERVER_PORT=$(env_val PORT)
CLIENT_URL=$(env_val CLIENT_URL)
CLIENT_PORT=$(port_of_url "$CLIENT_URL")

if [[ -z "$SERVER_PORT" || -z "$CLIENT_PORT" ]]; then
  echo "ERROR: Could not read PORT or CLIENT_URL from .env"
  exit 1
fi

# ── Banner ───────────────────────────────────────────────────────────────────

echo ""
echo "══════════════════════════════════════════════"
echo "  AppyStack — Dev Server"
echo "  client: http://localhost:${CLIENT_PORT}  server: http://localhost:${SERVER_PORT}"
echo "══════════════════════════════════════════════"
echo ""

# ── Warn on shell PORT conflict ──────────────────────────────────────────────

if [[ -n "${PORT:-}" && "$PORT" != "$SERVER_PORT" ]]; then
  echo "WARNING: Shell has PORT=$PORT but .env says PORT=$SERVER_PORT"
  echo "  env.ts enables dotenv override at runtime so .env wins — but check your shell config."
  echo ""
fi

# ── Port conflict check ──────────────────────────────────────────────────────
# Never kill by port (C104, C109): on a shared Mac the holder may be the live hub or another
# lane's dev server. Say who holds it and stop; the owner stops it by its own name.

port_busy_help() {
  echo "  Stop it where it was started: overmind stop, Ctrl+C in its terminal, or (only if it is yours to restart) by its launchd label; :7191 on the M2 is the live hub: leave it"
  echo "  (see docs/troubleshooting.md, EADDRINUSE). This script never kills by port."
}

SERVER_PID=$(pid_on_port "$SERVER_PORT")
if [[ -n "$SERVER_PID" ]]; then
  PROC=$(proc_on_port "$SERVER_PORT")
  echo "Port $SERVER_PORT is in use by: ${PROC:-pid $SERVER_PID}"
  echo ""
  echo "  [1] Open browser (assume it is this app, already running)"
  echo "  [2] Abort"
  echo ""
  read -rp "Choice [1/2]: " choice
  if [[ "${choice:-2}" == "1" ]]; then
    open_page "http://localhost:${CLIENT_PORT}"
    exit 0
  fi
  port_busy_help
  exit 1
fi

CLIENT_PID=$(pid_on_port "$CLIENT_PORT")
if [[ -n "$CLIENT_PID" ]]; then
  PROC=$(proc_on_port "$CLIENT_PORT")
  echo "Port $CLIENT_PORT is in use by: ${PROC:-pid $CLIENT_PID}"
  port_busy_help
  exit 1
fi

# ── Build shared ─────────────────────────────────────────────────────────────

echo "Building shared types..."
npm run build -w shared
echo ""

# ── Self-heal: clear a stale Overmind socket ────────────────────────────────
# A crashed or force-killed session leaves .overmind.sock behind. Overmind then
# refuses to start ("it looks like Overmind is already running") even though
# nothing is. Detect that case and clean it, so start.sh is recoverable.

if [[ -e .overmind.sock ]]; then
  # `overmind status` exits 0 as long as the daemon answers — even when every
  # managed process has died. So check the STATUS column for an actually-running
  # process, not just the exit code, or a zombie session looks "already running".
  if overmind status 2>/dev/null | grep -qw running; then
    echo "Overmind is already running for this project."
    echo "  overmind connect server   — attach to logs"
    echo "  overmind stop             — stop all processes"
    echo ""
    echo "Opening browser..."
    open_page "http://localhost:${CLIENT_PORT}"
    exit 0
  fi
  # Sock present but nothing running → dead/stale session. Shut the daemon down
  # cleanly (so it doesn't linger as an orphan) and clear the socket, then start.
  echo "Found a dead/stale Overmind session — cleaning it up..."
  overmind quit >/dev/null 2>&1 || true
  rm -f .overmind.sock
  echo ""
fi

# ── Launch ───────────────────────────────────────────────────────────────────

echo "Starting via Overmind..."
echo "  overmind connect client  — attach to client logs"
echo "  overmind connect server  — attach to server logs"
echo "  overmind stop            — stop all processes"
echo ""

# Open browser once server health check passes (background)
(
  for _ in {1..15}; do
    sleep 1
    if curl -sf "http://localhost:${SERVER_PORT}/health" > /dev/null 2>&1; then
      open_page "http://localhost:${CLIENT_PORT}"
      break
    fi
  done
) &

overmind start
