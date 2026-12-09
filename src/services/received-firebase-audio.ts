// FIREBASE_RESTORED_GGWAVE_2026
import { Alert } from 'react-native';
import { openSafeUrl } from '@/services/open-link';
import { recordReceivedTransmission } from '@/services/history-store';
import { SAFE_BROWSING_WARNING } from '@/services/safe-browsing';
import { parseAudioPayload, resolveToken, TokenError } from '@/services/tokens';
import { describeUrlRisk, getSafeUrl, URL_RISK_LABELS } from '@/utils/payload';

export async function handleReceivedFirebaseAudio(text: string): Promise<void> {
  const token = parseAudioPayload(text);
  if (!token) return;

  let message;
  try {
    message = await resolveToken(token);
  } catch (error) {
    console.error('[GGWave Firebase] Token lookup failed:', error);
    Alert.alert('Could not load message',
      error instanceof TokenError ? error.message : 'Something went wrong.',
      [{ text: 'OK' }]);
    return;
  }
  if (!message) {
    Alert.alert('Message unavailable', 'This message has expired or does not exist.', [{ text: 'OK' }]);
    return;
  }

  if (message.linkCheck?.status === 'unsafe') {
    Alert.alert('Possibly dangerous link',
      `${SAFE_BROWSING_WARNING}\n\n${message.payload}`, [{ text: 'OK' }]);
    return;
  }
  if (message.linkCheck?.status === 'unknown') {
    Alert.alert('Link could not be verified',
      'The link safety check was unavailable, so this link cannot be opened.\n\n' + message.payload,
      [{ text: 'OK' }]);
    return;
  }

  const url = message.kind === 'url' ? getSafeUrl(message.payload) : null;

  if (!url) {
    void recordReceivedTransmission(message.payload).catch(error =>
      console.warn('[History] Could not save text:', error));
    Alert.alert('Message received', message.payload, [{ text: 'OK' }]);
    return;
  }

  let recorded = false;

  const decide = (status: 'accepted' | 'declined') => {
    if (recorded) return;
    recorded = true;
    void recordReceivedTransmission(message.payload, status).catch(error =>
      console.warn('[History] Could not save link decision:', error));
  };

  const risks = describeUrlRisk(url).map(risk => URL_RISK_LABELS[risk]);

  Alert.alert('Link received', [
    'Received from a nearby device. Only accept links you trust.',
    message.payload, ...risks,
  ].join('\n\n'), [
    {
      text: 'Decline',
      style: 'cancel',
      onPress: () => decide('declined')
    },
    {
      text: 'Accept',
      onPress: () => {
        decide('accepted');
        void openSafeUrl(url).catch(error =>
          console.error('[GGWave Firebase] Link open failed:', error));
      }
    },
  ], {
    cancelable: true,
    onDismiss: () => decide('declined')
  });
}
