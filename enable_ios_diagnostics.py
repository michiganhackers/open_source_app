#!/usr/bin/env python3
"""iOS-only GGWave diagnostics scaffold for merged audible-GGWave branch.

Run from project root: python3 enable_ios_diagnostics.py [--check|--restore]
Does not modify Android component, Android layout/utility, or backend code.
"""
from pathlib import Path
import argparse
import json
import shutil

ap = argparse.ArgumentParser()
ap.add_argument('--check', action='store_true')
ap.add_argument('--restore', action='store_true')
a = ap.parse_args()
root = Path.cwd()
backup = root / '.ios-diagnostics-backup'
manifest = backup / 'manifest.json'

paths = {
    'android_host': Path('src/components/GGWaveAndroidHost.tsx'),
    'android_util': Path('src/utils/ggwave-utils.android.ts'),
    'android_layout': Path('src/app/_layout.android.tsx'),
    'android_index': Path('src/app/(tabs)/index.android.tsx'),
    'ios_host': Path('src/components/GGWaveIOSHost.tsx'),
    'ios_util': Path('src/utils/ggwave-utils.ios.ts'),
    'ios_layout': Path('src/app/_layout.ios.tsx'),
    'ios_index': Path('src/app/(tabs)/index.ios.tsx'),
    'ios_test': Path('src/components/IOSGGWaveTest.tsx'),
    'config': Path('app.json'),
}

def absolute(key):
    return root / paths[key]

def replace_once(src, before, after, label):
    count = src.count(before)
    if count != 1:
        raise ValueError(f'{label}: expected one anchor, found {count}. No files changed.')
    return src.replace(before, after, 1)

if a.restore:
    if not manifest.exists():
        raise SystemExit('STOP: No diagnostics installation manifest')
    records = json.loads(manifest.read_text())
    for item in records:
        p = root / item['path']
        if item['existed']:
            shutil.copyfile(backup / item['path'], p)
        elif p.exists():
            p.unlink()
    shutil.rmtree(backup)
    print('RESTORED: Previous iOS files and app.json. Android unchanged.')
    raise SystemExit(0)

if backup.exists():
    raise SystemExit('STOP: Existing .ios-diagnostics-backup; do not overwrite it. Use --restore first.')

