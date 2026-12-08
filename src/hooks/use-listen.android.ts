import { useCallback, useEffect, useRef, useState } from "react";
import { LISTEN_TIMEOUT_MS } from "@/constants/limits";
import { getDeviceId, newRecordId } from "@/services/device-id";
import { useToast } from "@/state/toast";
import type { Broadcast } from "@/types/transmission";
import { classifyPayload } from "@/utils/payload";
import { onGGWaveReceive } from "@/utils/ggwave-utils.android";
import { useStopOnLeave } from "./use-stop-on-leave";

export type ListenStatus = "idle" | "listening" | "received" | "error";
export type ReceivedMessage = Broadcast & { receivedAt: string };

// AUDIO TEST: Receive actual GGWave audio, not mock-server data.
export function useListen() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<ListenStatus>("idle");
  const [received, setReceived] = useState<ReceivedMessage | null>(null);
  const [secondsLeft, setSecondsLeft] =
    useState(LISTEN_TIMEOUT_MS / 1000);

  const unsubscribe = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const halt = useCallback(() => {
    unsubscribe.current?.();
    unsubscribe.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const stop = useCallback(() => {
    halt();
    setStatus(s => s === "listening" ? "idle" : s);
  }, [halt]);

  useStopOnLeave(stop);
  useEffect(() => () => halt(), [halt]);

  const start = useCallback(() => {
    halt();
    setReceived(null);
    setStatus("listening");

    const deadline = Date.now() + LISTEN_TIMEOUT_MS;
    setSecondsLeft(LISTEN_TIMEOUT_MS / 1000);

    unsubscribe.current = onGGWaveReceive(payload => {
      halt();
      const receivedAt = new Date().toISOString();

      setReceived({
        id: newRecordId(),
        payload,
        kind: classifyPayload(payload),
        createdAt: receivedAt,
        receivedAt,
        deviceId: getDeviceId(),
      });

      setStatus("received");
      showToast("Message received", "success");
      console.log("[GGWave AUDIO TEST] Received:", payload);
    });

    timer.current = setInterval(() => {
      const remaining = Math.max(
        0, Math.ceil((deadline - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
      if (remaining === 0) {
        halt();
        setStatus("idle");
      }
    }, 250);
  }, [halt, showToast]);

  const dismiss = useCallback(() => {
    halt();
    setReceived(null);
    setStatus("idle");
  }, [halt]);

  return { status, received, secondsLeft, start, stop, dismiss };
}
