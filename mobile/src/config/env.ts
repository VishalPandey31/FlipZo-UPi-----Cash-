import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Resolves FlipZo Backend Base URL automatically:
 * 1. EXPO_PUBLIC_API_URL when deployed to HTTPS production
 * 2. Local LAN host IP detected by Expo Go / Metro during dev
 * 3. Android Emulator loopback fallback (10.0.2.2) or localhost
 */
export function resolveServerOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/api\/?$/, '').replace(/\/$/, '');
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as unknown as { manifest2?: { extra?: { expoClient?: { hostUri?: string } } } })
      .manifest2?.extra?.expoClient?.hostUri;

  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:5000`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:5000';
  }
  return 'http://localhost:5000';
}

export const SERVER_ORIGIN = resolveServerOrigin();
export const API_BASE_URL = `${SERVER_ORIGIN}/api`;

/**
 * Live website URL rendered inside the native WebView shell so the downloaded
 * Android APK displays the exact same UI as the FlipZo website.
 * Trailing `?app=1` activates standalone app mode (hides "Install App" button,
 * persists login session, and disables browser overscroll/selection).
 */
export const WEB_APP_URL =
  process.env.EXPO_PUBLIC_WEB_APP_URL?.trim() || 'https://flipzo.surge.sh/?app=1';

export const ALLOWED_WEB_HOSTS = [
  'flipzo.surge.sh',
  'flipzo-upicash.surge.sh',
];

export const MAPBOX_PUBLIC_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN?.trim() || '';
export const CURRENT_APP_VERSION = Constants.expoConfig?.version || '1.4.0';
export const CURRENT_BUILD_CODE = Constants.expoConfig?.android?.versionCode ?? 5;
