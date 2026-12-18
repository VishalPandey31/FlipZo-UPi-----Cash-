import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewNavigation } from 'react-native-webview';
import type {
  ShouldStartLoadRequest,
  WebViewHttpErrorEvent,
} from 'react-native-webview/lib/WebViewTypes';
import { AppUpdateModal } from './src/components/AppUpdateModal';
import { ALLOWED_WEB_HOSTS, WEB_APP_URL } from './src/config/env';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const STANDALONE_BOOTSTRAP_JS = `
(function() {
  try {
    window.sessionStorage.setItem('flipzo_launched_as_app', '1');
    if (document.documentElement) {
      document.documentElement.setAttribute('data-flipzo-app', '1');
    }
  } catch (e) {}
  true;
})();
`;

function extractHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function FlipZoWebShell() {
  const webViewRef = useRef<WebView<object>>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorDetail, setErrorDetail] = useState('');
  const [loadKey, setLoadKey] = useState(0);

  const allowedHosts = useMemo(() => {
    const hosts = new Set(ALLOWED_WEB_HOSTS.map((h) => h.toLowerCase()));
    const configuredHost = extractHost(WEB_APP_URL);
    if (configuredHost) hosts.add(configuredHost);
    return hosts;
  }, []);

  // Request Android runtime permissions upfront so camera (KYC/selfie),
  // microphone (AI voice), and GPS (nearby map) work inside the WebView.
  useEffect(() => {
    const requestDevicePermissions = async () => {
      if (Platform.OS === 'android') {
        try {
          await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.CAMERA,
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
          ]);
        } catch {
          // Permissions can still be prompted when the user interacts with a feature
        }
      } else {
        try {
          await Location.requestForegroundPermissionsAsync();
        } catch {
          // Ignore if dismissed
        }
      }
    };
    void requestDevicePermissions();
  }, []);

  // Safety fallback so native splash screen never stalls on slow networks
  useEffect(() => {
    const timer = setTimeout(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
    }, 3500);
    return () => clearTimeout(timer);
  }, []);

  // Android hardware back button navigates within the website history first
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  const isInternalUrl = useCallback(
    (url: string): boolean => {
      if (!url) return true;
      const lower = url.toLowerCase();
      if (
        lower.startsWith('about:') ||
        lower.startsWith('blob:') ||
        lower.startsWith('data:')
      ) {
        return true;
      }
      if (lower.endsWith('.apk')) return false;

      const host = extractHost(url);
      if (!host) return false;
      if (allowedHosts.has(host)) return true;
      if (host.endsWith('--flipzo.surge.sh')) return true;
      return false;
    },
    [allowedHosts]
  );

  const handleShouldStartLoad = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      const { url, isTopFrame } = request;
      if (!url) return true;

      // Keep embedded subframes (e.g. map/font/verification widgets) inside WebView
      if (isTopFrame === false && (url.startsWith('http://') || url.startsWith('https://'))) {
        return true;
      }

      if (isInternalUrl(url)) {
        return true;
      }

      // Open tel:, mailto:, upi:, intent:, Google Maps, APK downloads, and external links outside
      void Linking.openURL(url).catch(() => undefined);
      return false;
    },
    [isInternalUrl]
  );

  const handleNavStateChange = useCallback((navState: WebViewNavigation) => {
    setCanGoBack(Boolean(navState.canGoBack));
  }, []);

  const handleLoadEnd = useCallback(() => {
    setInitialLoading(false);
    void SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  const handleError = useCallback((syntheticEvent: { nativeEvent: { description?: string } }) => {
    setHasError(true);
    setInitialLoading(false);
    setErrorDetail(
      syntheticEvent.nativeEvent?.description ||
        'Please check your internet connection and try again.'
    );
    void SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  const handleRetry = useCallback(() => {
    setHasError(false);
    setErrorDetail('');
    setInitialLoading(true);
    setLoadKey((k) => k + 1);
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar style="dark" />

      {hasError ? (
        <View style={styles.errorWrap}>
          <View style={styles.errorCard}>
            <View style={styles.logoBox}>
              <Ionicons name="flash" size={30} color="#FFFFFF" />
            </View>
            <Text style={styles.errorTitle}>Unable to Load FlipZo</Text>
            <Text style={styles.errorDesc}>{errorDetail}</Text>
            <Text style={styles.errorUrl} numberOfLines={1}>
              {WEB_APP_URL}
            </Text>
            <Pressable onPress={handleRetry} style={styles.retryBtn}>
              <Ionicons name="refresh" size={17} color="#FFFFFF" />
              <Text style={styles.retryText}>Try Again</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.webWrap}>
          <WebView<object>
            key={loadKey}
            ref={webViewRef}
            source={{ uri: WEB_APP_URL }}
            style={styles.webView}
            injectedJavaScriptBeforeContentLoaded={STANDALONE_BOOTSTRAP_JS}
            injectedJavaScript={STANDALONE_BOOTSTRAP_JS}
            javaScriptEnabled
            domStorageEnabled
            cacheEnabled
            geolocationEnabled
            thirdPartyCookiesEnabled
            sharedCookiesEnabled
            allowFileAccess
            allowsInlineMediaPlayback
            allowsBackForwardNavigationGestures
            mediaPlaybackRequiresUserAction={false}
            mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
            mixedContentMode="compatibility"
            overScrollMode="never"
            bounces={false}
            pullToRefreshEnabled={false}
            setSupportMultipleWindows={false}
            originWhitelist={['https://*', 'http://*', 'about:*', 'data:*', 'blob:*']}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onNavigationStateChange={handleNavStateChange}
            onLoadEnd={handleLoadEnd}
            onError={handleError}
            onHttpError={(ev: WebViewHttpErrorEvent) => {
              const failedUrl = ev.nativeEvent.url || '';
              if (
                ev.nativeEvent.statusCode >= 500 &&
                isInternalUrl(failedUrl) &&
                !failedUrl.includes('/api/')
              ) {
                setHasError(true);
                setInitialLoading(false);
                setErrorDetail(
                  `Server returned error (${ev.nativeEvent.statusCode}). Please try again shortly.`
                );
              }
            }}
            onRenderProcessGone={handleRetry}
            onContentProcessDidTerminate={handleRetry}
            onMessage={() => undefined}
          />

          {initialLoading ? (
            <View style={styles.splashOverlay}>
              <View style={styles.logoBoxLarge}>
                <Ionicons name="flash" size={38} color="#FFFFFF" />
              </View>
              <Text style={styles.brandWordmark}>
                Flip<Text style={styles.brandZo}>Zo</Text>
              </Text>
              <Text style={styles.brandTagline}>Cash ↔ UPI. Nearby. Instantly.</Text>
              <ActivityIndicator
                size="small"
                color="#DDD6FE"
                style={styles.spinner}
              />
            </View>
          ) : null}
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <FlipZoWebShell />
      <AppUpdateModal />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  webWrap: {
    flex: 1,
    backgroundColor: '#F8F7FC',
  },
  webView: {
    flex: 1,
    backgroundColor: '#F8F7FC',
  },
  splashOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#6D28D9',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  logoBoxLarge: {
    width: 78,
    height: 78,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandWordmark: {
    fontSize: 34,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -0.6,
  },
  brandZo: {
    color: '#DDD6FE',
  },
  brandTagline: {
    fontSize: 13,
    fontWeight: '600',
    color: '#EDE9FE',
  },
  spinner: {
    marginTop: 18,
  },
  errorWrap: {
    flex: 1,
    backgroundColor: '#F8F7FC',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFFFFF',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    padding: 24,
    alignItems: 'center',
    gap: 10,
    elevation: 3,
  },
  logoBox: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: '#6D28D9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  errorTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: '#1E1B4B',
    textAlign: 'center',
  },
  errorDesc: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 19,
  },
  errorUrl: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
    maxWidth: '100%',
  },
  retryBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#6D28D9',
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 13,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
