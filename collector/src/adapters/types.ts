import type { SpecInfo } from './rig/specs.js';
import type { HealthSample } from './health.js';
import type {
  AccountUsage,
  QueueInfo,
  QueueItem,
  RigSummary,
  Seat,
  ViewerStatus,
} from '@appydave/shared';

/** What the daemon adapter returns: AppyRig-shaped pieces, no OpenRig shapes leak out. */
export interface DaemonRead {
  version: string | null;
  rigs: RigSummary[];
  /** Seats with `tail: null` and `viewerStatus: null`; the builder fills those in. */
  seats: Seat[];
  queue: QueueItem[];
  /** What the queue list leaves out. Absent = the queue was not read (or a fixture). */
  queueInfo?: QueueInfo;
  /** Parts of the daemon read that failed while the rest succeeded; empty/absent = all read. */
  warnings?: string[];
}

export interface TmuxPane {
  session: string;
  paneId: string;
  /** Foreground command of the session's active pane. */
  command: string | null;
  cwd: string | null;
  /** F2 (r1 HIGH): the pane's width in columns; null when tmux did not report it (older output). */
  width?: number | null;
}

export interface ViewerAgent {
  paneId: string;
  agent: string;
  status: ViewerStatus;
  cwd: string | null;
}

/**
 * The four reads a collector makes. The real implementation is `createSources`; tests inject
 * fixture-backed ones. Each read throws on failure: the builder turns a throw into
 * `sources.<name>.ok = false` so "could not read" never looks like "nothing there".
 */
export interface Sources {
  daemon(): Promise<DaemonRead>;
  /** One entry per tmux session (its active pane). Empty when no tmux server runs. */
  tmuxPanes(): Promise<TmuxPane[]>;
  /** Raw pane text with ANSI escapes, unbounded and unredacted (the builder bounds and redacts). */
  capture(paneId: string): Promise<string>;
  viewerAgents(): Promise<ViewerAgent[]>;
  /** The machine's Claude account + latest usage reading (v1.1). Optional: fixtures may omit it. */
  account?(): Promise<AccountUsage | null>;
  /** rig name → its rig.yaml, from the configured spec folders (v1.4). Optional: fixtures may omit it. */
  specs?(): Promise<Map<string, SpecInfo>>;
  /** queue id → message body from the latest queue read (v1.4). Optional: fixtures may omit it. */
  queueBodies?(): Promise<Map<string, string>>;
  /** Machine health (v1.4 · S6), without tmux sessions: the builder adds those. Optional: fixtures omit it. */
  health?(): Promise<HealthSample>;
  /**
   * v2 data channels: one GET against the OpenRig daemon on loopback, parsed JSON. Throws
   * `GET <path> -> HTTP <status>` on a non-2xx reply (404 = the route does not exist). Optional:
   * fixtures omit it, and then the v2 channels send nothing.
   */
  daemonGet?(path: string): Promise<unknown>;
  /** Runs one read-only command with the collector's timeout and environment (v1.4 · S7: `rig --version`). */
  exec?(bin: string, args: string[]): Promise<{ stdout: string; stderr: string; code: number }>;
  /** v1.5 · L1: seat id → its agent spec folder, from the latest daemon read. Optional: fixtures omit it. */
  agentDirs?(): Map<string, string>;
  /** C75: running rig name → the spec file it was launched from, from the latest daemon read. */
  launchPaths?(): Map<string, string>;
  /** D09 W3: seat → raw OpenRig agentRef (`path:…` or `local:…`), for the seat card's role. */
  agentRefs?(): Map<string, string>;
  /**
   * F3: seat id → the newest event (ms) in its Claude Code transcripts, from the latest transcript
   * scan; null before the first scan. Optional: fixtures omit it.
   */
  agentActivity?(): Map<string, number> | null;
}
