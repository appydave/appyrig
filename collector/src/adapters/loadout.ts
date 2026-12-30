import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { parse } from 'yaml';
import {
  MEMBER_ENV_NAMES_MAX,
  OpenRig,
  SEAT_DOC_MAX_BYTES,
  TOPOLOGY_DOCS_MAX,
  TOPOLOGY_DOC_MAX_BYTES,
  type AgentSpecView,
  type MemberView,
  MemberViewSchema,
  type TopologyDoc,
  LOADOUT_SKILLS_MAX,
  shortSkillName,
  type LoadoutSkill,
  type SeatDoc,
  type SeatDocId,
  type SeatLoadout,
  type SkillSource,
} from '@appydave/shared';
import { redactDeep, redactString } from '@collector/redact.js';
import { defaultProjectsDir, TranscriptIndex, type TranscriptFile } from './history.js';
import type { SpecInfo } from './rig/specs.js';
import { SentMarks } from '@collector/adapters/narrow/sentMarks.js';

/**
 * v1.5 · L1: what a seat runs with, for the Debug view.
 *
 * Skills: Claude Code writes what it showed the model as an `attachment` line of type
 * `skill_listing` (`skillCount`, `names`, `isInitial`) in the seat's transcript: one full listing,
 * then listings of later additions only. The newest full listing plus its later additions is read
 * (foldListing), by an incremental scan (only bytes appended since the last scan). Each name is
 * then sorted by where it lives on this machine; nothing is guessed from folders alone.
 *
 * Seat documents: a fixed set of names in fixed places (the seat's cwd, its agent spec folder, its
 * rig's spec folder, and RECAP / LEARNED from OpenRig's topology seat folder), all read-only, capped
 * and redacted. The topology chain files at every altitude, the member's rig.yaml entry and its
 * AgentSpec travel beside them (readTopologyDocs, memberOf, agentSpecOf). Folders come from the daemon (cwd,
 * agentRef) and from the collector's configured spec folders, never from a client.
 */

// ── the skills shown: newest full listing + later additions ───────────────────────────────────────────────────

export interface SkillListing {
  at: string;
  skillCount: number;
  isInitial: boolean;
  names: string[];
}

/**
 * What the model has been shown so far. Claude Code writes one full listing (`isInitial: true`),
 * then listings carrying ONLY skills added later (`isInitial: false`, e.g. OpenRig copying role
 * skills in after start). So the set is the last initial listing plus every later delta, not the
 * last line (QA D1: a 307-skill seat read as "1" from its last delta).
 */
export interface ShownSkills extends SkillListing {
  /** The names, initial first, each once. */
  names: string[];
  /** The count shown: the size of the union (ruling, openrig-orch-m4 2026-10-12). */
  skillCount: number;
  /** Claude Code's own `skillCount`s summed over the initial listing and its deltas: a cross-check. */
  reported: number;
  /** True when the set starts from an initial listing (false: only deltas were seen). */
  isInitial: boolean;
  /** How many delta listings were added on top. */
  deltas: number;
  /** When the newest listing in the set was written. */
  at: string;
  /** When the listing that started the set was written (the full one, unless only deltas exist). */
  startedAt: string;
}

/**
 * Which transcript a seat's skills come from, when it has several (rebuilt or resumed): the one
 * whose set starts from the newest full listing. Deltas are never mixed across files (QA, ruling).
 */
export function newerSet(a: ShownSkills, b: ShownSkills | null): boolean {
  if (!b) {
    return true;
  }

  if (a.isInitial !== b.isInitial) {
    return a.isInitial;
  }

  return a.startedAt > b.startedAt || (a.startedAt === b.startedAt && a.at > b.at);
}

/** Folds one listing into the set: an initial listing starts it again; a delta adds to it. */
export function foldListing(cur: ShownSkills | null, l: SkillListing): ShownSkills {
  if (l.isInitial || !cur) {
    const names = [...new Set(l.names)];

    return {
      at: l.at,
      names,
      skillCount: names.length,
      reported: l.skillCount,
      isInitial: l.isInitial,
      deltas: 0,
      startedAt: l.at,
    };
  }

  const names = [...new Set([...cur.names, ...l.names])];

  return {
    at: l.at,
    names,
    skillCount: names.length,
    reported: cur.reported + l.skillCount,
    isInitial: cur.isInitial,
    deltas: cur.deltas + 1,
    startedAt: cur.startedAt,
  };
}

