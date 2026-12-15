import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureNotificationChannel } from './notify';
import { syncPushTokenToFirestore } from './firebase';

const PUSH_TOKEN_KEY = 'poe_push_token';

export interface PushRegistrationResult {
  token: string | null;
  /** Greek, user-facing explanation when token is null. */
  error?: string;
}

/**
 * Fetches the Expo push token for this installation and stores it locally.
 * Safe to call on every launch - the token is refreshed and re-stored each
 * time. Retries once because `getExpoPushTokenAsync` talks to Expo's servers
 * and can fail transiently (offline, timeout), per the SDK docs.
 */
export async function registerForPushAsync(): Promise<PushRegistrationResult> {
  // On Android 13+ a notification channel must exist before a push token
  // can be issued (and before the permission prompt can appear).
  await ensureNotificationChannel();

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;
  if (!projectId) {
    console.warn('Push: no EAS project id found in the app config');
    return { token: null, error: 'Δεν βρέθηκε το project id της εφαρμογής (app config).' };
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
      // Fire-and-forget: publish the token so the server-side cron can find
      // this device. Never delays or fails the registration flow.
      void syncPushTokenToFirestore(token, Constants.expoConfig?.version ?? 'unknown');
      return { token };
    } catch (error) {
      lastError = error;
      console.warn(`Push token attempt ${attempt + 1} failed:`, error);
    }
  }

  console.warn('Push token registration failed:', lastError);
  return {
    token: null,
    error: 'Αποτυχία λήψης push token. Δεν είναι δυνατή η σύνδεση με τους διακομιστές ειδοποιήσεων - δοκιμάστε ξανά όταν το τηλέφωνο έχει internet.',
  };
}

export async function getStoredPushToken(): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(PUSH_TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}
