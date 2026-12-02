# Firebase tokens: setup

Audio now carries only a short token (`aq1:` + 16 characters). The real text or
link lives in Firestore for 15 minutes. Links are checked with Google Safe
Browsing before they're saved and again on the receiving phone.

Everything below runs on the free Spark plan.

## 1. Firebase console (AudioQR project)

1. **Register a Web app.** Project Overview > Add app > Web (`</>`). Any nickname,
   no Hosting. Copy the `firebaseConfig` values into `.env.local` (step 3).
   The app uses the Firebase JS SDK, so it's a *Web* app even on Android.
2. **Turn on Anonymous sign-in.** Security > Authentication > Sign-in method >
   Add new provider > Anonymous > Enable > Save.
3. **Publish the rules.** Databases & Storage > Firestore > Rules. Replace
   everything with the contents of `firestore.rules`, then Publish.
   (Or: `npx firebase-tools login`, then
   `npx firebase-tools deploy --only firestore:rules --project <project-id>`.)

You don't need to create the `tokens` collection; the first broadcast creates it.

## 2. Safe Browsing API key (free, non-commercial use only)

1. Open https://console.cloud.google.com and select the same project
   (every Firebase project is a Google Cloud project).
2. APIs & Services > Library > search "Safe Browsing API" > Enable.
   No billing account is needed.
3. APIs & Services > Credentials > Create credentials > API key.
4. Edit the key > API restrictions > Restrict key > tick only
   **Safe Browsing API** > Save. Leave application restrictions at "None":
   Android-app restrictions need special request headers that `fetch` doesn't send.

If the app makes money later, switch to Google's Web Risk API.

## 3. `.env.local`

Copy `.env.example` to `.env.local` and fill in the seven new values.
Restart `npx expo start` afterwards; `EXPO_PUBLIC_*` values are read at bundle time.

## 4. Install and run

```bash
npx expo install firebase @react-native-async-storage/async-storage
npx expo start --tunnel
```

`@react-native-async-storage/async-storage` is a native module. It's included in
Expo Go; if you use a development build, rebuild it once (`npx expo run:android`).

## How it works

| Step | Where |
|---|---|
| Sender taps Broadcast | `hooks/use-token-broadcast.ts` |
| Links checked with Safe Browsing (fails closed if the check can't run) | `services/safe-browsing.ts` |
| Anonymous sign-in, write `tokens/{sha256(token)}` | `services/firebase.ts`, `services/tokens.ts` |
| ggwave plays `aq1:<token>` | `utils/ggwave-utils.android.ts` |
| Receiver decodes, looks up token, re-checks links, shows Alert | `components/GGWaveAndroidHost.tsx` |
| Each phone deletes its own expired tokens on launch | `deleteMyExpiredTokens()` |

Change the 15-minute lifetime in two places together:
`TOKEN_TTL_MS` in `src/constants/limits.ts` and `duration.value(15, 'm')` in `firestore.rules`.

## Known limits (free plan, no server)

- The Safe Browsing check runs on the phone, so a modified app could skip it
  when sending. The receiving phone checks again and never offers to open a
  flagged link, so that check is the one that protects people.
- Links written without `http(s)://` (e.g. `evil.com`) aren't checked.
- Anyone signed in who hears or records the audio can read the message for 15 minutes.
- No per-user rate limit on creating tokens.
- History still uses the json-server mock.
