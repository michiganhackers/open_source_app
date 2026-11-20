import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { signInAnonymously, type Auth, type User } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

import { createAuth } from './firebase-auth';

// EXPO_PUBLIC_* values are inlined at build time, so each must be read with a literal key.
const config: FirebaseOptions = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

export class FirebaseNotConfiguredError extends Error {
  constructor() {
    super('Firebase is not configured. Fill in the EXPO_PUBLIC_FIREBASE_* values in .env.local.');
    this.name = 'FirebaseNotConfiguredError';
  }
}

type FirebaseHandles = { app: FirebaseApp; auth: Auth; db: Firestore };

let handles: FirebaseHandles | null = null;

/** Lazily initializes Firebase so a missing config only fails the features that need it. */
export function getFirebase(): FirebaseHandles {
  if (handles) return handles;
  if (!config.apiKey || !config.projectId || !config.appId) throw new FirebaseNotConfiguredError();
  const app = getApps().length ? getApp() : initializeApp(config);
  handles = { app, auth: createAuth(app), db: getFirestore(app) };
  return handles;
}

let signInPromise: Promise<User> | null = null;

/**
 * Returns the current anonymous user, signing in silently the first time.
 * The user id is persisted, so it stays the same across app launches.
 */
export function ensureSignedIn(): Promise<User> {
  if (!signInPromise) {
    signInPromise = (async () => {
      const { auth } = getFirebase();
      await auth.authStateReady();
      if (auth.currentUser) return auth.currentUser;
      const credential = await signInAnonymously(auth);
      return credential.user;
    })().catch((error) => {
      signInPromise = null; // allow a retry, e.g. after the network comes back
      throw error;
    });
  }
  return signInPromise;
}
