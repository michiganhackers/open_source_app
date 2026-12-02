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
import { GGWAVE_JS_BASE64 } from "@/utils/ggwave-webview-source";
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


      // Android GGWave microphone receiver.
      let rxStream = null;
      let rxContext = null;
      let rxSource = null;
      let rxProcessor = null;
      let rxGain = null;
      let rxStarting = false;
      let rxGeneration = 0;
      let lastDecodeError = 0;

      window.stopGGWaveListening = async function() {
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

        report({ type: "rx-status", status: "stopped" });
      };

      window.startGGWaveListening = async function() {
        if (rxContext || rxStarting) return;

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
          const waveform = ggwave.encode(
            instance,
            payload,
            ggwave.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST,
            10
          );

          if (!waveform || waveform.byteLength === 0) {
            throw new Error("GGWave returned no audio");
          }

          const samples = new Float32Array(
            waveform.buffer,
            waveform.byteOffset,
            waveform.byteLength / 4
          );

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

          if (message.type === "rx-status") {
            console.log("[GGWave RX]", message.status);
            return;
          }

          if (message.type === "rx-error") {
            console.error("[GGWave RX]", message.error);
            return;
          }

          if (message.type === "rx-message") {
            const text = String(message.text || "").trim();

            console.log("[GGWave RX] RECEIVED:", text);
            console.log("[GGWave RX] HEX:", message.hex);

            const now = Date.now();

            // Ignore our own recent broadcasts.
            if (
              text === lastSentRef.current.text &&
              now - lastSentRef.current.time < 15000
            ) {
              return;
            }

            // Suppress repeated prompts from the same audio.
            if (
              text === recentRef.current.text &&
              now - recentRef.current.time < 30000
            ) {
              return;
            }

            recentRef.current = { text, time: now };

            // AUDIO_TEST_IOS_BACKEND_DISABLED
            // Original Firebase lookup:
            // void handleReceivedToken(text);

            Alert.alert("GGWave received", text, [
              {
                text: "Copy",
                onPress: () => { void setStringAsync(text); },
              },
              { text: "Close", style: "cancel" },
            ]);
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