/** A timestamp as ISO text, or null when it is not a date. */
function isoOf(v: unknown): string | null {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
}

const numberOr = (v: unknown, fallback: number): number => (typeof v === 'number' ? v : fallback);

const namesOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string' && n.length > 0) : [];

/** The listing on one transcript line, or null when the line is anything else. */
export function listingOfLine(line: string): SkillListing | null {
  if (!line.includes('"skill_listing"')) {
    return null;
  }

  try {
    const d = JSON.parse(line) as {
      type?: unknown;
      timestamp?: unknown;
      attachment?: { type?: unknown; skillCount?: unknown; isInitial?: unknown; names?: unknown };
    };
    const a = d.attachment;
    const at = isoOf(d.timestamp);

    if (d.type !== 'attachment' || !a || a.type !== 'skill_listing' || !at) {
      return null;
    }

    const names = namesOf(a.names);

    return {
      at,
      skillCount: numberOr(a.skillCount, names.length),
      isInitial: a.isInitial === true,
      names,
    };
  } catch {
    return null;
  }
}

interface ScanState {
  offset: number;
  latest: ShownSkills | null;
  count: number;
}

const BLOCK = 1024 * 1024;

/** Folds every whole line of `chunk` into `s`; returns the unfinished last line, to be read again. */
function foldLines(s: ScanState, chunk: Buffer): Buffer {
  let rest = chunk;
  let nl = rest.indexOf(10);

  while (nl !== -1) {
    const found = listingOfLine(rest.subarray(0, nl).toString('utf8'));

    if (found) {
      s.latest = foldListing(s.latest, found);
      s.count += 1;
    }

    rest = rest.subarray(nl + 1);
    nl = rest.indexOf(10);
  }

  return rest;
}

/**
 * Remembers, per transcript, how far it was read and the skills shown so far (foldListing). A transcript only
 * grows, so each scan reads just the new bytes; a file that shrank is read again from the start.
 * A line still being written (no newline yet) is left for the next scan.
 */
export class ListingTracker {
  private readonly state = new Map<string, ScanState>();

  async latest(file: TranscriptFile): Promise<{ listing: ShownSkills; count: number } | null> {
    let s = this.state.get(file.path);

    if (!s || file.size < s.offset) {
      s = { offset: 0, latest: null, count: 0 };
    }

    if (file.size > s.offset) {
      s = await this.scan(file.path, s, file.size);
    }

    this.state.set(file.path, s);

    return s.latest ? { listing: s.latest, count: s.count } : null;
  }

  private async scan(path: string, from: ScanState, size: number): Promise<ScanState> {
    const s = { ...from };
    const fh = await open(path, 'r');

    try {
      let pos = s.offset;
      let carry: Buffer = Buffer.alloc(0);

      while (pos < size) {
        const buf = Buffer.alloc(Math.min(BLOCK, size - pos));
        const { bytesRead } = await fh.read(buf, 0, buf.length, pos);

        if (bytesRead === 0) {
          break;
        }

        pos += bytesRead;

        carry = foldLines(s, Buffer.concat([carry, buf.subarray(0, bytesRead)]));
      }

      // Only whole lines count as read: an unfinished last line is read again next time.
      s.offset = pos - carry.length;
    } finally {
      await fh.close();
    }

    return s;
  }
}

// ── sorting the listed names ───────────────────────────────────────────────────────────────────

export interface SkillPlaces {
  /** Skill folders (with a SKILL.md) in the seat cwd's `.claude/skills/`. */
  cwd: Set<string>;
  /** Of those, the ones git tracks in the cwd's repo. */
  tracked: Set<string>;
  /** Skill folders in `~/.claude/skills/`. */
  personal: Set<string>;
  /**
   * False when the seat's folder could not be scanned (gone, or not reported): then a name that is
   * not personal or a plugin is `unplaced`, not `builtin`. Absent = true.
   */
  cwdKnown?: boolean;
}

function sourceOf(name: string, places: SkillPlaces): SkillSource {
  if (name.indexOf(':') > 0) {
    return 'plugin';
  }

  if (places.cwd.has(name)) {
    return places.tracked.has(name) ? 'repo' : 'role';
  }

  if (places.personal.has(name)) {
    return 'personal';
  }

  return places.cwdKnown === false ? 'unplaced' : 'builtin';
}

