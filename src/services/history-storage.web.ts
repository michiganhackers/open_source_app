const STORAGE_KEY = '@ggwave/history/v1';

/** Web: persistent localStorage, only accessed in browser-side effects/actions. */
export async function readHistoryRaw(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(STORAGE_KEY);
}

export async function writeHistoryRaw(raw: string): Promise<void> {
  if (typeof window === 'undefined') throw new Error('History requires a browser');
  window.localStorage.setItem(STORAGE_KEY, raw);
}
