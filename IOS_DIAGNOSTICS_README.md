# iOS GGWave diagnostics — merged audible-app branch

This is an **iOS-only test scaffold**, not a claim that WKWebView microphone capture works in Expo Go on iPhone. Based on the merged `spencer/ggwave-android-working` project (Firebase PR #1) with the user's platform-specific `.ios.ts` utility and `.ios.tsx` layout copies.

## What it does

- Creates `src/components/GGWaveIOSHost.tsx` from the current Android implementation, then adds iOS-specific WebView diagnostics. **Does not change the Android host.**
- Sets a provisional `https://localhost/` base URL on the iOS WebView. This is **not equivalent to hosting the page over HTTPS**. The logs report the real security context; `getUserMedia` may still be unavailable.
- Makes `_layout.ios.tsx` mount this iOS-only host.
- Creates the iOS route `src/app/(tabs)/index.ios.tsx` to show the real GGWave audio screen, instead of the generic mock-server screen.
- Adds a **development-only iOS beep test** that sends `IOS-RAW-TEST` through the WebView bridge without a Firebase token.
- Reports WKWebView page/startup, WASM availability, `getUserMedia` availability, microphone grant/failure, audio-context state, and audio-processing frame counts every ~5 seconds.
- Adds `ios.infoPlist.NSMicrophoneUsageDescription` for **future custom development builds**. Changing app.json cannot alter Expo Go's installed app permissions.
- Copies the Android GGWave utility to `.ios.ts` only when none exists; otherwise preserves the iOS utility already on disk.
- Leaves Firebase, security rules, Android and web implementations unchanged.

## Install

Put `enable_ios_diagnostics.py` inside the existing `~/App-testing` folder (the project after merging PR #1). Run:

```bash
cd ~/App-testing
python3 enable_ios_diagnostics.py --check
python3 enable_ios_diagnostics.py
npx expo export --platform ios --clear
npx expo export --platform android --clear
```

`--check` verifies that it can find known code anchors and **does not write files**. The actual installation creates `.ios-diagnostics-backup`, containing copies of pre-existing iOS files and `app.json` for restoration.

Run `npx expo start --tunnel --clear` when an iPhone tester is available. The tester can open it from another city, without being next to the developer. In Expo Go, inspect Metro logs for:

- `[IOS GG DIAG] ... "stage":"page-start" ...` and `"stage":"wasm-ready"` — WebView and GGWave startup
- `"stage":"mic-request"` then `"stage":"mic-granted"` or `"stage":"mic-failure"` — microphone request
- `[GGWave RX] listening` plus `"stage":"mic-frames"` — stream actually feeding WebAudio buffers
- `[IOS GG DIAG] Manual TX ...` after tapping **iOS beep test** — raw GGWave transmission, no Firebase

`[GGWave RX] RECEIVED: IOS-RAW-TEST` is the raw-reception checkpoint (a non-token message will then be ignored by token lookup intentionally).

If initialization succeeds but microphone permission or audio-context creation fails, the diagnostics will narrow down the issue. It may require an iOS development build or a native audio capture path. **Passing `expo export` does not guarantee iOS runtime behavior.**

### Rollback

```bash
cd ~/App-testing
python3 enable_ios_diagnostics.py --restore
```

The restore command deletes only newly created iOS diagnostic files and restores existing iOS files and `app.json` from the backup. It never modifies Android. Do not move or remove `.ios-diagnostics-backup` before rollback.
