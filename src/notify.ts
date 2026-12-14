import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { RSSItem } from './rss';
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

export async function requestNotificationPermissions(): Promise<boolean> {
  try {
    await ensureNotificationChannel();
    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === 'granted') return true;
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
  url?: string
): Promise<boolean> {
  try {
    await ensureNotificationChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data: url ? { url } : {},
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

export async function sendNewArticlesNotification(items: RSSItem[]): Promise<boolean> {
  if (items.length === 0) return true;
  if (items.length === 1) {
    return sendNotification('Νέο Άρθρο - Π.Ο.Ε.', items[0].title, items[0].link);
  }
  return sendNotification(
    `${items.length} Νέα Άρθρα - Π.Ο.Ε.`,
    items[0].title + ` και ${items.length - 1} ακόμα`,
    items[0].link
  );
}
