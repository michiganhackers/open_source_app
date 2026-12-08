// FIREBASE_RESTORED_GGWAVE_2026
/** Secure random audio tokens for browsers. Native devices use the .native.ts bridge. */
export async function createSecureAudioToken(): Promise<string> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) {
    throw new Error('A secure random source is unavailable in this browser.');
  }
  const bytes = new Uint8Array(12);
  cryptoApi.getRandomValues(bytes);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    text += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63];
    if (i + 1 < bytes.length) text += alphabet[(n >>> 6) & 63];
    if (i + 2 < bytes.length) text += alphabet[n & 63];
  }
  return text;
}