/** Every place a short skill name exists. */
function foundIn(short: string, places: SkillPlaces, pluginShort: Set<string>): SkillSource[] {
  const out: SkillSource[] = [];

  if (places.cwd.has(short)) {
    out.push(places.tracked.has(short) ? 'repo' : 'role');
  }

  if (places.personal.has(short)) {
    out.push('personal');
  }

  if (pluginShort.has(short)) {
    out.push('plugin');
  }

  return out;
}

/** Sorts each listed name by where it came from, and flags names that exist in more than one place. */
export function classifySkills(names: string[], places: SkillPlaces): LoadoutSkill[] {
  const pluginShort = new Set(names.filter((n) => n.includes(':')).map(shortSkillName));

  return [...new Set(names)].slice(0, LOADOUT_SKILLS_MAX).map((name) => {
    const colon = name.indexOf(':');
    const short = shortSkillName(name);
    const source = sourceOf(name, places);
    // A plugin skill is "also in" a plugin only when it is a different plugin's skill of that name.
    const otherPlugins =
      source === 'plugin' &&
      names.some((n) => n !== name && n.includes(':') && shortSkillName(n) === short);
    const alsoIn = foundIn(short, places, pluginShort).filter(
      (w) => w !== source || (w === 'plugin' && otherPlugins)
    );

    return {
      name,
      source,
      plugin: colon > 0 ? name.slice(0, colon) : null,
      alsoIn: [...new Set(alsoIn)],
    };
  });
}

/** Folder names under `dir` that hold a SKILL.md (links followed). Empty when the folder is missing. */
export async function skillFolders(dir: string): Promise<Set<string>> {
  const out = new Set<string>();
  let names: string[];

  try {
    names = await readdir(dir);
  } catch {
    return out;
  }

  for (const n of names) {
    try {
      if ((await stat(join(dir, n, 'SKILL.md'))).isFile()) {
        out.add(n);
      }
    } catch {
      // not a skill folder
    }
  }

  return out;
}

export type Exec = (
  bin: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string; code: number }>;

/** Skill folder names git tracks under `<cwd>/.claude/skills`; isRepo false outside a repo. */
export async function trackedSkills(
  exec: Exec,
  cwd: string
): Promise<{ isRepo: boolean; tracked: Set<string> }> {
  const tracked = new Set<string>();

  try {
    const r = await exec('git', ['-C', cwd, 'ls-files', '-z', '--', '.claude/skills']);

    if (r.code !== 0) {
      return { isRepo: false, tracked };
    }

    for (const p of r.stdout.split('\0')) {
      const m = /^\.claude\/skills\/([^/]+)\//.exec(p);

      if (m) {
        tracked.add(m[1]!);
      }
    }

    return { isRepo: true, tracked };
  } catch {
    return { isRepo: false, tracked };
  }
}

// ── seat documents ─────────────────────────────────────────────────────────────────────────────

const isUnder = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

interface DocSpot {
  path: string;
  /** The real file must stay inside this folder (symlinks resolved). */
  within: string;
}

interface DocFile {
  path: string;
  text: string;
  bytes: number;
  mtime: Date;
  truncated: boolean;
}

