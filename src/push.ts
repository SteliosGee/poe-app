import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureNotificationChannel } from './notify';

const PUSH_TOKEN_KEY = 'poe_push_token';

/**
 * Fetches the Expo push token for this installation and stores it locally so
 * it can be copied into the GitHub Actions secret once. Safe to call on every
 * launch - the token is refreshed and re-stored each time.
 */
export async function registerForPushAsync(): Promise<string | null> {
  try {
    // On Android 13+ a notification channel must exist before a push token
    // can be issued (and before the permission prompt can appear).
    await ensureNotificationChannel();

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;
    if (!projectId) {
      console.warn('Push: no EAS project id found in the app config');
      return null;
    }

    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
    return token;
  } catch (error) {
    console.warn('Push token registration failed:', error);
    return null;
  }
}

export async function getStoredPushToken(): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(PUSH_TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}
