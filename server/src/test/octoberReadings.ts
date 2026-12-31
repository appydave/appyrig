/** 11 Oct's account mix-up, with made-up seat names; times, resets and percentages are the recorded ones. */
const row = (seatSession: string, windowUsedPercent: number, [resetsAt, sampledAt]: string[]) => ({
  seatSession,
  window: 'weekly',
  resetsAt: resetsAt!,
  windowUsedPercent,
  sampledAt: sampledAt!,
});

export const OCT_M4 = [
  row('made-up-ref-1@made-up', 42, ['2026-10-12T20:00:00.000Z', '2026-10-11T11:19:38.053Z']),
];
export const OCT_M2 = [
  row('made-up-seat-1@made-up', 57, ['2026-10-14T00:00:00.000Z', '2026-10-11T12:21:17.338Z']),
  row('made-up-seat-2@made-up', 69, ['2026-10-14T00:00:00.000Z', '2026-10-11T13:44:43.773Z']),
  row('made-up-seat-3@made-up', 51, ['2026-10-14T00:00:00.000Z', '2026-10-11T07:43:38.358Z']),
  row('made-up-seat-4@made-up', 52, ['2026-10-14T00:00:00.000Z', '2026-10-11T09:00:25.372Z']),
  row('made-up-seat-5@made-up', 57, ['2026-10-14T00:00:00.000Z', '2026-10-11T12:20:33.334Z']),
  row('made-up-seat-6@made-up', 69, ['2026-10-14T00:00:00.000Z', '2026-10-11T13:44:44.526Z']),
  row('made-up-seat-7@made-up', 52, ['2026-10-14T00:00:00.000Z', '2026-10-11T08:53:39.355Z']),
  row('made-up-seat-8@made-up', 52, ['2026-10-14T00:00:00.000Z', '2026-10-11T08:08:07.347Z']),
  row('made-up-seat-9@made-up', 52, ['2026-10-14T00:00:00.000Z', '2026-10-11T08:54:51.336Z']),
  row('made-up-seat-10@made-up', 57, ['2026-10-14T00:00:00.000Z', '2026-10-11T12:21:07.336Z']),
  row('made-up-seat-11@made-up', 69, ['2026-10-14T00:00:00.000Z', '2026-10-11T13:44:04.253Z']),
];
