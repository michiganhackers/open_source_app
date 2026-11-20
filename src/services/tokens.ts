import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from 'expo-crypto';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';

import { MAX_PAYLOAD_LENGTH, TOKEN_TTL_MS } from '@/constants/limits';
import type { TransmissionKind } from '@/types/transmission';
import { classifyPayload, sanitizePayload } from '@/utils/payload';

import { ensureSignedIn, getFirebase } from './firebase';
import { checkUrls, extractUrls, type LinkVerdict } from './safe-browsing';

/**
 * Tokenized broadcasts.
 *
 * The sender stores the real payload in Firestore under a random token and
 * only the token goes over sound, as `aq1:<16 base64url chars>` (20 bytes).
 * Receivers look the token up. Documents are keyed by SHA-256(token), so
 * someone browsing the database can't replay tokens from it. See firestore.rules.
 */
const COLLECTION = 'tokens';
const SCHEMA_VERSION = 1;
const AUDIO_PREFIX = 'aq1:';
const TOKEN_BYTES = 12; // 96 random bits
const AUDIO_PATTERN = /^aq1:([A-Za-z0-9_-]{16})$/;

export type TokenErrorCode =
  | 'empty'
  | 'too-long'
  | 'unsafe-link'
  | 'link-check-failed'
  | 'not-configured'
  | 'network';

export class TokenError extends Error {
  constructor(
    public code: TokenErrorCode,
    message: string,
    public verdict?: LinkVerdict,
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

export type ResolvedToken = {
  payload: string;
  kind: TransmissionKind;
  createdAt: Date;
  /** Re-checked on this device; `null` when the payload has no links. */
  linkCheck: LinkVerdict | null;
};

function toBase64Url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += alphabet[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += alphabet[n & 63];
  }
  return out;
}

function hashToken(token: string): Promise<string> {
  return digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
}

/** The exact string to hand to ggwave. */
export function encodeAudioPayload(token: string): string {
  return AUDIO_PREFIX + token;
}

/** Returns the token if `text` decoded from audio is one of ours, otherwise null. */
export function parseAudioPayload(text: string): string | null {
  return AUDIO_PATTERN.exec(text.trim())?.[1] ?? null;
}

function errorCode(error: unknown): string {
  return typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
}

/**
 * Checks the payload's links with Safe Browsing, stores it, and returns the
 * token to broadcast. Throws TokenError.
 */
export async function createToken(rawPayload: string): Promise<string> {
  const payload = sanitizePayload(rawPayload);
  if (!payload) throw new TokenError('empty', 'Nothing to send');
  if (payload.length > MAX_PAYLOAD_LENGTH) throw new TokenError('too-long', 'Message is too long');

  const verdict = await checkUrls(extractUrls(payload));
  if (verdict.status === 'unsafe') {
    throw new TokenError(
      'unsafe-link',
      'Google Safe Browsing flags this link as possibly dangerous, so it was not sent.',
      verdict,
    );
  }
  if (verdict.status === 'unknown') {
    throw new TokenError(
      'link-check-failed',
      `Couldn't check this link for safety: ${verdict.reason}`,
      verdict,
    );
  }

  let user;
  try {
    user = await ensureSignedIn();
  } catch (error) {
    if (error instanceof Error && error.name === 'FirebaseNotConfiguredError') {
      throw new TokenError('not-configured', error.message);
    }
    throw new TokenError('network', "Couldn't sign in. Check your connection.");
  }

  const token = toBase64Url(getRandomBytes(TOKEN_BYTES));
  const { db } = getFirebase();
  try {
    await setDoc(doc(db, COLLECTION, await hashToken(token)), {
      v: SCHEMA_VERSION,
      payload,
      kind: classifyPayload(payload),
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      // A minute of slack under the rules' limit absorbs small clock differences.
      expiresAt: Timestamp.fromMillis(Date.now() + TOKEN_TTL_MS - 60_000),
    });
  } catch (error) {
    console.error('[tokens] create failed:', errorCode(error), error);
    throw new TokenError('network', "Couldn't save the message. Check your connection.");
  }
  return token;
}

/**
 * Looks a token up. Returns null when it doesn't exist or has expired
 * (Firestore rules deny reads of expired tokens). Throws TokenError on
 * network or config problems.
 */
export async function resolveToken(token: string): Promise<ResolvedToken | null> {
  try {
    await ensureSignedIn();
  } catch (error) {
    if (error instanceof Error && error.name === 'FirebaseNotConfiguredError') {
      throw new TokenError('not-configured', error.message);
    }
    throw new TokenError('network', "Couldn't sign in. Check your connection.");
  }

  const { db } = getFirebase();
  let snapshot;
  try {
    snapshot = await getDoc(doc(db, COLLECTION, await hashToken(token)));
  } catch (error) {
    if (errorCode(error) === 'permission-denied') return null; // missing or expired
    throw new TokenError('network', "Couldn't look up the message. Check your connection.");
  }
  if (!snapshot.exists()) return null;

  const data = snapshot.data();
  if (typeof data.payload !== 'string') return null;
  // Never trust stored data: re-sanitize and re-classify like the rest of the app.
  const payload = sanitizePayload(data.payload);
  if (!payload) return null;

  const urls = extractUrls(payload);
  return {
    payload,
    kind: classifyPayload(payload),
    createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate() : new Date(),
    linkCheck: urls.length ? await checkUrls(urls) : null,
  };
}

/**
 * The free Spark plan has no automatic TTL deletes, so each device removes
 * its own expired tokens. Safe to call often; errors are swallowed.
 */
export async function deleteMyExpiredTokens(): Promise<number> {
  try {
    const user = await ensureSignedIn();
    const { db } = getFirebase();
    const snapshot = await getDocs(
      query(collection(db, COLLECTION), where('ownerUid', '==', user.uid), limit(50)),
    );
    const now = Date.now();
    const expired = snapshot.docs.filter((d) => {
      const expiresAt = d.get('expiresAt');
      return expiresAt instanceof Timestamp && expiresAt.toMillis() < now;
    });
    await Promise.all(expired.map((d) => deleteDoc(d.ref)));
    return expired.length;
  } catch (error) {
    if (__DEV__) console.warn('[tokens] cleanup skipped:', errorCode(error) || error);
    return 0;
  }
}
