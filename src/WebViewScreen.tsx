import React, { useRef, useState, useEffect } from 'react';
import { Text, View, StyleSheet, TouchableOpacity, ActivityIndicator, StatusBar } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';

const WEBSITE_URL = 'https://poe.org.gr';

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

interface Props {
  notificationUrl: string | null;
  notifCount: number;
}

export default function WebViewScreen({ notificationUrl, notifCount }: Props) {
  const webViewRef = useRef<WebView>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [webViewUrl, setWebViewUrl] = useState(WEBSITE_URL);
  const prevNotifCount = useRef(0);

  const handleLoadStart = () => setLoading(true);
  const handleLoadEnd = () => setLoading(false);
  const handleError = () => { setLoading(false); setError(true); };
  const handleRetry = () => { setError(false); webViewRef.current?.reload(); };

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

  if (error) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar barStyle="dark-content" backgroundColor="#fff" />
        <Text style={styles.errorTitle}>Σφάλμα Σύνδεσης</Text>
        <Text style={styles.errorText}>Ελέγξτε τη σύνδεση Internet και δοκιμάστε ξανά</Text>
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
        onLoadEnd={handleLoadEnd}
        onError={handleError}
        injectedJavaScript={VIEWPORT_CSS}
        javaScriptEnabled
        domStorageEnabled
        startInLoadingState
        allowsBackForwardNavigationGestures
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
  retryBtn: { marginTop: 20, backgroundColor: '#1a5276', paddingHorizontal: 32, paddingVertical: 12, borderRadius: 8 },
  retryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
