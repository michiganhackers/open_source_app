// INVISIBLE_MAIN_V1: Firebase verified before either transport.
// FIREBASE_RESTORED_GGWAVE_2026
import { useCallback, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { createToken, encodeAudioPayload, TokenError, type TokenErrorCode } from '@/services/tokens';
import { recordSentTransmission } from '@/services/history-store';
import { useToast, type ToastMessage } from '@/state/toast';
import { play_string_as_ggwave, play_high_frequency_ggwave } from '@/utils/ggwave-utils';
import type { TransmissionOrigin } from '@/types/transmission';
import type { useBroadcast } from './use-broadcast';

const TOAST_FOR: Record<TokenErrorCode, ToastMessage> = {
  empty: 'Broadcast failed',
  'too-long': 'Broadcast failed',
  'unsafe-link': 'Broadcast failed',
  'link-check-failed': "Couldn't check link safety",
  'not-configured': "Firebase isn't set up",
  network: "Couldn't reach Firebase",
};

export function useTokenBroadcast(_broadcast: ReturnType<typeof useBroadcast>) {
  const { showToast } = useToast();
  const [preparing, setPreparing] = useState(false);
  const [transmitting, setTransmitting] = useState(false);
  const send = useCallback(async (payload: string, _origin: TransmissionOrigin, mode: "audible" | "high" = "audible") => {
    if (preparing) return;
    setPreparing(true);
    try {
      const token = await createToken(payload);
      const startedAt = Date.now();
      // GGWAVE_REAL_TX_ANIMATION_V1: animate during actual audio, not token verification.
      setTransmitting(true);
      try {
        await (mode === "high" ? play_high_frequency_ggwave : play_string_as_ggwave)(encodeAudioPayload(token));
      } finally {
        setTransmitting(false);
      }
      showToast('Broadcast sent', 'success');
      try {
        await recordSentTransmission(payload, _origin, Date.now() - startedAt);
      } catch (historyError) {
        console.warn('[History] Sent, but could not save history:', historyError);
        showToast('Sent, but history could not be saved', 'danger');
      }
      console.log('[GGWave Firebase] Sent audio token');
    } catch (error) {
      // WEB_SAFE_BROWSING_ALERT_2026: RN Alert.alert is not supported on web.
      if (error instanceof TokenError && error.code === 'unsafe-link') {
        if (Platform.OS === 'web') {
          if (typeof window !== 'undefined') {
            window.alert(`Link blocked\n\n${error.message}`);
          }
        } else {
          Alert.alert('Link blocked', error.message, [{ text: 'OK' }]);
        }
      } else if (error instanceof TokenError && error.code === 'link-check-failed') {
        console.error('[GGWave Firebase] Link verification failed:', error);
        if (Platform.OS === 'web') {
          if (typeof window !== 'undefined') {
            window.alert(`Couldn't check link safety\n\n${error.message}`);
          }
        } else {
          showToast(TOAST_FOR[error.code], 'danger');
        }
      } else {
        console.error('[GGWave Firebase] Send failed:', error);
        showToast(error instanceof TokenError ? TOAST_FOR[error.code] : 'Broadcast failed', 'danger');
      }
    } finally {
      setPreparing(false);
    }
  }, [preparing, showToast]);
  return { preparing, transmitting, send };
}
