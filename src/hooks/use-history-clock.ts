import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

/** Update relative timestamps every second while the screen is focused. */
export function useHistoryClock(refreshKey?: string): number {
  const [now, setNow] = useState(() => Date.now());

  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());

      const interval = setInterval(() => {
        setNow(Date.now());
      }, 1000);

      return () => clearInterval(interval);
    }, [refreshKey])
  );

  return now;
}