/** The real path of a doc spot, or null: absent, a broken link, no permission, outside its folder, not a file. */
async function realDocPath(spot: DocSpot): Promise<string | null> {
  try {
    const real = await realpath(spot.path);
    const within = await realpath(spot.within);

    return isUnder(dirname(real), within) && (await lstat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Up to `maxBytes` of a file as text; null when unreadable or binary. */
async function readCapped(real: string, maxBytes: number): Promise<Omit<DocFile, 'path'> | null> {
  let fh;

  try {
    fh = await open(real, 'r');

    const st = await fh.stat();
    const want = Math.min(st.size, maxBytes);
    const buf = Buffer.alloc(want);
    const { bytesRead } = await fh.read(buf, 0, want, 0);
    const slice = buf.subarray(0, bytesRead);

    if (slice.includes(0)) {
      return null;
    } // binary

    return {
      text: slice.toString('utf8'),
      bytes: st.size,
      mtime: st.mtime,
      truncated: st.size > maxBytes,
    };
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

async function readDocFile(spot: DocSpot, maxBytes = SEAT_DOC_MAX_BYTES): Promise<DocFile | null> {
  const real = await realDocPath(spot);
  const r = real ? await readCapped(real, maxBytes) : null;

  return r && { path: spot.path, ...r };
}

function presentDoc(id: SeatDocId, r: DocFile, spots: DocSpot[]): SeatDoc {
  return {
    id,
    name: basename(r.path),
    present: true,
    path: r.path,
    looked: spots.map((s) => s.path),
    bytes: r.bytes,
    modifiedAt: r.mtime.toISOString(),
    truncated: r.truncated,
    content: redactString(r.text),
  };
}

function absentDoc(id: SeatDocId, name: string, looked: string[]): SeatDoc {
  return {
    id,
    name,
    present: false,
    path: null,
    looked,
    bytes: null,
    modifiedAt: null,
    truncated: false,
    content: null,
  };
}

/** The first of `spots` that exists, as a seat document; absent (with where it looked) when none does. */
async function doc(
  id: SeatDocId,
  name: string,
  spots: DocSpot[],
  notes: string[] = []
): Promise<SeatDoc> {
  for (const spot of spots) {
    const r = await readDocFile(spot);

    if (r) {
      return presentDoc(id, r, spots);
    }
  }

  return absentDoc(id, name, [...spots.map((s) => s.path), ...notes].slice(0, 8));
}

/** A plain file name (no folders, no dots-only), as rig.yaml `culture_file` should be. */
const PLAIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** The rig.yaml `culture_file`, when the spec validates and names a plain file; else the default name. */
function cultureName(spec: SpecInfo): string {
  const c = spec.spec?.culture_file?.trim();

  return c && PLAIN.test(c) ? c : 'CULTURE.md';
}

/**
 * The role file the agent spec delivers: its startup file marked `orientation: role` (OpenRig's own
 * marker), else one named role.md, else guidance/role.md.
 */
async function roleSpot(agentDir: string): Promise<DocSpot> {
  let rel = 'guidance/role.md';

  try {
    const doc = OpenRig.AgentSpecSchema.safeParse(
      parse(await readFile(join(agentDir, 'agent.yaml'), 'utf8'))
    );
    const files = doc.success ? (doc.data.startup?.files ?? []) : [];
    const hit =
      files.find((f) => f.orientation === 'role') ??
      files.find((f) => basename(f.path) === 'role.md');

    if (hit && !hit.path.split('/').includes('..')) {
      rel = hit.path;
    }
  } catch {
    // no agent.yaml: the usual place
  }

  return { path: join(agentDir, rel), within: agentDir };
}

export interface LoadoutSeat {
  id: string;
  rig: string | null;
  runtime: string | null;
  cwd: string | null;
  /** `pod.member`, from the daemon; absent or null for a plain tmux seat. */
  logicalId?: string | null;
}

/**
 * The seat's folder name on OpenRig's topology tree: the session name's member leg, everything
 * before the first `@` (`dev-build` for `dev-build@d09-crew`), as OpenRig's parseSessionName gives
 * it. null for a session name that is not `<member>@<rig>`.
 */
export function topologySeatName(seat: LoadoutSeat): string | null {
  const at = seat.id.indexOf('@');

  return at > 0 && seat.rig ? seat.id.slice(0, at) : null;
}

/**
 * OpenRig's topology root on this machine: APPYRIG_TOPOLOGY_ROOT, then OpenRig's own
 * OPENRIG_TOPOLOGY_ROOT, then `$OPENRIG_HOME/topology` (default `~/.openrig/topology`), as
 * OpenRig's config-store defaults it. A `topology.root` set only in OpenRig's config.json is not
 * read (the collector reads no OpenRig config): set APPYRIG_TOPOLOGY_ROOT to match it.
 */
export function topologyRootOf(env: NodeJS.ProcessEnv, home: string = homedir()): string {
  const set = (k: string) => env[k]?.trim() || null;

  return (
    set('APPYRIG_TOPOLOGY_ROOT') ??
    set('OPENRIG_TOPOLOGY_ROOT') ??
    join(set('OPENRIG_HOME') ?? join(home, '.openrig'), 'topology')
  );
}

/** Where a layer's files are looked for, and why the list is empty when it is. */
interface Spots {
  at: (name: string) => DocSpot[];
  why: string[];
}

function cwdSpots(cwd: string | null): Spots {
  return {
    at: (name) => (cwd ? [{ path: join(cwd, name), within: cwd }] : []),
    why: cwd ? [] : ['(the daemon reports no folder for this seat)'],
  };
}

function specSpots(spec: SpecInfo | undefined): Spots {
  const specDir = spec ? dirname(spec.path) : null;

  return {
    at: (name) => (specDir && spec ? [{ path: join(specDir, name), within: spec.root }] : []),
    why: specDir ? [] : ['(no rig.yaml found for this rig in the configured spec folders)'],
  };
}

/** The seat's folder on OpenRig's topology tree. */
function seatSpots(seat: LoadoutSeat, topologyRoot: string | null): Spots {
  const seatName = topologySeatName(seat);
  const seatDir =
    topologyRoot && seat.rig && seatName
      ? join(topologyRoot, OpenRig.topologyDir({ altitude: 'seat', rig: seat.rig, seat: seatName }))
      : null;
  const missing = topologyRoot
    ? '(this seat has no <member>@<rig> session name, so no topology seat folder)'
    : '(no OpenRig topology root on this machine)';

  return {
    at: (name) =>
      seatDir && topologyRoot ? [{ path: join(seatDir, name), within: topologyRoot }] : [],
    why: seatDir ? [] : [missing],
  };
}

export async function readSeatDocs(
  seat: LoadoutSeat,
  spec: SpecInfo | undefined,
  agentDir: string | undefined,
  topologyRoot: string | null = null
): Promise<SeatDoc[]> {
  const inCwd = cwdSpots(seat.cwd);
  const inSpec = specSpots(spec);
  const inSeat = seatSpots(seat, topologyRoot);

  return [
    await doc('culture', 'CULTURE.md', spec ? inSpec.at(cultureName(spec)) : [], inSpec.why),
    await doc(
      'role',
      'role.md',
      agentDir ? [await roleSpot(agentDir)] : [],
      agentDir ? [] : ['(the daemon reports no agent spec folder for this seat)']
    ),
    await doc('claude-md', 'CLAUDE.md', inCwd.at('CLAUDE.md'), inCwd.why),
    await doc('claude-local', 'CLAUDE.local.md', inCwd.at('CLAUDE.local.md'), inCwd.why),
    // OpenRig keeps both on the seat's topology folder (seat-recap-store.ts, rebuild-priming-chain.ts),
    // never beside rig.yaml or in the cwd: those copies are a crew's own and are not read here.
    await doc('recap', 'RECAP.md', inSeat.at('RECAP.md'), inSeat.why),
    await doc('learned', 'LEARNED.md', inSeat.at('LEARNED.md'), inSeat.why),
  ];
}

/**
 * Every topology chain file that applies to the seat, root first (instance, rig, pod, seat), present
 * files only. RECAP.md is read at the seat altitude only, where OpenRig keeps it.
 */
export async function readTopologyDocs(
  seat: LoadoutSeat,
  topologyRoot: string | null
): Promise<TopologyDoc[]> {
  if (!topologyRoot || !seat.rig) {
    return [];
  }

  const pod = seat.logicalId?.includes('.') ? seat.logicalId.split('.')[0]! : null;
  const out: TopologyDoc[] = [];

  for (const node of OpenRig.topologyTrace(seat.rig, pod, topologySeatName(seat))) {
    out.push(...(await nodeDocs(node, topologyRoot)));
    if (out.length >= TOPOLOGY_DOCS_MAX) {
      return out.slice(0, TOPOLOGY_DOCS_MAX);
    }
  }

  return out;
}

/** The chain files present in one topology folder. RECAP.md counts at the seat altitude only. */
async function nodeDocs(node: OpenRig.TopologyNode, topologyRoot: string): Promise<TopologyDoc[]> {
  const dir = join(topologyRoot, OpenRig.topologyDir(node));
  const out: TopologyDoc[] = [];

  for (const name of OpenRig.TOPOLOGY_CHAIN_FILES) {
    const r =
      name === 'RECAP.md' && node.altitude !== 'seat'
        ? null
        : await readDocFile(
            { path: join(dir, name), within: topologyRoot },
            TOPOLOGY_DOC_MAX_BYTES
          );

    if (r) {
      out.push({
        altitude: node.altitude,
        name,
        path: r.path,
        bytes: r.bytes,
        modifiedAt: r.mtime.toISOString(),
        truncated: r.truncated,
        content: redactString(r.text),
      });
    }
  }

  return out;
}

/** The seat's member entry in a validated rig.yaml, found by its logical id `pod.member`. */
export function memberOf(
  spec: SpecInfo | undefined,
  logicalId: string | null | undefined
): MemberView | null {
  const [podId, memberId] = logicalId?.split('.') ?? [];
  const pod = spec?.spec?.pods.find((p) => p.id === podId);
  const m = pod?.members.find((x) => x.id === memberId);

  if (!pod || !m) {
    return null;
  }

  const { env, ...rest } = m;
  // stripped, not spread: a key the view does not list (a token ref, a wrapper command) never travels
  const out: MemberView = MemberViewSchema.strip().parse({ ...redactDeep(rest), pod: pod.id });

  if (env) {
    out.envNames = Object.keys(env).slice(0, MEMBER_ENV_NAMES_MAX);
  }

  return out;
}

/** The AgentSpec at the seat's agent_ref, with only the member's profile. null when absent or refused. */
export async function agentSpecOf(
  agentDir: string | undefined,
  profileName: string | null
): Promise<AgentSpecView | null> {
  if (!agentDir) {
    return null;
  }

  let parsed;

  try {
    parsed = OpenRig.AgentSpecSchema.safeParse(
      parse(await readFile(join(agentDir, 'agent.yaml'), 'utf8'))
    );
  } catch {
    return null;
  }

  if (!parsed.success) {
    return null;
  }

  const { profiles, ...rest } = parsed.data;

  return redactDeep({
    ...rest,
    profileName,
    profile: (profileName && profiles?.[profileName]) || null,
  });
}

// ── the reader ─────────────────────────────────────────────────────────────────────────────────

export interface PendingLoadouts {
  loadouts: SeatLoadout[];
  markSent(): void;
  /** Audit #9: the size guard refused this push; it is not recorded as sent. Called before markSent. */
  markSkipped?(loadout: Pick<SeatLoadout, 'seat'>): void;
}

export interface LoadoutReaderOptions {
  projectsDir?: string;
  /** Where `~/.claude/skills` is looked for. */
  home?: string;
  exec: Exec;
  now?: () => Date;
  ttlMs?: number;
  /** OpenRig's topology root (topologyRootOf); null = not resolved, nothing read from it. */
  topologyRoot?: string | null;
}

type Where = { places: SkillPlaces; isRepo: boolean; exists: boolean };
type Best = { listing: ShownSkills; count: number; path: string };
type Base = Pick<SeatLoadout, 'machineId' | 'seat' | 'collectedAt' | 'runtime' | 'cwd'>;
type Given = Pick<SeatLoadout, 'topologyRoot' | 'topologyDocs' | 'member' | 'agentSpec'>;

/** Where a cwd keeps its skills; a missing folder gets none of its own (`cwdKnown: false`). */
async function whereIs(cwd: string, personal: Set<string>, exec: Exec): Promise<Where> {
  const exists = await stat(cwd).then(
    (st) => st.isDirectory(),
    () => false
  );

  if (!exists) {
    const places = {
      cwd: new Set<string>(),
      tracked: new Set<string>(),
      personal,
      cwdKnown: false,
    };

    return { places, isRepo: false, exists };
  }

  const [dirs, git] = await Promise.all([
    skillFolders(join(cwd, '.claude', 'skills')),
    trackedSkills(exec, cwd),
  ]);

  return { places: { cwd: dirs, tracked: git.tracked, personal }, isRepo: git.isRepo, exists };
}

/** One lookup per cwd for a whole scan, however many seats share it. */
function placesCache(personal: Set<string>, exec: Exec): (cwd: string) => Promise<Where> {
  const byCwd = new Map<string, Promise<Where>>();

  return (cwd) => {
    let p = byCwd.get(cwd);

    if (!p) {
      p = whereIs(cwd, personal, exec);
      byCwd.set(cwd, p);
    }

    return p;
  };
}

/** The newest skill listing across a seat's transcripts; one unreadable file only drops itself. */
async function newestListing(
  tracker: ListingTracker,
  files: TranscriptFile[] = []
): Promise<Best | null> {
  let best: Best | null = null;

  for (const f of files) {
    try {
      const r = await tracker.latest(f);

      if (!r) {
        continue;
      }

      if (newerSet(r.listing, best?.listing ?? null)) {
        best = { ...r, path: f.path };
      }
    } catch {
      // unreadable this round
    }
  }

  return best;
}

function notClaudeLoadout(base: Base, given: Given): SeatLoadout {
  return {
    ...base,
    status: 'not-claude',
    listing: null,
    cwdIsGitRepo: null,
    cwdExists: null,
    skills: [],
    layers: [],
    ...given,
  };
}

interface ClaudeSeat {
  base: Base;
  given: Given;
  seat: LoadoutSeat;
  spec: SpecInfo | undefined;
  agentDir: string | undefined;
  best: Best | null;
  where: Where | null;
  personal: Set<string>;
  topologyRoot: string | null;
}

function listingOf(best: Best | null): SeatLoadout['listing'] {
  if (!best) {
    return null;
  }

  return {
    at: best.listing.at,
    skillCount: best.listing.skillCount,
    isInitial: best.listing.isInitial,
    deltas: best.listing.deltas,
    reported: best.listing.reported,
    listings: Math.max(1, best.count),
    transcript: best.path,
  };
}

/** A seat with no known cwd classifies against the personal folder alone. */
function placesOf(where: Where | null, personal: Set<string>): SkillPlaces {
  return (
    where?.places ?? {
      cwd: new Set<string>(),
      tracked: new Set<string>(),
      personal,
      cwdKnown: false,
    }
  );
}

async function claudeLoadout(c: ClaudeSeat): Promise<SeatLoadout> {
  const { best, where } = c;

  return {
    ...c.base,
    status: best ? 'ok' : 'no-listing',
    listing: listingOf(best),
    cwdIsGitRepo: where?.exists ? where.isRepo : null,
    cwdExists: where ? where.exists : null,
    skills: best ? classifySkills(best.listing.names, placesOf(where, c.personal)) : [],
    layers: await readSeatDocs(c.seat, c.spec, c.agentDir, c.topologyRoot),
    ...c.given,
  };
}

/** What one scan shares across its seats. */
interface SeatScan {
  machineId: string;
  now: () => Date;
  topologyRoot: string | null;
  tracker: ListingTracker;
  transcripts: Map<string, TranscriptFile[]>;
  placesFor: (cwd: string) => Promise<Where>;
  personal: Set<string>;
  specs: Map<string, SpecInfo>;
  agentDirs: Map<string, string>;
}

/** One seat's loadout: what OpenRig gave it, plus (for a Claude seat) what it listed and where from. */
async function loadoutFor(seat: LoadoutSeat, scan: SeatScan): Promise<SeatLoadout> {
  const spec = seat.rig ? scan.specs.get(seat.rig) : undefined;
  const member = memberOf(spec, seat.logicalId);
  const agentDir = scan.agentDirs.get(seat.id);
  const base = {
    machineId: scan.machineId,
    seat: seat.id,
    collectedAt: scan.now().toISOString(),
    runtime: seat.runtime,
    cwd: seat.cwd,
  };
  // What OpenRig gave the seat, for every runtime (stripped for a hub without HUB_CAPS.SEAT_SPEC).
  const given = {
    topologyRoot: scan.topologyRoot,
    topologyDocs: await readTopologyDocs(seat, scan.topologyRoot),
    member,
    agentSpec: await agentSpecOf(agentDir, member?.profile ?? null),
  };

  if (seat.runtime !== 'claude-code') {
    return notClaudeLoadout(base, given);
  }

  return claudeLoadout({
    base,
    given,
    seat,
    spec,
    agentDir,
    best: await newestListing(scan.tracker, scan.transcripts.get(seat.id)),
    where: seat.cwd ? await scan.placesFor(seat.cwd) : null,
    personal: scan.personal,
    topologyRoot: scan.topologyRoot,
  });
}

/** The pill and the card's key skills: the seat's skillCount (null: none), and its names when it has a listing. */
function notePill(
  loadout: SeatLoadout,
  counts: Map<string, number | null>,
  names: Map<string, string[]>
): void {
  counts.set(loadout.seat, loadout.listing?.skillCount ?? null);
  if (loadout.status === 'ok') {
    names.set(
      loadout.seat,
      loadout.skills.map((k) => k.name)
    );
  }
}

/** What the hub was last sent for a seat, ignoring the scan time. Key order matters: it is hashed. */
function signatureOf(loadout: SeatLoadout): string {
  return createHash('sha1')
    .update(JSON.stringify({ ...loadout, collectedAt: '' }))
    .digest('hex');
}

/**
 * Builds each OpenRig seat's loadout at most every `ttlMs`, and hands over only the seats whose
 * loadout changed since the hub last accepted it.
 */
export class LoadoutReader {
  private readonly index: TranscriptIndex;
  private readonly tracker = new ListingTracker();
  private readonly sent = new SentMarks<string>();
  private readonly home: string;
  private readonly exec: Exec;
  private readonly now: () => Date;
  private readonly ttlMs: number;
  private readonly topologyRoot: string | null;
  private lastScan = 0;
  /** The shape the last `shape()` call named; what `sent` holds was sent in it. */
  private full = true;
  /** seat → skillCount from the latest scan (null: Codex, or no listing). Kept for the snapshot's pill. */
  private counts = new Map<string, number | null>();
  /** D09 W3: seat → the names it has listed, from the latest scan (for the card's key skills). */
  private names = new Map<string, string[]>();

  constructor(
    private readonly machineId: string,
    opts: LoadoutReaderOptions
  ) {
    this.index = new TranscriptIndex(opts.projectsDir ?? defaultProjectsDir());
    this.home = opts.home ?? homedir();
    this.exec = opts.exec;
    this.now = opts.now ?? (() => new Date());
    this.ttlMs = opts.ttlMs ?? 30_000;
    this.topologyRoot = opts.topologyRoot ?? null;
  }

  /** The latest skillCount per seat this reader has scanned (the pill); empty before the first scan. */
  skillCounts(): Map<string, number | null> {
    return this.counts;
  }

  /** D09 W3: the skill names each seat has listed (seats with no listing are absent). */
  skillNames(): Map<string, string[]> {
    return this.names;
  }

  /** Forget what was sent (a reconnect: the hub may have restarted and holds nothing). */
  reset(): void {
    this.sent.clear();
    this.lastScan = 0;
  }

  /**
   * The shape the hub takes: full = it advertised seat-spec; otherwise the seat-spec keys are
   * stripped before sending. What was sent in one shape is not what the hub needs in the other, so
   * a change forgets it and the next scan hands every seat over again (C100: a hub that announced
   * its caps after capsWaitMs kept the stripped loadout for good). A hub that never announces stays
   * stripped: no change, nothing resent.
   */
  shape(full: boolean): this {
    if (full !== this.full) {
      this.full = full;
      this.reset();
    }

    return this;
  }

  async next(
    seats: LoadoutSeat[],
    specs: Map<string, SpecInfo>,
    agentDirs: Map<string, string>
  ): Promise<PendingLoadouts | null> {
    if (this.now().getTime() - this.lastScan < this.ttlMs) {
      return null;
    }

    this.lastScan = this.now().getTime();

    const scan = await this.startScan(seats, specs, agentDirs);
    const out: SeatLoadout[] = [];
    const sigs = new Map<string, string>();
    const counts = new Map<string, number | null>();
    const names = new Map<string, string[]>();

    for (const seat of seats) {
      const loadout = await loadoutFor(seat, scan);
      const sig = signatureOf(loadout);

      notePill(loadout, counts, names);
      if (!this.sent.settled(seat.id, sig)) {
        out.push(loadout);
        sigs.set(seat.id, sig);
      }
    }

    this.counts = counts;
    this.names = names;

    return out.length === 0 ? null : this.pendingOf(out, sigs);
  }

  /** The loadouts handed over, with the sent record kept for those the pusher really sent (audit #9). */
  private pendingOf(out: SeatLoadout[], sigs: Map<string, string>): PendingLoadouts {
    return { loadouts: out, ...this.sent.pending(sigs, (l: Pick<SeatLoadout, 'seat'>) => l.seat) };
  }

  /** What this scan shares across its seats: the transcripts found, and a lookup per cwd. */
  private async startScan(
    seats: LoadoutSeat[],
    specs: Map<string, SpecInfo>,
    agentDirs: Map<string, string>
  ): Promise<SeatScan> {
    const claude = seats.filter((s) => s.runtime === 'claude-code');
    const personal = await skillFolders(join(this.home, '.claude', 'skills'));

    return {
      machineId: this.machineId,
      now: this.now,
      topologyRoot: this.topologyRoot,
      tracker: this.tracker,
      transcripts: await this.index.scan(new Set(claude.map((s) => s.id))),
      placesFor: placesCache(personal, this.exec),
      personal,
      specs,
      agentDirs,
    };
  }
}

/**
 * The pill: each scanned seat gets its `skillCount` (or null). A seat the reader has not scanned
 * yet is left without the field, which says "not reported", never 0.
 */
export function withSkillCounts<T extends { id: string }>(
  seats: T[],
  counts: Map<string, number | null>
): (T & { skillCount?: number | null })[] {
  return seats.map((s) => (counts.has(s.id) ? { ...s, skillCount: counts.get(s.id)! } : s));
}
