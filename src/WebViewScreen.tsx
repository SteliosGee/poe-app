import React, { useRef, useState, useEffect } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Network from 'expo-network';

const WEBSITE_URL = 'https://poe.org.gr';
const INTERNAL_HOST = 'poe.org.gr';

const VIEWPORT_CSS = `
(function() {
  var meta = document.querySelector('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'viewport';
    document.head.appendChild(meta);
  }
  meta.content = 'width=device-width, initial-scale=1.0, maximum-scale=3.0, user-scalable=yes';
})();
`;

// react-native-webview 13.15's pullToRefreshEnabled only has an iOS native
// implementation (Android's prop setter is a no-op). This passive touch
// listener provides the same swipe-down-at-top gesture on Android and lets the
// React side reload the existing WebView (showing the existing loader).
const ANDROID_PULL_TO_REFRESH_JS = `
(function() {
  if (window.__poePullToRefreshInstalled) return;
  window.__poePullToRefreshInstalled = true;
  var startX = 0, startY = 0, tracking = false, pulled = false;
  var THRESHOLD = 100;
  document.addEventListener('touchstart', function(e) {
    if (e.touches.length !== 1) {
      tracking = false;
      pulled = false;
      return;
    }
    var doc = document.scrollingElement || document.documentElement;
    var scrollTop = window.pageYOffset || doc.scrollTop || document.body.scrollTop || 0;
    if (scrollTop <= 0) {
      tracking = true;
      pulled = false;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    } else {
      tracking = false;
      pulled = false;
    }
  }, { passive: true });
  document.addEventListener('touchmove', function(e) {
    if (!tracking || e.touches.length !== 1) return;
    var dx = Math.abs(e.touches[0].clientX - startX);
    var dy = e.touches[0].clientY - startY;
    pulled = dy >= THRESHOLD && dy > dx * 1.5;
  }, { passive: true });
  document.addEventListener('touchend', function() {
    if (tracking && pulled && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'pull-to-refresh' }));
    }
    tracking = false;
    pulled = false;
  }, { passive: true });
  document.addEventListener('touchcancel', function() {
    tracking = false;
    pulled = false;
  }, { passive: true });
})();
`;

const INJECTED_JAVASCRIPT =
  VIEWPORT_CSS + (Platform.OS === 'android' ? `\n${ANDROID_PULL_TO_REFRESH_JS}` : '');

function openExternalUrl(url: string): void {
  try {
    void Linking.openURL(url).catch(error => {
      console.warn('Failed to open external URL:', url, error);
    });
  } catch (error) {
    console.warn('Failed to open external URL:', url, error);
  }
}

function isInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === INTERNAL_HOST || host.endsWith(`.${INTERNAL_HOST}`);
}

function shouldKeepNavigationInWebView(url: string): boolean {
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  const scheme = schemeMatch?.[1]?.toLowerCase();
  if (!scheme) return false;

  if (scheme === 'about') {
    return url.toLowerCase().startsWith('about:blank');
  }
  if (scheme === 'data' || scheme === 'blob' || scheme === 'file') {
    return true;
  }

  if (scheme === 'http' || scheme === 'https') {
    try {
      return isInternalHost(new URL(url).hostname);
    } catch {
      return false;
    }
  }

  if (scheme === 'javascript') {
    return false;
  }

  openExternalUrl(url);
  return false;
}

interface Props {
  notificationUrl: string | null;
  notifCount: number;
  onFirstLoadEnd?: () => void;
}

