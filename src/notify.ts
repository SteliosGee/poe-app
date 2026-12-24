import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { addNotifiedGuids, hasNotifiedGuid } from './storage';

export const NOTIFICATION_CHANNEL_ID = 'poe-news';

/** `data.source` marker used by pushes sent from the GitHub Actions cron. */
export const CRON_PUSH_SOURCE = 'poe-cron';

Notifications.setNotificationHandler({
  handleNotification: async notification => {
    const data = notification.request.content.data as
      | { guid?: unknown; source?: unknown }
      | null
      | undefined;

    // Pushes from the cron carry a source marker. When the app is in the
    // foreground and has already reported the same article with a local
    // notification, drop the push so the user is not notified twice.
    if (data?.source === CRON_PUSH_SOURCE && typeof data.guid === 'string' && data.guid) {
      if (await hasNotifiedGuid(data.guid)) {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }
      await addNotifiedGuids([data.guid]);
    }

    return {
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    };
  },
});

let channelCreated = false;

export async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (channelCreated) return;
  try {
    await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNEL_ID, {
      name: 'POE News',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#1a5276',
    });
    channelCreated = true;
  } catch (error) {
    console.error('Failed to create notification channel:', error);
  }
}

export interface NotificationPermissionState {
  granted: boolean;
  /** True while Android would still show the system permission dialog again. */
  canAskAgain: boolean;
}

/**
 * Reads the current notification permission state. On Android 13+ the system
 * dialog can be requested again on later launches while `canAskAgain` is
 * true; once the user chose "don't ask again" (or denied twice) it is false
 * and the only way back is the system settings screen.
 */
export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  try {
    await ensureNotificationChannel();
    const permission = await Notifications.getPermissionsAsync();
    return {
      granted: permission.status === 'granted',
      canAskAgain: permission.canAskAgain !== false,
    };
  } catch (error) {
    console.error('Failed to read notification permissions:', error);
    return { granted: false, canAskAgain: true };
  }
}

export async function requestNotificationPermissions(): Promise<boolean> {
  try {
    await ensureNotificationChannel();
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status === 'granted') return true;
    if (existing.canAskAgain === false) return false;
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  } catch (error) {
    console.error('Failed to request notification permissions:', error);
    return false;
  }
}

export async function sendNotification(
  title: string,
  body: string,
  url?: string,
  guid?: string
): Promise<boolean> {
  try {
    await ensureNotificationChannel();
    const data: { url?: string; guid?: string } = {};
    if (url) data.url = url;
    if (guid) data.guid = guid;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data,
        sound: true,
      },
      // On Android the channel must be part of the trigger; `content.channelId`
      // is not a valid field and would be silently ignored, sending the
      // notification to the generic fallback channel instead of "POE News".
      trigger: Platform.OS === 'android' ? { channelId: NOTIFICATION_CHANNEL_ID } : null,
    });
    return true;
  } catch (error) {
    console.error('Failed to schedule notification:', error);
    return false;
  }
}

