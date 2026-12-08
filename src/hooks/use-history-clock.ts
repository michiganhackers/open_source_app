import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

/** Snapshot time: refresh upon focus (and filter change), never tick while viewing. */
export function useHistoryClock(refreshKey?: string): number {
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      // No timer: the displayed age stays frozen until a new view/focus.
    }, [refreshKey]),
  );
  return now;
}