try:
    for key in ['android_host','android_util','android_layout','android_index','config']:
        if not absolute(key).is_file():
            raise ValueError(f'Missing required project file: {paths[key]}')

    original_host = absolute('android_host').read_text()
    original_layout = absolute('ios_layout').read_text() if absolute('ios_layout').exists() else absolute('android_layout').read_text()
    original_util = absolute('ios_util').read_text() if absolute('ios_util').exists() else absolute('android_util').read_text()
    original_index = absolute('ios_index').read_text() if absolute('ios_index').exists() else absolute('android_index').read_text()
    config = json.loads(absolute('config').read_text())

    if absolute('ios_host').exists() or absolute('ios_test').exists():
        raise ValueError('An iOS diagnostics component already exists. Leave it unchanged.')

    # iOS own host isolates all WKWebView experimentation from Android.
    host = original_host
    host = replace_once(host,
        '    window.ReactNativeWebView.postMessage(JSON.stringify(data));\n  }',
        '''    window.ReactNativeWebView.postMessage(JSON.stringify(data));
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
  });''', 'iOS diagnostic function')
    host = replace_once(host,
        '      const ggwave = await window.__ggwaveFactory();',
        '      const ggwave = await window.__ggwaveFactory();\n      iosDiag("wasm-ready");',
        'WASM ready')
    host = replace_once(host,
        '          stream = await navigator.mediaDevices.getUserMedia({',
        '          iosDiag("mic-request");\n          stream = await navigator.mediaDevices.getUserMedia({',
        'mic request')
    host = replace_once(host,
        '          });\n\n          if (generation !== rxGeneration) {\n            stream.getTracks().forEach(t => t.stop());',
        '''          });
          iosDiag("mic-granted", {
            tracks: stream.getAudioTracks().length,
            trackState: stream.getAudioTracks()[0] && stream.getAudioTracks()[0].readyState,
            trackRate: stream.getAudioTracks()[0] && stream.getAudioTracks()[0].getSettings().sampleRate
          });

          if (generation !== rxGeneration) {
            stream.getTracks().forEach(t => t.stop());''',
        'mic-granted')
    host = replace_once(host,
        '          source = context.createMediaStreamSource(stream);',
        '''          iosDiag("audio-context-created", { rate: context.sampleRate, state: context.state });
          source = context.createMediaStreamSource(stream);''',
        'audio context')
    host = replace_once(host,
        '          processor.onaudioprocess = function(event) {',
        '''          let framesProcessed = 0;
          let lastFrameReport = Date.now();
          processor.onaudioprocess = function(event) {''',
        'audio frames counters')
    host = replace_once(host,
        '              const bytes = new Int8Array(samples.buffer);',
        '''              framesProcessed++;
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
              const bytes = new Int8Array(samples.buffer);''',
        'mic frame diagnostics')
    host = replace_once(host,
        '          await context.resume();\n\n          if (generation !== rxGeneration) {',
        '          await context.resume();\n          iosDiag("rx-context-resumed", { state: context.state });\n\n          if (generation !== rxGeneration) {',
        'receiver context resumed')
    host = replace_once(host,
        '        } catch (error) {\n          if (stream) {',
        '        } catch (error) {\n          iosDiag("mic-failure", { error: String(error), name: error && error.name });\n          if (stream) {',
        'mic failure')
    host = replace_once(host,
        '      report({ type: "ready" });',
        '      iosDiag("bridge-ready");\n      report({ type: "ready" });',
        'bridge ready')
    host = replace_once(host,
        '    } catch (error) {\n      report({\n        type: "init-error",',
        '    } catch (error) {\n      iosDiag("init-failure", { error: String(error) });\n      report({\n        type: "init-error",',
        'init failure')
    host = replace_once(host,
        'baseUrl: "https://appassets.androidplatform.net/"',
        'baseUrl: "https://localhost/"',
        'iOS provisional HTTPS base URL')
    host = replace_once(host,
        '        mediaPlaybackRequiresUserAction={false}',
        '        mediaPlaybackRequiresUserAction={false}\n        allowsInlineMediaPlayback={true}',
        'iOS inline media')
    host = replace_once(host,
        '          if (message.type === "ready") {',
        '''          if (message.type === "ios-diag") {
            console.log("[IOS GG DIAG]", JSON.stringify(message));
            return;
          }

          if (message.type === "ready") {''',
        'native message diagnostics')
    host = replace_once(host,
        '        onError={(event) => {',
        '''        onLoadStart={() => console.log("[IOS GG DIAG] WebView load started")}
        onLoadEnd={() => console.log("[IOS GG DIAG] WebView load ended")}
        onContentProcessDidTerminate={() => console.error("[IOS GG DIAG] WKWebView process terminated")}
        onError={(event) => {''',
        'WebView navigation diagnostics')

    layout = original_layout
    layout = replace_once(layout,
        'import GGWaveAndroidHost from "@/components/GGWaveAndroidHost";',
        'import GGWaveIOSHost from "@/components/GGWaveIOSHost";\nimport IOSGGWaveTest from "@/components/IOSGGWaveTest";',
        'iOS layout imports')
    layout = replace_once(layout, '<GGWaveAndroidHost />', '<GGWaveIOSHost />', 'iOS host mount')
    layout = replace_once(layout,
        '          </Stack>',
        '          </Stack>\n          {__DEV__ ? <IOSGGWaveTest /> : null}',
        'iOS debug button mount')

    test = '''import React from "react";
import { Alert, Button, StyleSheet, View } from "react-native";
import { play_string_as_ggwave } from "@/utils/ggwave-utils";

/** Development-only direct beeps: bypasses Firebase token registration. */
export default function IOSGGWaveTest() {
  return (
    <View style={styles.badge}>
      <Button title="iOS beep test" onPress={() => {
        console.log("[IOS GG DIAG] Manual TX requested");
        play_string_as_ggwave("IOS-RAW-TEST")
          .then(() => {
            console.log("[IOS GG DIAG] Manual TX completed");
            Alert.alert("GGWave", "Test audio finished playing");
          })
          .catch(error => {
            console.error("[IOS GG DIAG] Manual TX failed", String(error));
            Alert.alert("GGWave TX error", String(error));
          });
      }} />
    </View>
  );
}
const styles = StyleSheet.create({
  badge: { position: "absolute", top: 52, right: 8, zIndex: 100, backgroundColor: "white" }
});
'''

    config.setdefault('expo',{}).setdefault('ios',{}).setdefault('infoPlist',{})['NSMicrophoneUsageDescription'] = 'Allow microphone access to detect nearby GGWave audio messages.'
    outputs = {
        paths['ios_host']: host,
        paths['ios_layout']: layout,
        paths['ios_util']: original_util,
        paths['ios_index']: original_index,
        paths['ios_test']: test,
        paths['config']: json.dumps(config, indent=2) + '\n',
    }
    if a.check:
        print('VERIFIED: iOS host/route imports and diagnostic anchors match. No files changed.')
        print('The iOS WKWebView microphone/audio behavior is still unverified without an iPhone.')
        raise SystemExit(0)
    backup.mkdir()
    records = []
    for path, content in outputs.items():
        destination = root / path
        existed = destination.exists()
        records.append({'path': str(path), 'existed': existed})
        if existed:
            original = backup / path
            original.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(destination, original)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(content)
    manifest.write_text(json.dumps(records, indent=2))
    print('INSTALLED: iOS-only GGWave host, iOS home screen, diagnostics, and raw beep test.')
    print('Android host/layout/utility and Firebase code remain unchanged.')
    print('NEXT: npx expo export --platform ios --clear')
except (ValueError, OSError, json.JSONDecodeError) as ex:
    raise SystemExit('STOP: ' + str(ex))
