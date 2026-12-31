export const ACCOUNT_ROWS_MAX = 20_000;
export const ACCOUNT_SEAT_MAX = 300;

/** How far back the judged window reaches, and the earlier readings used only to see a change. */
export const ACCOUNT_WINDOW_MS = 180 * 60_000;
export const ACCOUNT_LOOKBACK_MS = 6 * 3_600_000;
/** A collector reads this often; a read older than the max age is not judged. */
export const ACCOUNT_READ_EVERY_MS = 5 * 60_000;
export const ACCOUNT_READ_MAX_AGE_MS = 20 * 60_000;
/** What a collector reads: the window and lookback, plus one refresh interval. */
export const ACCOUNT_READ_BACK_MS = ACCOUNT_WINDOW_MS + ACCOUNT_LOOKBACK_MS + ACCOUNT_READ_EVERY_MS;
