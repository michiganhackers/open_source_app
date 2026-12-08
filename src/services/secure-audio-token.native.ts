// FIREBASE_RESTORED_GGWAVE_2026
/** Native token entropy comes from the already-mounted, secure-origin WebView.
 * This avoids requiring the ExpoCrypto native module in Expo Go. */
const pending = new Map<number, {
  resolve: (token: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}>();
let nextId = 1;
let sendRequest: ((id: number) => void) | null = null;

export function attachSecureAudioTokenBridge(send: (id: number) => void): () => void {
  sendRequest = send;
  return () => {
    if (sendRequest !== send) return;
    sendRequest = null;
    for (const req of pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('Secure token WebView disconnected'));
    }
    pending.clear();
  };
}

export function handleSecureAudioTokenResponse(message: { id?: number; token?: string; error?: string }): void {
  if (typeof message.id !== 'number') return;
  const req = pending.get(message.id);
  if (!req) return;
  pending.delete(message.id);
  clearTimeout(req.timer);
  if (typeof message.token === 'string' && /^[A-Za-z0-9_-]{16}$/.test(message.token)) {
    req.resolve(message.token);
  } else {
    req.reject(new Error(message.error || 'Secure WebView RNG failed'));
  }
}

export function createSecureAudioToken(): Promise<string> {
  if (!sendRequest) return Promise.reject(new Error('Secure token WebView is not ready'));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Secure token generation timed out'));
    }, 8000);
    pending.set(id, { resolve, reject, timer });
    try { sendRequest!(id); }
    catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
