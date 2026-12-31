import type { Namespace, Server, Socket } from 'socket.io';
import type { z } from 'zod';
import {
  AUTH_ERRORS,
  FLEET_EVENTS,
  HUB_CAPS,
  CollectorAuthSchema,
  MachineSnapshotSchema,
  SeatHistorySchema,
  HandoffBodiesSchema,
  RigFilesPushSchema,
  SchemaPushSchema,
  SeatLoadoutSchema,
  DbRowsPushSchema,
  DaemonDataPushSchema,
  MissionFilesPushSchema,
  RigCommandsPushSchema,
  RigSpecsPushSchema,
  AttentionPushSchema,
  AccountReadingsPushSchema,
  SOCKET_NAMESPACES,
  type CollectorAck,
  type CollectorClientToServerEvents,
  type CollectorServerToClientEvents,
  type FleetMachine,
} from '@appydave/shared';
import { sameSecret } from './browserAuth.js';
import type { FleetStore } from '@server/hub/stores/fleetStore.js';

/**
 * The hub's collector seam: the `/collector` namespace. Token check at connect, Zod validation
 * of every snapshot, a machine-id check against the handshake, then the store. Refusals are acks
 * with a failureMode, never throws. The hub has no adapters: it only ingests validated snapshots.
 */

/** What this hub understands beyond v1.5, told to a collector on connect and in every snapshot ack. */
const HUB_CAP_LIST = [
  HUB_CAPS.V2_FIELDS,
  HUB_CAPS.DAEMONDATA,
  HUB_CAPS.MISSIONFILES,
  HUB_CAPS.SPEC_FIELDS,
  HUB_CAPS.SPEC_FILES,
  HUB_CAPS.SEAT_SPEC,
  HUB_CAPS.RIG_SPECS,
  HUB_CAPS.RIG_COMMANDS,
  HUB_CAPS.QUEUE_OPEN,
  HUB_CAPS.ATTENTION,
  HUB_CAPS.ACCOUNT_READINGS,
  HUB_CAPS.STATE_REASONS,
  HUB_CAPS.SPEC_WARNINGS,
];

/** The first five schema issues as one line, for a refusal's message. */
function summariseIssues(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.')}: ${i.message}`)
    .join('; ');
}

type FaultSink = (what: string, err: Error) => void;

function refuseInvalid(
  reply: (result: CollectorAck) => void,
  issues: { path: PropertyKey[]; message: string }[]
): void {
  reply({ ok: false, failureMode: 'invalid_snapshot', message: summariseIssues(issues) });
}

/**
 * Socket.IO runs listeners with no try/catch, so a throw from one ends the hub process. A push
 * that gets past the schema and still can't be stored is refused like any other bad push.
 */
function refusingOnThrow<Raw>(
  what: string,
  listener: (raw: Raw, ack: (result: CollectorAck) => void) => void,
  onFault?: FaultSink
) {
  return (raw: Raw, ack: (result: CollectorAck) => void) => {
    try {
      listener(raw, ack);
    } catch (err) {
      onFault?.(what, err instanceof Error ? err : new Error(`${what} failed`));

      if (typeof ack === 'function') {
        ack({
          ok: false,
          failureMode: 'invalid_snapshot',
          message: `could not store this ${what}`,
        });
      }
    }
  };
}

export interface CollectorIngestOptions {
  /** Hub token. When undefined, every collector is refused (no open default). */
  hubToken: string | undefined;
  store: FleetStore;
  /** Called with the stored entry after every accepted snapshot. */
  onSnapshot: (machine: FleetMachine) => void;
  /** A push passed its checks but could not be stored; it has been refused. */
  onFault?: FaultSink;
}

type Guarded = <S extends z.ZodType<{ machineId: string }>>(
  schema: S,
  what: string,
  store: (data: z.output<S>) => void
) => ReturnType<typeof refusingOnThrow<z.input<S>>>;

/** The channels the hub keeps only the latest push of, per machine. Same checks as the others. */
function onLatestPushes(
  socket: Socket<CollectorClientToServerEvents, CollectorServerToClientEvents>,
  guarded: Guarded,
  store: FleetStore
): void {
  // N10: every rig spec the machine found, and its newest `rig` commands.
  socket.on(
    FLEET_EVENTS.RIGSPECS,
    guarded(RigSpecsPushSchema, 'rig specs', (d) => store.rigSpecs.put(d))
  );
  socket.on(
    FLEET_EVENTS.RIGCOMMANDS,
    guarded(RigCommandsPushSchema, 'rig commands', (d) => store.rigCommands.put(d))
  );
  socket.on(
    FLEET_EVENTS.ATTENTION,
    guarded(AttentionPushSchema, 'attention list', (d) => store.attention.put(d))
  );
  socket.on(
    FLEET_EVENTS.ACCOUNT_READINGS,
    guarded(AccountReadingsPushSchema, 'account readings', (d) =>
      store.accountReadings.put({ ...d, receivedAt: new Date().toISOString() })
    )
  );
}

