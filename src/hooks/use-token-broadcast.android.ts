import { useCallback, useState } from "react";
import { useToast } from "@/state/toast";
import { play_string_as_ggwave } from "@/utils/ggwave-utils";
import type { TransmissionOrigin } from "@/types/transmission";
import type { useBroadcast } from "./use-broadcast";

// AUDIO TEST: Firebase token creation disabled on Android.
export function useTokenBroadcast(
  _broadcast: ReturnType<typeof useBroadcast>
) {
  const [preparing, setPreparing] = useState(false);
  const { showToast } = useToast();

  const send = useCallback(async (
    payload: string,
    _origin: TransmissionOrigin
  ) => {
    if (preparing) return;
    setPreparing(true);
    try {
      await play_string_as_ggwave(payload);
      console.log("[GGWave AUDIO TEST] Sent:", payload);
      showToast("GGWave sent", "success");
    } catch (error) {
      console.error("[GGWave AUDIO TEST] Send failed:", error);
      showToast("Broadcast failed", "danger");
    } finally {
      setPreparing(false);
    }
  }, [preparing, showToast]);

  return { preparing, send };
}
