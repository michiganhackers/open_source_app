// LOCAL_GGWAVE_HISTORY_V1
import { HISTORY_PAGE_SIZE, MAX_PAYLOAD_LENGTH } from '@/constants/limits';
import { getDeviceId, newRecordId } from '@/services/device-id';
import type { HistoryFilter, Transmission, TransmissionOrigin } from '@/types/transmission';
import { classifyPayload, sanitizePayload } from '@/utils/payload';

import { readHistoryRaw, writeHistoryRaw } from './history-storage';

const MAX_RECORDS = 500; // Bound device storage; newest records are kept.
const listeners = new Set<() => void>();
let cached: Transmission[] | null = null;
let loading: Promise<Transmission[]> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function isTransmission(value: unknown): value is Transmission {
  if (typeof value !== 'object' || value === null) return false;
  const t = value as Partial<Transmission>;
  return typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.id) &&
    (t.direction === 'sent' || t.direction === 'received') &&
    typeof t.payload === 'string' && t.payload.length > 0 &&
    t.payload.length <= MAX_PAYLOAD_LENGTH &&
    typeof t.createdAt === 'string' && Number.isFinite(Date.parse(t.createdAt)) &&
    typeof t.durationMs === 'number' && Number.isFinite(t.durationMs) &&
    (t.status === 'completed' || t.status === 'failed' ||
     (t.direction === 'received' && t.kind === 'url' &&
      (t.status === 'accepted' || t.status === 'declined'))) &&
    typeof t.deviceId === 'string' &&
    (t.origin === undefined || t.origin === 'local' || t.origin === 'received');
}

function newestFirst(items: Transmission[]): Transmission[] {
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function loadAll(): Promise<Transmission[]> {
  if (cached) return cached;
  if (!loading) {
    loading = (async () => {
      const raw = await readHistoryRaw();
      if (!raw) return [];
      const data: unknown = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('Saved history has an invalid format');
      return newestFirst(data.filter(isTransmission));
    })().then(
      (items) => { cached = items; return items; },
      (error) => { loading = null; throw error; },
    );
  }
  return loading;
}

/** Optional push notification for a History screen that is already mounted. */
export function subscribeHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function listLocalTransmissions(filter: HistoryFilter, page: number) {
  await writeQueue;
  const all = await loadAll();
  // The chat view needs the complete bounded conversation to show oldest-to-newest.
  // Local History already keeps a maximum of 500 records; filtered views still paginate.
  if (filter === 'all') return { items: page === 1 ? [...all] : [], hasMore: false };
  const selected = all.filter((t) => t.direction === filter);
  const start = (Math.max(1, page) - 1) * HISTORY_PAGE_SIZE;
  return {
    items: selected.slice(start, start + HISTORY_PAGE_SIZE),
    hasMore: start + HISTORY_PAGE_SIZE < selected.length,
  };
}

export async function getLocalTransmission(id: string): Promise<Transmission | null> {
  await writeQueue;
  return (await loadAll()).find((record) => record.id === id) ?? null;
}

/** A serialized read-modify-write prevents overlapping sends/receives dropping items. */
export function saveLocalTransmission(record: Transmission): Promise<Transmission> {
  if (!isTransmission(record)) return Promise.reject(new Error('Invalid history record'));
  const operation = writeQueue.then(async () => {
    const existing = await loadAll();
    const next = newestFirst([record, ...existing.filter((item) => item.id !== record.id)])
      .slice(0, MAX_RECORDS);
    await writeHistoryRaw(JSON.stringify(next));
    cached = next;
    for (const listener of listeners) {
      try { listener(); } catch (error) { console.warn('[History] Listener failed:', error); }
    }
    return record;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

/** Save only after the GGWave waveform has finished playing successfully. */
export async function recordSentTransmission(
  originalPayload: string,
  origin: TransmissionOrigin,
  durationMs: number,
): Promise<void> {
  const payload = sanitizePayload(originalPayload);
  if (!payload) return;
  await saveLocalTransmission({
    id: newRecordId(), direction: 'sent', payload, kind: classifyPayload(payload),
    createdAt: new Date().toISOString(), durationMs: Math.max(0, durationMs),
    status: 'completed', deviceId: getDeviceId(), origin,
  });
}

/** Save a Firebase-resolved received payload, not the 20-byte audio token. */
export async function recordReceivedTransmission(
  originalPayload: string,
  status: 'completed' | 'accepted' | 'declined' = 'completed',
): Promise<void> {
  const payload = sanitizePayload(originalPayload);
  if (!payload) return;

  const kind = classifyPayload(payload);
  if (status !== 'completed' && kind !== 'url') {
    throw new Error('Link decision on non-link');
  }

  await saveLocalTransmission({
    id: newRecordId(),
    direction: 'received',
    payload,
    kind,
    createdAt: new Date().toISOString(),
    durationMs: 0,
    status,
    deviceId: getDeviceId(),
    origin: 'received',
  });
}

/** Clear all saved history on this device/browser (with UI confirmation). */
export function clearLocalHistory(): Promise<void> {
  const operation = writeQueue.then(async () => {
    await writeHistoryRaw('[]');
    cached = [];
    for (const listener of listeners) {
      try { listener(); } catch (error) { console.warn('[History] Listener failed:', error); }
    }
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}
