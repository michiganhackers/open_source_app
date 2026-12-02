import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FirebaseApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import type { Auth, Persistence } from 'firebase/auth';

// On iOS/Android, Metro resolves `firebase/auth` to its React Native build, which
// exports getReactNativePersistence. Its public type definitions don't list it.
const { getReactNativePersistence } = FirebaseAuth as typeof FirebaseAuth & {
  getReactNativePersistence: (storage: typeof AsyncStorage) => Persistence;
};

/** iOS/Android: keep the anonymous user in AsyncStorage so its id survives restarts. */
export function createAuth(app: FirebaseApp): Auth {
  try {
    return FirebaseAuth.initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    return FirebaseAuth.getAuth(app); // already initialized (e.g. fast refresh)
  }
}