export function attachCollectorIngest(io: Server, opts: CollectorIngestOptions): void {
  const nsp = io.of(SOCKET_NAMESPACES.COLLECTOR) as unknown as Namespace<
    CollectorClientToServerEvents,
    CollectorServerToClientEvents
  >;

  nsp.use((socket, next) => {
    const auth = CollectorAuthSchema.safeParse(socket.handshake.auth);

    if (!opts.hubToken || !auth.success || !sameSecret(auth.data.token, opts.hubToken)) {
      next(new Error(AUTH_ERRORS.collectorToken));

      return;
    }

    next();
  });

  nsp.on('connection', (socket) => {
    // Tell the collector what this hub understands before its first push (the ack repeats it).
    socket.emit(FLEET_EVENTS.CAPS, HUB_CAP_LIST);

    // The connect check above already refused anything that is not a token and a machineId.
    const { machineId } = CollectorAuthSchema.parse(socket.handshake.auth);

    const onSnapshotPush: Parameters<typeof refusingOnThrow<unknown>>[1] = (raw, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};

      const parsed = MachineSnapshotSchema.safeParse(raw);

      if (!parsed.success) {
        refuseInvalid(reply, parsed.error.issues);

        return;
      }

      if (parsed.data.machine.id !== machineId) {
        reply({
          ok: false,
          failureMode: 'machine_mismatch',
          message: `socket authenticated as ${machineId}, snapshot is for ${parsed.data.machine.id}`,
        });

        return;
      }

      const entry = opts.store.put(parsed.data);

      opts.onSnapshot(entry);
      // caps: what this hub understands beyond v1.5; an older hub sends none (see HUB_CAPS)
      reply({
        ok: true,
        receivedAt: entry.lastSeen,
        caps: HUB_CAP_LIST,
      });
    };

    socket.on(FLEET_EVENTS.SNAPSHOT, refusingOnThrow('snapshot', onSnapshotPush, opts.onFault));

    // The checks every push after the snapshot shares: valid shape, same machine as the socket, then store and ack.
    const guarded = <S extends z.ZodType<{ machineId: string }>>(
      schema: S,
      what: string,
      store: (data: z.output<S>) => void
    ) =>
      refusingOnThrow<z.input<S>>(
        what,
        (raw, ack) => {
          const reply = typeof ack === 'function' ? ack : () => {};

          const parsed = schema.safeParse(raw);

          if (!parsed.success) {
            refuseInvalid(reply, parsed.error.issues);

            return;
          }

          if (parsed.data.machineId !== machineId) {
            reply({
              ok: false,
              failureMode: 'machine_mismatch',
              message: `socket authenticated as ${machineId}, ${what} is for ${parsed.data.machineId}`,
            });

            return;
          }

          store(parsed.data);
          reply({ ok: true, receivedAt: new Date().toISOString() });
        },
        opts.onFault
      );

    // v1.2: one seat's history (replay consoles). Same checks as a snapshot.
    socket.on(
      FLEET_EVENTS.HISTORY,
      guarded(SeatHistorySchema, 'history', (d) => opts.store.putHistory(d))
    );

    // v1.4 · S4: queue message bodies, sent once each. Same checks as a history.
    socket.on(
      FLEET_EVENTS.HANDOFFS,
      guarded(HandoffBodiesSchema, 'queue bodies', (d) => opts.store.putHandoffs(d))
    );

    // v1.4 · S7: a chunk of one rig's files, and the OpenRig database shape. Same checks as the others.
    socket.on(
      FLEET_EVENTS.RIGFILES,
      guarded(RigFilesPushSchema, 'rig files', (d) => opts.store.rigFiles.put(d))
    );
    socket.on(
      FLEET_EVENTS.SCHEMA,
      guarded(SchemaPushSchema, 'database schema', (d) => opts.store.schemas.put(d))
    );
    // v1.5 · L1: one seat's loadout (Debug view). Same checks as the others.
    socket.on(
      FLEET_EVENTS.LOADOUT,
      guarded(SeatLoadoutSchema, 'loadout', (d) => opts.store.loadouts.put(d))
    );
    // Batch 1 · B5: one table's newest rows (read-only). Same checks as the others.
    socket.on(
      FLEET_EVENTS.DBROWS,
      guarded(DbRowsPushSchema, 'database rows', (d) => opts.store.dbRows.put(d))
    );
    // Run board lane 1: a rig's list of servable mission files, then the files. Same checks as the others.
    socket.on(
      FLEET_EVENTS.MISSIONFILES,
      guarded(MissionFilesPushSchema, 'mission files', (d) => opts.store.missionFiles.put(d))
    );
    // v2 data channels: one kind of read-only OpenRig daemon data. Same checks as the others.
    socket.on(
      FLEET_EVENTS.DAEMONDATA,
      guarded(DaemonDataPushSchema, 'daemon data', (d) => opts.store.daemonData.put(d))
    );
    onLatestPushes(socket, guarded, opts.store);
  });
}
