import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { signInAnonymously, type Auth, type User } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

import { createAuth } from './firebase-auth';

// EXPO_PUBLIC_* values are inlined at build time, so each must be read with a literal key.
const config: FirebaseOptions = {
  apiKey: "AIzaSyDxxOgOSMn8YttallTGbkH7bDasPVJvxLE",
  authDomain: "audioqr-84764.firebaseapp.com",
  projectId: "audioqr-84764",
  storageBucket: "audioqr-84764.firebasestorage.app",
  messagingSenderId: "550164649485",
  appId: "1:550164649485:web:55d71edb03dfc46c64e744"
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
