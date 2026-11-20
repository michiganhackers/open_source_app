export const MAX_PAYLOAD_LENGTH = 140;

export const API_TIMEOUT_MS = 5000;
export const HISTORY_PAGE_SIZE = 20;

export const LISTEN_TIMEOUT_MS = 60_000;
export const LISTEN_POLL_INTERVAL_MS = 1500;
export const RECEIVE_RATE_LIMIT = { max: 5, windowMs: 10_000 } as const;

export const BROADCAST_MIN_MS = 1500;
export const BROADCAST_MS_PER_CHAR = 60;
export const BROADCAST_PROGRESS_TICK_MS = 100;

export const TOAST_DURATION_MS = 2500;

/** How long a broadcast token can be looked up. Must match `firestore.rules`. */
export const TOKEN_TTL_MS = 15 * 60_000;
export const SAFE_BROWSING_TIMEOUT_MS = 5000;
