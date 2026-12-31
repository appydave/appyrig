import { z } from 'zod';
import { ACCOUNT_ROWS_MAX, ACCOUNT_SEAT_MAX } from './constants.js';

/**
 * Are the M2's agents on the same Claude account as the M4? Each collector sends its own OpenRig's
 * weekly usage readings (reset time and percentage per seat) and the hub compares the two. No login,
 * token or account name is read or sent.
 */

const isoDate = z.iso.datetime({ offset: true });

export const AccountReadingSchema = z.strictObject({
  seat: z.string().min(1).max(ACCOUNT_SEAT_MAX),
  /** The weekly reset, verbatim: two Macs on one account say the same text. */
  resetsAt: isoDate,
  percent: z.number().finite(),
  sampledAt: isoDate,
});
export type AccountReading = z.infer<typeof AccountReadingSchema>;

export const AccountReadingsPushSchema = z.strictObject({
  machineId: z.string().min(1).max(ACCOUNT_SEAT_MAX),
  /** When this push left the collector (its clock), so the hub can measure the clock's skew. */
  collectedAt: isoDate,
  /** When OpenRig was read (same clock). */
  readAt: isoDate,
  /** `unsupported` = no usage route on this OpenRig; `failed` = the read did not work. Neither means "no agents". */
  status: z.enum(['ok', 'unsupported', 'failed']),
  rows: z.array(AccountReadingSchema).max(ACCOUNT_ROWS_MAX),
});
export type AccountReadingsPush = z.infer<typeof AccountReadingsPushSchema>;

export const AccountCheckOutputSchema = z.strictObject({
  verdict: z.enum(['right', 'wrong', 'cant-tell']),
  why: z.string(),
  checkedAt: isoDate,
  /** Only on `wrong`: when the other account was last seen answering. */
  otherLastAnswered: isoDate.optional(),
  /** The counts below are there once the two Macs' readings could be compared. */
  agents: z.number().int().nonnegative().optional(),
  newAnswers: z.number().int().nonnegative().optional(),
  samePercent: z.number().int().nonnegative().optional(),
  /** Seats on the M2 showing another weekly reset. */
  different: z.array(z.string()).optional(),
  m4Percent: z.number().optional(),
  m2Percent: z.number().optional(),
  /** The newest new M2 answer; null when there was none. */
  newest: isoDate.nullable().optional(),
});
export type AccountCheckOutput = z.infer<typeof AccountCheckOutputSchema>;
export * from './constants.js';