export default function WebViewScreen({ notificationUrl, notifCount, onFirstLoadEnd }: Props) {
  const webViewRef = useRef<WebView>(null);
  const canGoBackRef = useRef(false);
  const firstLoadEndNotified = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [webViewUrl, setWebViewUrl] = useState(() =>
    notifCount > 0 && notificationUrl ? notificationUrl : WEBSITE_URL
  );
  const prevNotifCount = useRef(notifCount);
  // Guards against an infinite retry loop when the error is not network
  // related: the immediate connectivity check runs at most once per error
  // streak. Connectivity transitions still retry via the listener, and the
  // flag resets after a successful page load or a manual retry.
  const autoRetryCheckUsedRef = useRef(false);

  const notifyFirstLoadEnd = () => {
    if (firstLoadEndNotified.current) return;
    firstLoadEndNotified.current = true;
    onFirstLoadEnd?.();
  };

  const handleLoadStart = () => setLoading(true);
  const handleLoad = () => {
    autoRetryCheckUsedRef.current = false;
  };
  const handleLoadEnd = () => {
    setLoading(false);
    notifyFirstLoadEnd();
  };
  const handleError = () => {
    setLoading(false);
    setError(true);
    canGoBackRef.current = false;
    notifyFirstLoadEnd();
  };
  const handleRetry = () => {
    autoRetryCheckUsedRef.current = false;
    setError(false);
    webViewRef.current?.reload();
  };
  const handleNavigationStateChange = (navState: WebViewNavigation) => {
    canGoBackRef.current = navState.canGoBack;
  };
  const handleShouldStartLoadWithRequest = ({ url }: { url: string }): boolean => {
    if (shouldKeepNavigationInWebView(url)) return true;
    // For http(s) URLs, shouldKeepNavigationInWebView only returns false for
    // external hosts (where it already opened the system browser) or invalid
    // URLs; non-http(s) schemes other than the allowed local ones were also
    // handed to Linking.openURL above.
    return false;
  };
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { type?: unknown };
      if (data.type === 'pull-to-refresh') {
        webViewRef.current?.reload();
      }
    } catch {
      // Ignore non-JSON messages from the page.
    }
  };

  useEffect(() => {
    if (notifCount !== prevNotifCount.current && notificationUrl) {
      prevNotifCount.current = notifCount;
      setError(false);
      if (notificationUrl === webViewUrl) {
        webViewRef.current?.reload();
      } else {
        setWebViewUrl(notificationUrl);
      }
    }
  }, [notifCount, notificationUrl]);

  useEffect(() => {
    if (!error) return;

    let cancelled = false;
    let retried = false;
    const retryIfConnected = () => {
      if (cancelled || retried) return;
      retried = true;
      setError(false);
      webViewRef.current?.reload();
    };

    const subscription = Network.addNetworkStateListener(state => {
      if (state.isConnected === true) {
        retryIfConnected();
      }
    });

    // Covers the race where connectivity returned between onError and the
    // subscription being registered.
    if (!autoRetryCheckUsedRef.current) {
      autoRetryCheckUsedRef.current = true;
      Network.getNetworkStateAsync()
        .then(state => {
          if (state.isConnected === true) {
            retryIfConnected();
          }
        })
        .catch(() => {
          // If the current state cannot be read, rely on the listener.
        });
    }

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [error]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (error) return false;
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [error]);

  if (error) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar barStyle="dark-content" backgroundColor="#fff" />
        <Text style={styles.errorTitle}>Σφάλμα Σύνδεσης</Text>
        <Text style={styles.errorText}>Ελέγξτε τη σύνδεση Internet και δοκιμάστε ξανά</Text>
        <Text style={styles.errorHint}>Η σελίδα θα φορτώσει αυτόματα μόλις επανέλθει η σύνδεση.</Text>
        <TouchableOpacity onPress={handleRetry} style={styles.retryBtn}>
          <Text style={styles.retryText}>Δοκιμή Ξανά</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    // Default edges = all four sides: content starts below every phone's
    // status bar/notch and stops above the gesture bar (edge-to-edge safe).
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      {loading && (
        <View style={styles.loader} pointerEvents="none">
          <ActivityIndicator size="small" color="#1a5276" />
        </View>
      )}
      <WebView
        ref={webViewRef}
        source={{ uri: webViewUrl }}
        style={styles.webview}
        onLoadStart={handleLoadStart}
        onLoad={handleLoad}
        onLoadEnd={handleLoadEnd}
        onError={handleError}
        onNavigationStateChange={handleNavigationStateChange}
        onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
        onMessage={handleMessage}
        injectedJavaScript={INJECTED_JAVASCRIPT}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        startInLoadingState
        allowsBackForwardNavigationGestures
        // Android WebView defaults in react-native-webview to multiple-window
        // support and creates a detached WebView for target="_blank" links,
        // which silently goes nowhere without an onOpenWindow handler. Disable
        // it so _blank links navigate in this WebView and go through
        // onShouldStartLoadWithRequest routing above.
        setSupportMultipleWindows={false}
        pullToRefreshEnabled
        // Android WebView inherits the phone's system font size by default,
        // which blows the website's text up 30-40% on devices with a large
        // font setting and makes the fixed-height hero text overlap. Pin the
        // page zoom to 100% so every phone renders the site identically.
        textZoom={100}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  loader: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1, alignItems: 'center', justifyContent: 'center' },
  webview: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff', padding: 20 },
  errorTitle: { fontSize: 20, fontWeight: 'bold', color: '#2c3e50', marginTop: 16 },
  errorText: { fontSize: 14, color: '#7f8c8d', textAlign: 'center', marginTop: 8 },
  errorHint: { fontSize: 12, color: '#95a5a6', textAlign: 'center', marginTop: 6 },
  retryBtn: { marginTop: 20, backgroundColor: '#1a5276', paddingHorizontal: 32, paddingVertical: 12, borderRadius: 8 },
  retryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
