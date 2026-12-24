import React, { useEffect, useState, useRef } from 'react';
import {
  Alert,
  AppState,
  Image,
  Linking,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import WebViewScreen from './src/WebViewScreen';
import {
  requestNotificationPermissions,
  getNotificationPermissionState,
} from './src/notify';
import { registerBackgroundTask } from './src/backgroundTask';
import { checkAndNotify } from './src/checkArticles';
import { registerForPushAsync } from './src/push';
import {
  addNotifiedGuids,
  getNotifSettingsPromptAt,
  setNotifSettingsPromptAt,
} from './src/storage';
import { SPLASH_IMAGE_URI } from './src/splashData';

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
// Re-prompt about enabling notifications in system settings at most weekly.
const SETTINGS_PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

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
  const [firstLoadEnded, setFirstLoadEnded] = useState(false);
  const notifCount = useRef(0);
  const pushRegisteredRef = useRef(false);
  const settingsPromptShownRef = useRef(false);
  const lastResponse = Notifications.useLastNotificationResponse();

  /** Registers this device's push token (idempotent). */
  const ensurePushRegistered = async (silent: boolean): Promise<void> => {
    if (pushRegisteredRef.current) return;
    // Registers the push token: stored locally and published to Firestore so
    // the server-side cron finds this device automatically.
    const { token, error } = await registerForPushAsync();
    if (token) {
      pushRegisteredRef.current = true;
    } else if (!silent) {
      // Never fail silently - the user needs to know registration broke.
      Alert.alert('Σφάλμα εγγραφής push', error ?? 'Άγνωστο σφάλμα.');
    }
  };

  /** Prompts to enable notifications in system settings (at most weekly). */
  const promptEnableNotifications = async (): Promise<void> => {
    if (settingsPromptShownRef.current) return;
    const now = Date.now();
    const last = await getNotifSettingsPromptAt();
    if (now - last < SETTINGS_PROMPT_COOLDOWN_MS) return;
    settingsPromptShownRef.current = true;
    await setNotifSettingsPromptAt(now);
    Alert.alert(
      'Οι ειδοποιήσεις είναι απενεργοποιημένες',
      'Για να λαμβάνετε ειδοποιήσεις όταν βγαίνει νέο άρθρο, ενεργοποιήστε τις ειδοποιήσεις της εφαρμογής από τις ρυθμίσεις.',
      [
        { text: 'Ακύρωση', style: 'cancel' },
        { text: 'Ρυθμίσεις', onPress: () => { void Linking.openSettings(); } },
      ]
    );
  };

  /**
   * Checks notification permission. Android 13+ lets us show the system dialog
   * again on later launches as long as the user has not chosen "don't ask
   * again" (`canAskAgain`); after that the only route is system settings, so
   * we show a settings prompt instead (rate-limited) and re-check on resume.
   */
  const syncNotificationAccess = async (askIfPossible: boolean): Promise<void> => {
    const state = await getNotificationPermissionState();
    if (state.granted) {
      await ensurePushRegistered(!askIfPossible);
      return;
    }
    if (!askIfPossible) return;
    if (state.canAskAgain) {
      const granted = await requestNotificationPermissions();
      if (granted) {
        await ensurePushRegistered(false);
        return;
      }
    }
    await promptEnableNotifications();
  };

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
        await syncNotificationAccess(true);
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
      if (state === 'active') {
        // The user may have just returned from system settings after enabling
        // notifications; re-check and register the push token if so.
        void syncNotificationAccess(false);
        checkAndNotify();
      }
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') checkAndNotify();
    }, CHECK_INTERVAL_MS);
    return () => {
      appStateSubscription.remove();
      clearInterval(interval);
    };
  }, []);

  // JS splash (white background + transparent seal) covers the gap while the
  // app initializes and the WebView loads its first page. Native splash is a
  // blank (transparent) logo so only this white launch screen shows, even on
  // MIUI devices that force the system splash background dark in dark mode.
  const showSplash = !initialized || !firstLoadEnded;

  // SafeAreaProvider supplies the status-bar / notch / gesture-bar insets that
  // WebViewScreen pads around, so content always renders below the status bar.
  // initialWindowMetrics makes the insets available synchronously on first paint.
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      {initialized && (
        <WebViewScreen
          notificationUrl={articleUrl}
          notifCount={notifCount.current}
          onFirstLoadEnd={() => setFirstLoadEnded(true)}
        />
      )}
      {showSplash && (
        <View style={styles.splash}>
          <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
          <Image
            source={{ uri: SPLASH_IMAGE_URI }}
            style={styles.splashLogo}
            resizeMode="contain"
          />
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Matches the native launch window drawable (200dp seal centered).
  splashLogo: {
    width: 200,
    height: 200,
  },
});
