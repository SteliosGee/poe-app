import { Platform } from 'react-native';
import { getApp, getApps, initializeApp } from 'firebase/app';
import { doc, getFirestore, setDoc } from 'firebase/firestore';

/**
 * Firebase web app config (registered as "POE Web" in project `poe-mobile`).
 * This is public client configuration - it ships inside the APK by design.
 */
const firebaseConfig = {
  apiKey: 'AIzaSyBNvjEF0mJTZAW93tiAf5QfPRt8g8DOgMA',
  appId: '1:162371395406:web:506f1d182e113669c0c81f',
  authDomain: 'poe-mobile.firebaseapp.com',
  messagingSenderId: '162371395406',
  projectId: 'poe-mobile',
  storageBucket: 'poe-mobile.firebasestorage.app',
};

function getFirebaseApp() {
  return getApps().length ? getApp() : initializeApp(firebaseConfig);
}

/**
 * Best-effort registration of this installation's push token in Firestore so
 * the scheduled GitHub Actions cron can discover every device automatically -
 * no per-user setup and no pasting tokens into repository secrets.
 *
 * Never throws and never blocks: push notifications keep working through the
 * EXPO_PUSH_TOKEN fallback even when Firestore is unreachable. Security rules
 * require the document id to equal the token, which `setDoc` guarantees here.
 */
export async function syncPushTokenToFirestore(
  token: string,
  appVersion: string
): Promise<void> {
  try {
    const db = getFirestore(getFirebaseApp());
    await setDoc(doc(db, 'pushTokens', token), {
      token,
      platform: Platform.OS,
      appVersion,
      updatedAt: Date.now(),
    });
    console.log('Push token synced to Firestore');
  } catch (error) {
    console.warn('Firestore push token sync failed (non-fatal):', error);
  }
}
