// INVISIBLE_MAIN_V1: Experimental 19-kHz shifted GGWave TX/RX.
// FIREBASE_RESTORED_GGWAVE_2026
import { requestRecordingPermissionsAsync } from "expo-audio";
import { setStringAsync } from "expo-clipboard";
import React, { useCallback, useEffect, useRef } from "react";
import { Alert, AppState, StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import type { IOSWebViewProps } from "react-native-webview/lib/WebViewTypes";

// import { openSafeUrl } from "@/services/open-link";
// import { SAFE_BROWSING_WARNING } from "@/services/safe-browsing";
// import {
//   deleteMyExpiredTokens,
//   parseAudioPayload,
//   resolveToken,
//   TokenError,
// } from "@/services/tokens";
import { openSafeUrl } from "@/services/open-link";
import { describeUrlRisk, getSafeUrl, URL_RISK_LABELS } from "@/utils/payload";
import { GGWAVE_JS_BASE64 } from "@/utils/ggwave-webview-source";
import { GGWAVE_HIGH_RX_WORKER_BASE64 } from "@/utils/ggwave-high-rx-worker-source";
import { attachSecureAudioTokenBridge, handleSecureAudioTokenResponse } from "@/services/secure-audio-token.native";
import { handleReceivedFirebaseAudio } from "@/services/received-firebase-audio";
import { deleteMyExpiredTokens, parseAudioPayload } from "@/services/tokens";
// import { describeUrlRisk, getSafeUrl, URL_RISK_LABELS } from "@/utils/payload";

import {
  attachGGWaveBridge,
  handleGGWaveMessage,
} from "@/utils/ggwave-utils.ios";

// Type-only adapter. Runtime WebView implementation is unchanged.
const TypedWebView = WebView as React.ComponentType<
  IOSWebViewProps & React.RefAttributes<WebView>
>;

const HTML = `
<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body>
<script>
(function () {
  function report(data) {
    window.ReactNativeWebView.postMessage(JSON.stringify(data));
  }

  function iosDiag(stage, details) {
    const info = {
      type: "ios-diag", stage,
      origin: location.origin,
      secure: Boolean(window.isSecureContext),
      mediaDevices: Boolean(navigator.mediaDevices),
      getUserMedia: Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      audioContext: Boolean(window.AudioContext || window.webkitAudioContext),
      userAgent: navigator.userAgent.slice(0, 130)
    };
    report(Object.assign(info, details || {}));
  }
  iosDiag("page-start");
  window.addEventListener("unhandledrejection", function(event) {
    iosDiag("unhandled-rejection", { error: String(event.reason) });
  });

  async function initialize() {
    try {
      const binary = atob("${GGWAVE_JS_BASE64}");

      const bytes = Uint8Array.from(
        binary,
        c => c.charCodeAt(0)
      );

      const source = new TextDecoder("utf-8").decode(bytes);

      const script = document.createElement("script");

      script.textContent =
        source + ";window.__ggwaveFactory = ggwave_factory;";

      document.head.appendChild(script);

      const ggwave = await window.__ggwaveFactory();
      iosDiag("wasm-ready");

      const parameters = ggwave.getDefaultParameters();

      parameters.sampleRateInp = 48000;
      parameters.sampleRateOut = 48000;

      // IMPORTANT: DSS was causing incompatible transmissions.
      parameters.operatingMode &=
        ~ggwave.GGWAVE_OPERATING_MODE_USE_DSS;

      const instance = ggwave.init(parameters);

      // INVISIBLE_MAIN_V1: independent decoder, never changes audible GGWave.
      const highParameters = ggwave.getDefaultParameters();
      highParameters.sampleRateInp = 48000;
      highParameters.sampleRateOut = 48000;
      highParameters.operatingMode &= ~ggwave.GGWAVE_OPERATING_MODE_USE_DSS;
      let highInstance = ggwave.init(highParameters);
      let highWorker = null;
      let highPending = [];
      let highPendingLength = 0;
      function resetHighReceiver() {
        highPending = [];
        highPendingLength = 0;
        if (highWorker) highWorker.postMessage({ type: 'reset' });
        try { if (ggwave.free) ggwave.free(highInstance); } catch (_) {}
        highInstance = ggwave.init(highParameters);
      }
      function feedHighReceiver(samples, rate) {
        if (!highWorker) return;
        highPending.push(samples);
        highPendingLength += samples.length;
        if (highPendingLength < 24000) return;
        const merged = new Float32Array(highPendingLength);
        let offset = 0;
        for (const part of highPending) { merged.set(part, offset); offset += part.length; }
        highPending = [];
        highPendingLength = 0;
        highWorker.postMessage({ type: 'feed', rate: Math.round(rate), buffer: merged.buffer }, [merged.buffer]);
      }
      try {
        const workerSource = atob("${GGWAVE_HIGH_RX_WORKER_BASE64}");
        const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }));
        highWorker = new Worker(workerUrl);
        setTimeout(function () { URL.revokeObjectURL(workerUrl); }, 5000);
        highWorker.onmessage = function(event) {
          const msg = event.data || {};
          if (msg.type === 'gh-error') { report({ type: 'high-rx-error', error: msg.error }); return; }
          if (msg.type !== 'gh-audio') return;
          const samples = new Float32Array(msg.buffer);
          for (let i = 0; i + 1024 <= samples.length; i += 1024) {
            try {
              const frame = samples.subarray(i, i + 1024);
              const decoded = ggwave.decode(highInstance,
                new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength));
              if (decoded && decoded.length) {
                const text = new TextDecoder('utf-8', { fatal: true }).decode(decoded);
                if (text) report({ type: 'rx-message', text: text, hex: '', highFrequency: true });
              }
            } catch (_) { /* Ignore malformed high-frequency frames. */ }
          }
        };
        highWorker.onerror = function(error) {
          report({ type: 'high-rx-error', error: String(error.message) });
        };
      } catch (error) {
        report({ type: 'high-rx-error', error: String(error) });
      }


      // Secure RNG for Firebase audio tokens; stays in HTTPS-origin WebView.
      window.__ggwaveSecureToken = function(id) {
        try {
          if (!window.crypto || !window.crypto.getRandomValues) {
            throw new Error('WebView secure RNG unavailable');
          }
          const bytes = new Uint8Array(12);
          window.crypto.getRandomValues(bytes);
          const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
          let token = '';
          for (let i = 0; i < bytes.length; i += 3) {
            const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
            token += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63];
            if (i + 1 < bytes.length) token += alphabet[(n >>> 6) & 63];
            if (i + 2 < bytes.length) token += alphabet[n & 63];
          }
          report({ type: 'ggwave-random-token', id, token });
        } catch (error) {
          report({ type: 'ggwave-random-token', id, error: String(error) });
        }
      };




      // Android GGWave microphone receiver.
      let rxStream = null;
      let rxContext = null;
      let rxSource = null;
      let rxProcessor = null;
      let rxGain = null;
      let rxStarting = false;
      let rxGeneration = 0;
      let lastDecodeError = 0;
      let rxDesired = false; // GGWAVE_PAUSE_RX_DURING_BROADCAST_V1

      window.stopGGWaveListening = async function(options) {
        if (!options || !options.preserveIntent) rxDesired = false;
        rxGeneration++;

        if (rxProcessor) {
          rxProcessor.onaudioprocess = null;
          try { rxProcessor.disconnect(); } catch (_) {}
        }

        if (rxSource) {
          try { rxSource.disconnect(); } catch (_) {}
        }

        if (rxGain) {
          try { rxGain.disconnect(); } catch (_) {}
        }

        if (rxStream) {
          rxStream.getTracks().forEach(function(track) {
            track.stop();
          });
        }

        if (rxContext) {
          try { await rxContext.close(); } catch (_) {}
        }

        rxStream = null;
        rxContext = null;
        rxSource = null;
        rxProcessor = null;
        rxGain = null;
        rxStarting = false;
        resetHighReceiver();

        report({ type: "rx-status", status: "stopped" });
      };

      window.startGGWaveListening = async function() {
        rxDesired = true;
        if (broadcasting || rxContext || rxStarting) return;

        const generation = ++rxGeneration;
        rxStarting = true;

        let stream = null;
        let context = null;
        let source = null;
        let processor = null;
        let gain = null;

        try {
          if (!navigator.mediaDevices ||
              !navigator.mediaDevices.getUserMedia) {
            throw new Error(
              "getUserMedia unavailable. Origin: " +
              location.origin +
              ", secure: " + window.isSecureContext
            );
          }

          report({
            type: "rx-status",
            status: "requesting microphone"
          });

          iosDiag("mic-request");
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              autoGainControl: false,
              noiseSuppression: false
            }
          });
          iosDiag("mic-granted", {
            tracks: stream.getAudioTracks().length,
            trackState: stream.getAudioTracks()[0] && stream.getAudioTracks()[0].readyState,
            trackRate: stream.getAudioTracks()[0] && stream.getAudioTracks()[0].getSettings().sampleRate
          });

          if (generation !== rxGeneration) {
            stream.getTracks().forEach(t => t.stop());
            return;
          }

          const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

          context = new AudioContextClass({
            sampleRate: 48000
          });

          if (context.sampleRate !== 48000) {
            throw new Error(
              "Expected 48000 Hz, got " + context.sampleRate
            );
          }

          iosDiag("audio-context-created", { rate: context.sampleRate, state: context.state });
          source = context.createMediaStreamSource(stream);
          processor = context.createScriptProcessor(1024, 1, 1);

          // Connect to the audio graph without audible output.
          gain = context.createGain();
          gain.gain.value = 0;

          let framesProcessed = 0;
          let lastFrameReport = Date.now();
          processor.onaudioprocess = function(event) {
            try {
              const samples = new Float32Array(
                event.inputBuffer.getChannelData(0)
              );

              framesProcessed++;
              if (Date.now() - lastFrameReport >= 5000) {
                let power = 0;
                for (let i = 0; i < samples.length; i++) power += samples[i] * samples[i];
                iosDiag("mic-frames", {
                  frames: framesProcessed,
                  rms: Math.sqrt(power / samples.length).toFixed(6),
                  contextState: context.state
                });
                lastFrameReport = Date.now();
              }
              feedHighReceiver(samples, context.sampleRate);
              const bytes = new Int8Array(samples.buffer);
              const decoded = ggwave.decode(instance, bytes);

              if (decoded && decoded.length > 0) {
                const output = Uint8Array.from(
                  decoded,
                  value => value & 255
                );

                const text = new TextDecoder(
                  "utf-8",
                  { fatal: true }
                ).decode(output);

                report({
                  type: "rx-message",
                  text: text,
                  hex: Array.from(output)
                    .map(b => b.toString(16).padStart(2, "0"))
                    .join(" ")
                });
              }
            } catch (error) {
              // Avoid flooding logs for every audio buffer.
              if (Date.now() - lastDecodeError > 5000) {
                lastDecodeError = Date.now();
                report({
                  type: "rx-error",
                  error: String(error)
                });
              }
            }
          };

          source.connect(processor);
          processor.connect(gain);
          gain.connect(context.destination);

          await context.resume();
          iosDiag("rx-context-resumed", { state: context.state });

          if (generation !== rxGeneration) {
            stream.getTracks().forEach(t => t.stop());
            processor.disconnect();
            source.disconnect();
            gain.disconnect();
            await context.close();
            return;
          }

          rxStream = stream;
          rxContext = context;
          rxSource = source;
          rxProcessor = processor;
          rxGain = gain;

          report({
            type: "rx-status",
            status: "listening",
            sampleRate: context.sampleRate
          });

        } catch (error) {
          iosDiag("mic-failure", { error: String(error), name: error && error.name });
          if (stream) {
            stream.getTracks().forEach(t => t.stop());
          }

          if (processor) {
            try { processor.disconnect(); } catch (_) {}
          }

          if (source) {
            try { source.disconnect(); } catch (_) {}
          }

          if (gain) {
            try { gain.disconnect(); } catch (_) {}
          }

          if (context) {
            try { await context.close(); } catch (_) {}
          }

          report({
            type: "rx-error",
            error: String(error),
            origin: location.origin,
            secure: window.isSecureContext
          });

        } finally {
          rxStarting = false;
        }
      };

      let broadcasting = false;


      // HIGHFREQ_HIDDEN_TRANSMIT: analytic-signal single-sideband 19 kHz shift.
      // Restore on RX by -19000 Hz shift and 2/3 resampling (ghFeed).
      function highFFT(re, im, inverse) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
          let bit = n >> 1;
          while (j & bit) { j ^= bit; bit >>= 1; }
          j ^= bit;
          if (i < j) {
            const tr = re[i]; re[i] = re[j]; re[j] = tr;
            const ti = im[i]; im[i] = im[j]; im[j] = ti;
          }
        }
        for (let len = 2; len <= n; len *= 2) {
          const ang = (inverse ? 2 : -2) * Math.PI / len;
          const wrStep = Math.cos(ang), wiStep = Math.sin(ang);
          for (let i = 0; i < n; i += len) {
            let wr = 1, wi = 0;
            for (let j = 0; j < len / 2; j++) {
              const a = i + j, b = a + len / 2;
              const ur = re[a], ui = im[a];
              const vr = re[b] * wr - im[b] * wi;
              const vi = re[b] * wi + im[b] * wr;
              re[a] = ur + vr; im[a] = ui + vi;
              re[b] = ur - vr; im[b] = ui - vi;
              const nextR = wr * wrStep - wi * wiStep;
              wi = wr * wiStep + wi * wrStep;
              wr = nextR;
            }
          }
        }
        if (inverse) {
          for (let i = 0; i < n; i++) {
            re[i] /= n;
            im[i] /= n;
          }
        }
      }

      function createHighFrequencyWaveform(samples) {
        const fs = 48000, stretch = 1.5, shift = 19000, pad = 8192;
        let n = 1;
        while (n < samples.length + 2 * pad) n *= 2;
        if (n > 1048576) throw new Error('High-frequency payload too long');
        const re = new Float64Array(n), im = new Float64Array(n);
        re.set(samples, pad);
        highFFT(re, im, false);

        // Keep only original GGWave's 1.5–6.6 kHz band, making an analytic
        // signal before shifting to ~20.0–23.4 kHz. 70 Hz soft edges.
        for (let k = 0; k < n; k++) {
          const f = k * fs / n;
          let weight = 0;
          if (k > 0 && k < n / 2) {
            if (f >= 1570 && f <= 6530) weight = 1;
            else if (f > 1500 && f < 1570)
              weight = .5 - .5 * Math.cos(Math.PI * (f - 1500) / 70);
            else if (f > 6530 && f < 6600)
              weight = .5 + .5 * Math.cos(Math.PI * (f - 6530) / 70);
          }
          re[k] *= 2 * weight;
          im[k] *= 2 * weight;
        }
        highFFT(re, im, true);

        // 1.5x time stretch with windowed-sinc interpolation, then SSB shift.
        const out = new Float32Array(Math.ceil(samples.length * stretch));
        const half = 16;
        let peak = 0;
        for (let i = 0; i < out.length; i++) {
          const x = pad + i / stretch;
          const base = Math.floor(x);
          let real = 0, quadrature = 0, norm = 0;
          for (let j = base - half + 1; j <= base + half; j++) {
            const d = x - j;
            const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
            const window = .5 + .5 * Math.cos(Math.PI * d / half);
            const w = sinc * window;
            real += re[j] * w;
            quadrature += im[j] * w;
            norm += w;
          }
          const phase = 2 * Math.PI * shift * i / fs;
          const value = (real * Math.cos(phase) - quadrature * Math.sin(phase)) / norm;
          if (!Number.isFinite(value)) throw new Error('High-frequency DSP produced invalid samples');
          out[i] = value;
          peak = Math.max(peak, Math.abs(value));
        }
        if (peak < 1e-7) throw new Error('High-frequency signal is empty');
        // Do not boost output; only attenuate to keep headroom.
        if (peak > 0.5) {
          const gain = 0.5 / peak;
          for (let i = 0; i < out.length; i++) out[i] *= gain;
        }
        return out;
      }

      window.broadcastGGWave = async function(command) {
        const id = command.id;
        const payload = command.payload;

        if (broadcasting) {
          report({
            type: "error",
            id,
            error: "Broadcast already in progress"
          });
          return;
        }

        broadcasting = true;
        let context = null;

        try {
          await window.stopGGWaveListening({ preserveIntent: true });
          report({ type: 'rx-status', status: 'paused for broadcast' });
          const waveform = ggwave.encode(
            instance,
            payload,
            ggwave.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST,
            10
          );

          if (!waveform || waveform.byteLength === 0) {
            throw new Error("GGWave returned no audio");
          }

          const baseSamples = new Float32Array(
            waveform.buffer,
            waveform.byteOffset,
            waveform.byteLength / 4
          );
          const samples = command.mode === "high"
            ? createHighFrequencyWaveform(baseSamples)
            : baseSamples;

          const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

          context = new AudioContextClass({
            sampleRate: 48000
          });

          const buffer = context.createBuffer(
            1,
            samples.length,
            48000
          );

          buffer.getChannelData(0).set(samples);

          const player = context.createBufferSource();

          player.buffer = buffer;
          player.connect(context.destination);

          const finished = new Promise(resolve => {
            player.onended = resolve;
          });

          await context.resume();

          if (context.state !== "running") {
            throw new Error("AudioContext could not start");
          }

          player.start();

          report({
            type: "started",
            id,
            payload,
            bytes: waveform.byteLength
          });

          await finished;

          report({
            type: "complete",
            id
          });

        } catch (error) {
          report({
            type: "error",
            id,
            error: String(error)
          });

        } finally {
          if (context) {
            try {
              await context.close();
            } catch (_) {}
          }

          broadcasting = false;
          // Reopen the mic after playback has ended and buffers settle.
          if (rxDesired) {
            setTimeout(function() {
              if (rxDesired && !broadcasting) {
                window.startGGWaveListening();
              }
            }, 500);
          }
        }
      };

      iosDiag("bridge-ready");
      report({ type: "ready" });

    } catch (error) {
      iosDiag("init-failure", { error: String(error) });
      report({
        type: "init-error",
        error: String(error)
      });
    }
  }

  initialize();
})();
</script>
</body>
</html>
`;

// /**
//  * Everything is tokenized: audio only ever carries `aq1:<token>`. Look the
//  * token up in Firestore, re-check any links with Safe Browsing on this
//  * device, and only then show the message.
//  */
// async function handleReceivedToken(text: string) {
//   const token = parseAudioPayload(text);
//   if (!token) {
//     console.log("[GGWave RX] Ignoring non-token payload.");
//     return;
//   }

//   let message;
//   try {
//     message = await resolveToken(token);
//   } catch (error) {
//     console.error("[GGWave RX] Token lookup failed:", error);
//     Alert.alert(
//       "Couldn't load message",
//       error instanceof TokenError ? error.message : "Something went wrong."
//     );
//     return;
//   }

//   if (!message) {
//     Alert.alert(
//       "Message unavailable",
//       "This message has expired or doesn't exist."
//     );
//     return;
//   }

//   const copyButton = {
//     text: "Copy",
//     onPress: () => {
//       setStringAsync(message.payload).catch(() => {});
//     },
//   };

//   if (message.linkCheck?.status === "unsafe") {
//     // Show the warning but never offer to open the link.
//     Alert.alert("Possibly dangerous link", `${SAFE_BROWSING_WARNING}\n\n${message.payload}`, [
//       { text: "Close", style: "cancel" },
//     ]);
//     return;
//   }

//   const url = message.kind === "url" ? getSafeUrl(message.payload) : null;
//   if (!url) {
//     // Plain text, or a link that isn't https (shown but not opened).
//     Alert.alert("Message received", message.payload, [
//       copyButton,
//       { text: "Close", style: "cancel" },
//     ]);
//     return;
//   }

//   const notes = describeUrlRisk(url).map(risk => URL_RISK_LABELS[risk]);
//   if (message.linkCheck?.status === "unknown") {
//     notes.push("This link couldn't be checked for safety.");
//   }

//   Alert.alert(
//     "Link received",
//     [url.hostname, message.payload, ...notes].join("\n\n"),
//     [
//       { text: "Decline", style: "cancel" },
//       copyButton,
//       {
//         text: "Open",
//         onPress: () => {
//           openSafeUrl(url).catch(error => {
//             console.error("[GGWave RX] Couldn't open link:", error);
//           });
//         },
//       },
//     ],
//     { cancelable: true }
//   );
// }

export default function GGWaveAndroidHost() {
  const webViewRef = useRef<WebView>(null);
  const readyRef = useRef(false);
  const permissionRef = useRef(false);
  const foregroundRef = useRef(
    AppState.currentState !== "background" &&
    AppState.currentState !== "inactive"
  );
  const recentRef = useRef({ text: "", time: 0 });
  const lastSentRef = useRef({ text: "", time: 0 });

  const syncListening = useCallback(() => {
    if (!readyRef.current || !webViewRef.current) return;

    const shouldListen =
      foregroundRef.current && permissionRef.current;

    console.log(
      "[GGWave RX] Automatic listener:",
      shouldListen ? "starting" : "stopping"
    );

    webViewRef.current.injectJavaScript(
      shouldListen
        ? "window.startGGWaveListening(); true;"
        : "window.stopGGWaveListening(); true;"
    );
  }, []);

//   useEffect(() => {
//     // Spark plan has no automatic TTL deletes; remove this device's expired tokens.
//     void deleteMyExpiredTokens();
//   }, []);

  useEffect(() => {
    let mounted = true;

    requestRecordingPermissionsAsync()
      .then(result => {
        if (!mounted) return;

        permissionRef.current = result.granted;

        console.log(
          "[GGWave RX] Microphone permission:",
          result.granted ? "granted" : "denied"
        );

        syncListening();
      })
      .catch(error => {
        console.error("[GGWave RX] Permission error:", error);
      });

    const subscription = AppState.addEventListener(
      "change",
      state => {
        foregroundRef.current = state === "active";
        syncListening();
      }
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [syncListening]);

  const sendCommand = useCallback((command: {
    id: number;
    payload: string;
  }) => {
    webViewRef.current?.injectJavaScript(
      "window.broadcastGGWave(" +
      JSON.stringify(command) +
      "); true;"
    );
  }, []);

  useEffect(() => {
    return attachGGWaveBridge(sendCommand);
  }, [sendCommand]);

  // Firebase token RNG piggybacks on the same mounted WebView as GGWave.
  useEffect(() => {
    return attachSecureAudioTokenBridge((id) => {
      webViewRef.current?.injectJavaScript(
        "window.__ggwaveSecureToken(" + id + "); true;"
      );
    });
  }, []);

  // Spark has no TTL job on the free plan. Cleanup failures are nonfatal.
  useEffect(() => { void deleteMyExpiredTokens(); }, []);

  return (
    <View pointerEvents="none" style={styles.hidden}>
      <TypedWebView
        ref={webViewRef}
        source={{ html: HTML, baseUrl: "https://localhost/" }}
        originWhitelist={["*"]}
        javaScriptEnabled={true}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback={true}
        onMessage={(event) => {
          const raw = event.nativeEvent.data;
          let message: any;

          try {
            message = JSON.parse(raw);
          } catch {
            handleGGWaveMessage(raw);
            return;
          }

          if (message.type === "ios-diag") {
            `console.log("[IOS GG DIAG]", JSON.stringify(message));`
            return;
          }

          if (message.type === "ready") {
            readyRef.current = true;
            handleGGWaveMessage(raw);
            syncListening();
            return;
          }

          if (message.type === "started") {
            lastSentRef.current = {
              text: message.payload,
              time: Date.now(),
            };
          }

          if (message.type === 'ggwave-random-token') {
            handleSecureAudioTokenResponse(message);
            return;
          }

          if (message.type === "rx-status") {
            console.log("[GGWave RX]", message.status);
            return;
          }

          if (message.type === "high-rx-error") {
            console.warn("[GGWave HIGH RX]", message.error);
            return;
          }

          if (message.type === "rx-error") {
            console.error("[GGWave RX]", message.error);
            return;
          }

          if (message.type === "rx-message") {
            const text = String(message.text || "").trim();
            if (!parseAudioPayload(text)) {
              // Audio now transports aq1: tokens; ignore unrelated GGWave traffic.
              return;
            }

            const now = Date.now();
            if (text === lastSentRef.current.text && now - lastSentRef.current.time < 15000) {
              return;
            }
            if (text === recentRef.current.text && now - recentRef.current.time < 30000) {
              return;
            }
            recentRef.current = { text, time: now };
            console.log("[GGWave Firebase] Received audio token");
            void handleReceivedFirebaseAudio(text);
            return;
          }

          handleGGWaveMessage(raw);
        }}
        onLoadStart={() => console.log("[IOS GG DIAG] WebView load started")}
        onLoadEnd={() => console.log("[IOS GG DIAG] WebView load ended")}
        onContentProcessDidTerminate={() => console.error("[IOS GG DIAG] WKWebView process terminated")}
        onError={(event) => {
          handleGGWaveMessage(JSON.stringify({
            type: "init-error",
            error: event.nativeEvent.description,
          }));
        }}
        style={{ flex: 1 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 2,
    height: 2,
    opacity: 0.01,
  },
});
