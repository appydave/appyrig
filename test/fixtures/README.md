---
title: Made-up test data for AppyRig
created: 2026-10-09
timestamp: 2026-12-24T00:00:00Z
---

# AppyRig fixtures

**Purpose**: What the tests of AppyRig (it only watches OpenRig teams, on one Mac or several) read. Each file is laid out like a real capture from the OpenRig daemon, its CLI, a tmux pane or Herdr, and **every value in it is invented**: prompts, queue rows, ids, names, paths, addresses and screen text.

**Rule**: a new fixture taken from a real Mac is made up or scrubbed before it is committed. This repo is public. Check prompts, message bodies, summaries, pane text, paths, names, ids and object keys, not only obvious secrets.

**For Agents**:
- Files are named `<machine>--<source>.<ext>`. Tests use these copies and do not ask a running daemon.
- Read nothing into the text: the prose is filler about a garden shop.
- What is kept as recorded: enum values, states, timestamps, version numbers, model, runtime and tool names, OpenRig's stock names, and terminal UI chrome.
- `synthetic/` was written by hand. Where a `.comment.txt` says a value is a guess, OpenRig never showed it to us.
- The layout follows **OpenRig 0.6.6** (Herdr 0.9.3). When OpenRig changes a shape, a contract test should fail and say so.

## Captured shapes

| File | Source | States shown |
|---|---|---|
| `m2--api-ps.json` | GET /api/ps | all rigs stopped |
| `m2--api-rig-compost-01M4G7K05MC4CYVQA296H3YB8G-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited, no activityState key |
| `m2--api-rig-fernery-claude-01M4E0QN76DK5Y52ST20MZA464-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited |
| `m2--api-rig-fernbed-team-01M4G3N3DZY3AFQB68ARMDA87G-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited |
| `m2--api-rig-kernel-01M4DZNH350F3072C15JGJKFK2-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited |
| `m2--api-rig-sedum-research-01M4G3X8YBWMKF3MZPZK8BDCRD-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited |
| `m2--api-rig-starter-01M4DZPNH3FH1RE6Q5Q077WMC3-nodes.json` | GET /api/rigs/<id>/nodes | recoverable, exited |
| `m2--api-rigs.json` | GET /api/rigs | rig inventory |
| `m2--api-rig-b07-crew-graph.json` | GET /api/rigs/<id>/graph | pods, seats and edges |
| `m2--cli-ps-nodes-full.json` | node listing | all rigs stopped |
| `m2--cli-ps.json` | rig ps --json | the CLI's view of the ps route |
| `m2--cli-queue-list-all.json` | queue listing | open and finished queue rows |
| `m2--cli-scope-mission-ls.json` | mission listing | mission list |
| `roamy--api-ps.json` | GET /api/ps | running, attention_required |
| `roamy--api-rig-kernel-01M4B5W1CNTZHHD8SY77Y03229-nodes.json` | GET /api/rigs/<id>/nodes | idle and working seats |
| `roamy--api-rig-starter-01M4B7FVVPZ6Q6S8E9TAE4PR73-nodes.json` | GET /api/rigs/<id>/nodes | idle and working seats |
| `roamy--api-rigs.json` | GET /api/rigs | rig inventory |
| `roamy--cli-ps-nodes-full.json` | node listing | full node records |
| `roamy--cli-ps.json` | rig ps --json | the CLI's view of the ps route |
| `roamy--cli-queue-list.json` | queue listing | open and finished queue rows |
| `roamy--cli-scope-mission-ls.json` | mission listing | mission list |
| `roamy--herdr-agent-list.json` | herdr agent list | idle agent panes |
| `roamy--tmux-kernel-advisor-lead-idle-claude-footer.ans` | pane capture | idle Claude with footer |
| `roamy--tmux-kernel-operator-agent-idle-codex-prompt.ans` | pane capture | idle Codex prompt |
| `roamy--tmux-kernel-operator-human-working-tui.ans` | pane capture | working |
| `roamy--tmux-kernel-queue-worker-idle-codex-prompt.ans` | pane capture | idle Codex prompt on a blank screen |
| `roamy--tmux-orchestrator-working-subagents.ans` | pane capture | working, subagent list |
| `roamy--tmux-starter-dev-build-idle-claude-footer.ans` | pane capture | idle Claude, suggestion in the input box |
| `roamy--tmux-starter-dev-review-idle-codex-prompt.ans` | pane capture | idle Codex prompt |

Other folders: `brain/` (a mission file and a command-list summary), `frozen/` (a whole fleet update with verb answers, replayed by `?frozen=<name>`), `panes/`, `plans/`, `queues/`, `rigfiles/`, `snapshots/` (rebuilt from the captures with `npm run snapshots:update`), and `openrig-schema-0.6.6.json` (OpenRig's table layout, no rows).

## Synthetic (edited from a capture)

Every state in that folder was made by editing a capture, and its `.comment.txt` names the edit.

## Only seen in synthetic files

- A seat stopped on a permission prompt: both the daemon record and its terminal text.
- Needs-input counts above zero, with either reason string.
- attention_required WITH `recoveryGuidance`.
- A pane in the middle of running a tool.
- A machine that is asleep or unreachable.
- Empty rig list (`[]`).
- Herdr `blocked` / `done` statuses.

Secrets are `<REDACTED>` in these files, as in a real capture that has been swept.
