import React, { useEffect, useState, useRef } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import WebViewScreen from './src/WebViewScreen';
import { requestNotificationPermissions } from './src/notify';
import { registerBackgroundTask } from './src/backgroundTask';
import { checkAndNotify } from './src/checkArticles';
import { registerForPushAsync, getStoredPushToken } from './src/push';
import { addNotifiedGuids } from './src/storage';

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/** Remembers which article a tapped/shown notification belongs to. */
function recordNotificationGuid(data: unknown): void {
  const guid = (data as { guid?: unknown } | null | undefined)?.guid;
  if (typeof guid === 'string' && guid) {
    void addNotifiedGuids([guid]);
  }
}

export default function App() {
  const [articleUrl, setArticleUrl] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const notifCount = useRef(0);
  const lastResponse = Notifications.useLastNotificationResponse();

  const handleNotifUrl = (url: string) => {
    notifCount.current += 1;
    setArticleUrl(url);
  };

  useEffect(() => {
    if (
      lastResponse &&
      lastResponse.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
    ) {
      recordNotificationGuid(lastResponse.notification.request.content.data);
      const url = lastResponse.notification.request.content.data?.url as string | undefined;
      if (url) handleNotifUrl(url);
    }
  }, [lastResponse]);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(response => {
      recordNotificationGuid(response.notification.request.content.data);
      const url = response.notification.request.content.data?.url as string | undefined;
      if (url) handleNotifUrl(url);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let mounted = true;
    const init = async () => {
      try {
        await registerBackgroundTask();
        const granted = await requestNotificationPermissions();
        if (mounted && !granted) {
          Alert.alert(
            'Οι ειδοποιήσεις είναι απενεργοποιημένες',
            'Για να λαμβάνετε ειδοποιήσεις όταν βγαίνει νέο άρθρο, ενεργοποιήστε τις ειδοποιήσεις της εφαρμογής από τις ρυθμίσεις.',
            [
              { text: 'Ακύρωση', style: 'cancel' },
              { text: 'Ρυθμίσεις', onPress: () => Linking.openSettings() },
            ]
          );
        } else if (granted) {
          // Push token for the GitHub Actions pipeline. On the first ever
          // registration copy it to the clipboard so it can be pasted into the
          // repository secret exactly once.
          const hadToken = (await getStoredPushToken()) !== null;
          const { token, error } = await registerForPushAsync();
          if (!mounted) return;
          if (!token) {
            // Never fail silently - the user needs to know registration broke.
            Alert.alert('Σφάλμα εγγραφής push', error ?? 'Άγνωστο σφάλμα.');
          } else if (!hadToken) {
            try {
              await Clipboard.setStringAsync(token);
            } catch (copyError) {
              console.warn('Clipboard copy failed:', copyError);
            }
            Alert.alert(
              'Push token αντιγράφηκε',
              `${token}\n\nΕπικολλήστε το στο GitHub repository: Settings → Secrets and variables → Actions → New repository secret, όνομα EXPO_PUSH_TOKEN.`
            );
          }
        }
      } catch (error) {
        console.error('App initialization failed:', error);
      } finally {
        if (mounted) setInitialized(true);
      }
      // Check for articles published while the app was closed. Not awaited so
      // the first paint is not blocked by the network request.
      checkAndNotify('launch');
    };
    init();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    // The scheduled background task only runs while the app is in the
    // background, so re-check on resume and every 15 minutes while active.
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') checkAndNotify();
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') checkAndNotify();
    }, CHECK_INTERVAL_MS);
    return () => {
      appStateSubscription.remove();
      clearInterval(interval);
    };
  }, []);

  if (!initialized) return null;

  // SafeAreaProvider supplies the status-bar / notch / gesture-bar insets that
  // WebViewScreen pads around, so content always renders below the status bar.
  // initialWindowMetrics makes the insets available synchronously on first paint.
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <WebViewScreen notificationUrl={articleUrl} notifCount={notifCount.current} />
    </SafeAreaProvider>
  );
}
