// WEB_FIREBASE_GGWAVE_RECEIVER_V1
// Web-only Share page: actual browser microphone -> GGWave -> Firebase token.
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDeviceId, newRecordId } from '@/services/device-id';
import { parseAudioPayload, resolveToken, TokenError } from '@/services/tokens';
import type { LinkVerdict } from '@/services/safe-browsing';
import { useToast } from '@/state/toast';
import type { Broadcast } from '@/types/transmission';
import { listen_ggwaveform } from '@/utils/ggwave-utils.web';

import { useStopOnLeave } from './use-stop-on-leave';

export type ListenStatus = 'idle' | 'listening' | 'received' | 'error';
export type ReceivedMessage = Broadcast & {
  receivedAt: string;
  linkCheck: LinkVerdict | null;
};

export function useListen() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<ListenStatus>('idle');
  const [received, setReceived] = useState<ReceivedMessage | null>(null);
  const [errorText, setErrorText] = useState('');
  const stopMicRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);
  const resolvingRef = useRef(false);

  // Invalidates unresolved permission prompts / Firebase lookups too.
  const halt = useCallback(() => {
    generationRef.current += 1;
    stopMicRef.current?.();
    stopMicRef.current = null;
    resolvingRef.current = false;
  }, []);

  const stop = useCallback(() => {
    halt();
    setStatus((previous) => previous === 'listening' ? 'idle' : previous);
  }, [halt]);

  useStopOnLeave(stop);
  useEffect(() => () => halt(), [halt]);

  const start = useCallback(() => {
    halt();
    setReceived(null);
    setErrorText('');
    setStatus('listening');
    const generation = generationRef.current;

    void listen_ggwaveform((rawAudio) => {
      if (generationRef.current !== generation || resolvingRef.current) return;
      const token = parseAudioPayload(rawAudio);
      if (!token) return; // Ignore non-Firebase GGWave broadcasts.

      resolvingRef.current = true;
      void (async () => {
        try {
          const message = await resolveToken(token);
          if (generationRef.current !== generation) return;
          if (!message) {
            setErrorText('Message expired or unavailable. Try sending it again.');
            setStatus('error');
            showToast('Message expired or not found', 'danger');
            halt();
            return;
          }
          const receivedAt = new Date().toISOString();
          const entry: ReceivedMessage = {
            id: newRecordId(),
            payload: message.payload,
            kind: message.kind,
            createdAt: message.createdAt.toISOString(),
            receivedAt,
            deviceId: getDeviceId(),
            linkCheck: message.linkCheck,
          };
          halt();
          setReceived(entry);
          setStatus('received');
          showToast('Message received', 'success');
        } catch (error) {
          if (generationRef.current !== generation) return;
          console.error('[GGWave WEB RX] Firebase lookup failed:', error);
          setErrorText(error instanceof TokenError ? error.message : 'Could not load the message from Firebase.');
          setStatus('error');
          showToast("Couldn't reach Firebase", 'danger');
          halt();
        } finally {
          if (generationRef.current === generation) resolvingRef.current = false;
        }
      })();
    }).then((stopMic) => {
      if (generationRef.current !== generation) {
        stopMic(); // User pressed Stop while browser permission dialog was open.
      } else {
        stopMicRef.current = stopMic;
      }
    }).catch((error) => {
      if (generationRef.current !== generation) return;
      console.error('[GGWave WEB RX] Microphone start failed:', error);
      setErrorText('Microphone unavailable or permission denied. Allow microphone access and try again.');
      setStatus('error');
      halt();
    });
  }, [halt, showToast]);

  const dismiss = useCallback(() => {
    halt();
    setReceived(null);
    setErrorText('');
    setStatus('idle');
  }, [halt]);

  return { status, received, errorText, start, stop, dismiss };
}
