# appyrig

> Live view of agent teams across machines

Built on the [AppyStack](https://github.com/appydave/appystack) RVETS template — React, Vite, Express, TypeScript, Socket.io.

---

## Stack

| Layer      | Technology                   | Role                                                                              |
| ---------- | ---------------------------- | --------------------------------------------------------------------------------- |
| Client     | React 19 + Vite 7            | UI on port 7190, proxies `/api`, `/health`, `/socket.io`                          |
| Server     | Express 5 + Socket.io        | REST API + real-time events on port 7191                                          |
| Shared     | TypeScript + Zod             | The snapshot/events contract (Zod schemas) shared by client, server and collector |
| Collector  | Node + Socket.io client      | One per Mac (launchd): reads tmux and OpenRig, pushes to the hub every 3 s        |
| Styling    | TailwindCSS v4               | Utility classes, CSS variables in `client/src/styles/`                            |
| Validation | Zod                          | Server env vars + request body schemas                                            |
| Logging    | Pino + pino-http             | Structured JSON logs, request tracing with UUID                                   |
| Quality    | Vitest + ESLint 9 + Prettier | Tests, linting, formatting across all workspaces                                  |

---

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
# Client: http://localhost:7190
# Server: http://localhost:7191
```

Both processes start concurrently. The client dev server proxies all `/api`, `/health`, and `/socket.io` requests to the Express server — no CORS configuration needed in development.

`npm test` runs the server, client and collector suites and the root tests (`test:root`). Agent guidance, gates and checklists: [CLAUDE.md](CLAUDE.md); docs index: [docs/README.md](docs/README.md).

---

## Port Configuration

| Service          | Port | Config location                    |
| ---------------- | ---- | ---------------------------------- |
| Client (Vite)    | 7190 | `client/vite.config.ts`            |
| Server (Express) | 7191 | `.env`, `server/src/config/env.ts` |
