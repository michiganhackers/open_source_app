// WEB_ALWAYS_LISTEN_NO_RECEIVE_TAB_V1
// Mounted once in the web root layout, across Share/History navigation.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { Sheet } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { openSafeUrl } from '@/services/open-link';
import { recordReceivedTransmission } from '@/services/history-store';
import { parseAudioPayload, resolveToken, type ResolvedToken } from '@/services/tokens';
import { useToast } from '@/state/toast';
import { listen_ggwaveform } from '@/utils/ggwave-utils.web';
import { getSafeUrl } from '@/utils/payload';

export default function WebAutoGGWaveReceiver() {
  const { showToast } = useToast();
  const [received, setReceived] = useState<ResolvedToken | null>(null);
  const [micUnavailable, setMicUnavailable] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);
  const handlingRef = useRef(false);
  const lastTokenRef = useRef({ token: '', time: 0 });

  const activate = useCallback(() => {
    const generation = ++generationRef.current;
    stopRef.current?.();
    stopRef.current = null;
    setMicUnavailable(false);

    void listen_ggwaveform((text) => {
      if (generation !== generationRef.current || handlingRef.current) return;
      const token = parseAudioPayload(text);
      if (!token) return;

      const now = Date.now();
      if (token === lastTokenRef.current.token && now - lastTokenRef.current.time < 30000) {
        return;
      }
      lastTokenRef.current = { token, time: now };
      handlingRef.current = true;

      void resolveToken(token).then((message) => {
        if (generation !== generationRef.current) return;
        if (!message) {
          showToast('Message expired or not found', 'danger');
          handlingRef.current = false;
          return;
        }
        setReceived(message);
        if (message.kind !== 'url' && (!message.linkCheck || message.linkCheck.status === 'safe')) {
          void recordReceivedTransmission(message.payload).catch((error) => {
            console.warn('[History] Could not save web received message:', error);
          });
        }
        showToast('Message received', 'success');
        // Remain busy until the receiver popup is dismissed.
      }).catch((error) => {
        if (generation !== generationRef.current) return;
        console.error('[GGWave WEB RX] Firebase lookup failed:', error);
        showToast("Couldn't reach Firebase", 'danger');
        handlingRef.current = false;
      });
    }).then((stop) => {
      if (generation !== generationRef.current) stop();
      else {
        stopRef.current = stop;
      }
    }).catch((error) => {
      if (generation !== generationRef.current) return;
      console.error('[GGWave WEB RX] Microphone permission/start failed:', error);
      setMicUnavailable(true);
    });
  }, [showToast]);

  useEffect(() => {
    activate();
    return () => {
      generationRef.current++;
      stopRef.current?.();
      stopRef.current = null;
    };
  }, [activate]);

  const finishReceived = (decision: 'accepted' | 'declined') => {
    if (!received || !handlingRef.current) return;

    handlingRef.current = false;
    const message = received;
    setReceived(null);

    if (message.kind === 'url' && message.linkCheck?.status === 'safe') {
      void recordReceivedTransmission(message.payload, decision).catch(
        error => console.warn('[History] Could not save link decision:', error)
      );
    }
  };

  const dismiss = () => finishReceived('declined');

  const url = received?.kind === 'url'
    ? getSafeUrl(received.payload) : null;
  const allowedUrl = url && received?.linkCheck?.status === 'safe'
    ? url : null;
  const unsafe = received?.linkCheck?.status === 'unsafe';
  const unknown = received?.linkCheck?.status === 'unknown';

  const accept = () => {
    if (!allowedUrl) return;

    finishReceived('accepted');
    void openSafeUrl(allowedUrl).catch(error => {
      console.error('[GGWave WEB RX] Could not open link:', error);
      showToast("Couldn't open link", 'danger');
    });
  };

  return (
    <>
      {micUnavailable && (
        <View style={styles.micPrompt}>
          <ThemedText type="small" themeColor="textSecondary">
            Microphone is off. Allow access to receive GGWave messages.
          </ThemedText>
          <PrimaryButton
            label="Enable microphone"
            icon="listen"
            size="small"
            onPress={activate}
          />
        </View>
      )}
      <Sheet
        visible={received !== null}
        title={url ? 'Link received' : 'Message received'}
        icon={url ? 'open' : 'listen'}
        onClose={dismiss}
        actions={
          url ? (
            <>
              <PrimaryButton label="Decline" variant="ghost" onPress={dismiss} />
              {allowedUrl && <PrimaryButton label="Accept" icon="open" onPress={accept} />}
            </>
          ) : (
            <PrimaryButton label="OK" onPress={dismiss} />
          )
        }
      >
        {received && (
          <>
            <ThemedText selectable>{received.payload}</ThemedText>
            {unsafe && (
              <ThemedText type="small">
                Google Safe Browsing flags this link as possibly dangerous. Opening is disabled.
              </ThemedText>
            )}
            {unknown && (
              <ThemedText type="small">
                This link could not be checked for safety. Opening is disabled.
              </ThemedText>
            )}
          </>
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  micPrompt: {
    position: 'absolute', top: 24, right: 16, zIndex: 1000,
    maxWidth: 280, padding: 12, gap: 8,
    borderRadius: 8, backgroundColor: '#eeeeee',
  },
});
