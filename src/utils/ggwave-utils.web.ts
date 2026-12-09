import ggwave_factory from "ggwave";
import { createHighFrequencyWaveform } from "./ggwave-high-tx";
import { GGWAVE_HIGH_RX_WORKER_BASE64 } from "./ggwave-high-rx-worker-source";

let state_promise: Promise<GgwaveState> | null = null;

// Use this whenever you need ggwave. It is never null.
export function get_ggwave(): Promise<GgwaveState> {
  if (state_promise === null) {
    state_promise = (async () => {
      const ggwave = await ggwave_factory();

      const parameters = ggwave.getDefaultParameters();
      parameters.sampleRateInp = 48000;
      parameters.sampleRateOut = 48000;
      parameters.operatingMode &= ~ggwave.GGWAVE_OPERATING_MODE_USE_DSS;

      const instance = ggwave.init(parameters);
      return { ggwave, instance };
    })().catch((error) => {
      state_promise = null; // Retry after a transient WebAssembly failure.
      throw error;
    });
  }
  return state_promise;
}

export async function string_to_ggwaveform(
  payload: string,
): Promise<Int8Array> {
  const { ggwave, instance } = await get_ggwave();
  return ggwave.encode(
    instance,
    payload,
    ggwave.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST,
    10,
  );
}

// WEB_SELF_RX_PAUSE_DURING_TX_V1
// Only one live mic decoder should feed the shared GGWave instance at a time.

// INVISIBLE_MAIN_V1: a separate high-frequency DSP worker and GGWave decoder.
type WebHighRx = { feed(samples: Float32Array): void; stop(): void };
function createWebHighRx(
  ggwave: Awaited<ReturnType<typeof get_ggwave>>['ggwave'],
  onMessage: (message: string) => void,
): WebHighRx {
  const params = ggwave.getDefaultParameters();
  params.sampleRateInp = 48000;
  params.sampleRateOut = 48000;
  params.operatingMode &= ~ggwave.GGWAVE_OPERATING_MODE_USE_DSS;
  const highInstance = ggwave.init(params);
  let worker: Worker;
  let objectUrl: string | null = null;
  let pending: Float32Array[] = [];
  let pendingLength = 0;
  let stopped = false;
  try {
    objectUrl = URL.createObjectURL(new Blob([atob(GGWAVE_HIGH_RX_WORKER_BASE64)],
      { type: 'application/javascript' }));
    worker = new Worker(objectUrl);
  } catch (error) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (ggwave.free) ggwave.free(highInstance);
    throw error;
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  worker.onmessage = (event: MessageEvent) => {
    if (stopped || event.data?.type !== 'gh-audio') return;
    const samples = new Float32Array(event.data.buffer);
    for (let i = 0; i + 1024 <= samples.length; i += 1024) {
      try {
        const frame = samples.subarray(i, i + 1024);
        const decoded = ggwave.decode(highInstance,
          new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength));
        if (decoded && decoded.length) {
          const text = new TextDecoder('utf-8', { fatal: true }).decode(decoded);
          if (text) onMessage(text);
        }
      } catch (_) { /* Invalid audio, not an app error. */ }
    }
  };
  worker.onerror = (event) => console.warn('[GGWave HIGH RX]', event.message);
  return {
    feed(samples: Float32Array) {
      if (stopped) return;
      pending.push(samples);
      pendingLength += samples.length;
      if (pendingLength < 24000) return;
      const combined = new Float32Array(pendingLength);
      let offset = 0;
      for (const part of pending) { combined.set(part, offset); offset += part.length; }
      pending = [];
      pendingLength = 0;
      worker.postMessage({ type: 'feed', rate: 48000, buffer: combined.buffer }, [combined.buffer]);
    },
    stop() {
      stopped = true;
      pending = [];
      worker.terminate();
      if (ggwave.free) ggwave.free(highInstance);
    },
  };
}

type WebCapture = {
  stream: MediaStream;
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  recorder: ScriptProcessorNode;
  high: WebHighRx | null;
};

type WebReceiveSession = {
  onMessage: (text: string) => void;
  onStatus?: (status: string) => void;
  closed: boolean;
  revision: number;
  opening: boolean;
  capture: WebCapture | null;
};

let receiveSession: WebReceiveSession | null = null;
let activeBroadcasts = 0;

function stopWebCapture(session: WebReceiveSession): void {
  // Also invalidates pending getUserMedia() requests.
  session.revision += 1;
  const capture = session.capture;
  session.capture = null;
  if (!capture) return;

  capture.high?.stop();
  capture.recorder.onaudioprocess = null;
  capture.recorder.disconnect();
  capture.source.disconnect();
  capture.stream.getTracks().forEach((track) => track.stop());
  void capture.context.close().catch(() => {});
}

