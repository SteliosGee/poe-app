import React, { useEffect, useState, useRef } from 'react';
import {
  Alert,
  AppState,
  Image,
  Linking,
  StatusBar,
  StyleSheet,
  View,
  useColorScheme,
} from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import WebViewScreen from './src/WebViewScreen';
import { requestNotificationPermissions } from './src/notify';
import { registerBackgroundTask } from './src/backgroundTask';
import { checkAndNotify } from './src/checkArticles';
import { registerForPushAsync } from './src/push';
import { addNotifiedGuids } from './src/storage';
import { SPLASH_IMAGE_URI } from './src/splashData';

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
  const [firstLoadEnded, setFirstLoadEnded] = useState(false);
  const notifCount = useRef(0);
  const lastResponse = Notifications.useLastNotificationResponse();
  const isDark = useColorScheme() === 'dark';

  // Hide the native splash as soon as the JS launch overlay (identical look:
  // same background color + same centered seal at the same size) has painted.
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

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
          // Registers the push token: stored locally and published to
          // Firestore so the server-side cron finds this device automatically.
          // Fully automatic - no token copying or secrets setup by the user.
          const { token, error } = await registerForPushAsync();
          if (!mounted) return;
          if (!token) {
            // Never fail silently - the user needs to know registration broke.
            Alert.alert('Σφάλμα εγγραφής push', error ?? 'Άγνωστο σφάλμα.');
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
        <View
          style={[
            styles.splash,
            { backgroundColor: isDark ? '#1b1b1b' : '#ffffff' },
          ]}
        >
          <StatusBar
            barStyle={isDark ? 'light-content' : 'dark-content'}
            backgroundColor={isDark ? '#1b1b1b' : '#ffffff'}
          />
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Matches the native splash icon size (expo-splash-screen imageWidth: 200).
  splashLogo: {
    width: 200,
    height: 200,
  },
});
