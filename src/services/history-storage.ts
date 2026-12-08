import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@ggwave/history/v1';

/** Android/iOS: persistent AsyncStorage (included in Expo Go). */
export function readHistoryRaw(): Promise<string | null> {
  return AsyncStorage.getItem(STORAGE_KEY);
}

export function writeHistoryRaw(raw: string): Promise<void> {
  return AsyncStorage.setItem(STORAGE_KEY, raw);
}
