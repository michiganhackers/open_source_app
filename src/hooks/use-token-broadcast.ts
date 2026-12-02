// import { useCallback, useState } from 'react';
// import { Alert } from 'react-native';

// import { createToken, encodeAudioPayload, TokenError, type TokenErrorCode } from '@/services/tokens';
// import { useToast, type ToastMessage } from '@/state/toast';
// import type { TransmissionOrigin } from '@/types/transmission';
// import { play_string_as_ggwave } from '@/utils/ggwave-utils';

// import type { useBroadcast } from './use-broadcast';

// const TOAST_FOR: Record<TokenErrorCode, ToastMessage> = {
//   empty: 'Broadcast failed',
//   'too-long': 'Broadcast failed',
//   'unsafe-link': 'Broadcast failed',
//   'link-check-failed': "Couldn't check link safety",
//   'not-configured': "Firebase isn't set up",
//   network: "Couldn't reach Firebase",
// };

// /**
//  * Stores the payload in Firestore, then plays only the token over sound.
//  * `broadcast.start` still drives the progress UI and history with the real text.
//  */
// export function useTokenBroadcast(broadcast: ReturnType<typeof useBroadcast>) {
//   const { showToast } = useToast();
//   const [preparing, setPreparing] = useState(false);

//   const send = useCallback(
//     async (payload: string, origin: TransmissionOrigin) => {
//       if (preparing) return;
//       setPreparing(true);
//       let token: string;
//       try {
//         token = await createToken(payload);
//       } catch (error) {
//         if (error instanceof TokenError && error.code === 'unsafe-link') {
//           Alert.alert('Link blocked', error.message);
//         } else {
//           console.error('[broadcast] token failed:', error);
//           showToast(error instanceof TokenError ? TOAST_FOR[error.code] : 'Broadcast failed', 'danger');
//         }
//         return;
//       } finally {
//         setPreparing(false);
//       }

//       play_string_as_ggwave(encodeAudioPayload(token)).catch((error) => {
//         console.error('[broadcast] ggwave failed:', error);
//       });
//       broadcast.start(payload, origin);
//     },
//     [broadcast, preparing, showToast],
//   );

//   return { preparing, send };
// }


// AUDIO_TEST_BACKEND_DISABLED
// Temporary direct GGWave sending without Firebase.

import { useCallback, useState } from "react";
import { useToast } from "@/state/toast";
import { play_string_as_ggwave } from "@/utils/ggwave-utils";
import type { TransmissionOrigin } from "@/types/transmission";
import type { useBroadcast } from "./use-broadcast";

export function useTokenBroadcast(
  _broadcast: ReturnType<typeof useBroadcast>
) {
  const { showToast } = useToast();
  const [preparing, setPreparing] = useState(false);

  const send = useCallback(async (
    payload: string,
    _origin: TransmissionOrigin
  ) => {
    if (preparing) return;
    setPreparing(true);

    try {
      await play_string_as_ggwave(payload);
      console.log("[GGWave] Sent:", payload);
      showToast("GGWave sent", "success");
    } catch (error) {
      console.error("[GGWave] Send failed:", error);
      showToast("Broadcast failed", "danger");
    } finally {
      setPreparing(false);
    }
  }, [preparing, showToast]);

  return { preparing, send };
}