async function startWebCapture(session: WebReceiveSession): Promise<void> {
  if (session.closed || activeBroadcasts > 0 || session.opening || session.capture) return;

  session.opening = true;
  const revision = session.revision;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;

  try {
    // Request permission first: on mobile this must begin from the user's tap.
    session.onStatus?.('Asking Chrome for microphone access…');
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot access the microphone API.');
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false,
      },
    });
    if (session.closed || activeBroadcasts > 0 || revision !== session.revision) return;

    session.onStatus?.('Microphone allowed; initializing GGWave…');
    const { ggwave, instance } = await get_ggwave();
    if (session.closed || activeBroadcasts > 0 || revision !== session.revision) return;

    session.onStatus?.('GGWave ready; starting audio capture…');
    context = new AudioContext({ sampleRate: 48000 });
    const source = context.createMediaStreamSource(stream);
    const recorder = context.createScriptProcessor(1024, 1, 1);

    recorder.onaudioprocess = (event) => {
      if (session.closed || activeBroadcasts > 0 ||
          session.capture?.recorder !== recorder) return;
      try {
        const floats = new Float32Array(event.inputBuffer.getChannelData(0));
        session.capture?.high?.feed(floats);
        const bytes = new Int8Array(floats.buffer);
        const result = ggwave.decode(instance, bytes);
        if (result && result.length > 0) {
          session.onMessage(new TextDecoder('utf-8', { fatal: true }).decode(result));
        }
      } catch (error) {
        // Ignore corrupted packets; keep listening for a valid GGWave token.
        if (!session.closed) console.debug('[GGWave WEB RX] Dropped invalid audio packet');
      }
    };

    source.connect(recorder);
    recorder.connect(context.destination);
    await context.resume();
    session.capture = { stream, context, source, recorder, high: null };
    try {
      session.capture.high = createWebHighRx(ggwave, session.onMessage);
    } catch (error) {
      console.warn('[GGWave HIGH RX] Could not start; audible mode still works:', error);
    }
    session.onStatus?.('Microphone active');
    stream = null;   // Session now owns these resources.
    context = null;
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    if (context) void context.close().catch(() => {});
    session.opening = false;

    // If a broadcast interrupted mic permission/startup, retry once safe.
    if (!session.closed && activeBroadcasts === 0 &&
        !session.capture && revision !== session.revision) {
      void startWebCapture(session).catch((error) => {
        console.error('[GGWave WEB RX] Could not resume microphone:', error);
      });
    }
  }
}

/** Pause microphone reception, play the complete waveform, then resume 500ms later. */
export async function play_ggwaveform(waveform: Int8Array): Promise<void> {
  activeBroadcasts += 1;
  if (receiveSession) stopWebCapture(receiveSession);

  let audioCtx: AudioContext | null = null;
  try {
    const floats = new Float32Array(
      waveform.buffer,
      waveform.byteOffset,
      waveform.byteLength / 4,
    );

    audioCtx = new AudioContext({ sampleRate: 48000 });
    const buffer = audioCtx.createBuffer(1, floats.length, 48000);
    buffer.getChannelData(0).set(floats);

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(audioCtx.destination);

    await audioCtx.resume();
    await new Promise<void>((resolve, reject) => {
      source.onended = () => resolve();
      try {
        source.start();
      } catch (error) {
        reject(error);
      }
    });
  } finally {
    if (audioCtx) await audioCtx.close().catch(() => {});
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
    activeBroadcasts -= 1;
    if (activeBroadcasts === 0 && receiveSession && !receiveSession.closed) {
      try {
        await startWebCapture(receiveSession);
      } catch (error) {
        console.error('[GGWave WEB RX] Could not resume microphone:', error);
      }
    }
  }
}

/** Creates a stoppable microphone receiver; sending automatically pauses and resumes it. */
export async function listen_ggwaveform(onMessage: (text: string) => void, onStatus?: (status: string) => void) {
  if (receiveSession) {
    receiveSession.closed = true;
    stopWebCapture(receiveSession);
  }

  const session: WebReceiveSession = {
    onMessage,
    onStatus,
    closed: false,
    revision: 0,
    opening: false,
    capture: null,
  };
  receiveSession = session;

  try {
    await startWebCapture(session);
  } catch (error) {
    session.closed = true;
    stopWebCapture(session);
    if (receiveSession === session) receiveSession = null;
    throw error;
  }

  return () => {
    if (session.closed) return;
    session.closed = true;
    stopWebCapture(session);
    if (receiveSession === session) receiveSession = null;
  };
}

export async function play_string_as_ggwave(payload: string) {
  await play_ggwaveform(await string_to_ggwaveform(payload));
}

// INVISIBLE_MAIN_V1: Mode choice does not change the Firebase token format.
export async function play_high_frequency_ggwave(payload: string): Promise<void> {
  const encoded = await string_to_ggwaveform(payload);
  const normal = new Float32Array(encoded.buffer, encoded.byteOffset, encoded.byteLength / 4);
  const shifted = createHighFrequencyWaveform(normal);
  await play_ggwaveform(new Int8Array(shifted.buffer, shifted.byteOffset, shifted.byteLength));
}
