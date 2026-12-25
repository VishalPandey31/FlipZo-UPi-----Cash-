import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Resolves FlipZo Backend Base URL automatically:
 * 1. EXPO_PUBLIC_API_URL when deployed to HTTPS production
 * 2. Local LAN host IP detected by Expo Go / Metro during dev
 * 3. Android Emulator loopback fallback (10.0.2.2) or localhost
 */
export const DEFAULT_PROD_SERVER_ORIGIN = 'https://flipzo-api.onrender.com';

export function resolveServerOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/api\/?$/, '').replace(/\/$/, '');
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as unknown as { manifest2?: { extra?: { expoClient?: { hostUri?: string } } } })
      .manifest2?.extra?.expoClient?.hostUri;

  if (typeof __DEV__ !== 'undefined' && __DEV__ && hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:5000`;
    }
  }

  // Standalone / preview APK + OTA updates always connect to live Render backend if env wasn't bundled
  if (typeof __DEV__ === 'undefined' || !__DEV__) {
    return DEFAULT_PROD_SERVER_ORIGIN;
  }

  if (Platform.OS === 'android') {
    return DEFAULT_PROD_SERVER_ORIGIN;
  }
  return DEFAULT_PROD_SERVER_ORIGIN;
}

export const SERVER_ORIGIN = resolveServerOrigin();
export const API_BASE_URL = `${SERVER_ORIGIN}/api`;
export const MAPBOX_PUBLIC_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN?.trim() || '';
export const CURRENT_APP_VERSION = Constants.expoConfig?.version || '1.6.0';
export const CURRENT_BUILD_CODE = Constants.expoConfig?.android?.versionCode ?? 11;

export function resolveMediaUrl(uri?: string | null): string | undefined {
  if (!uri) return undefined;
  const trimmed = uri.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, SERVER_ORIGIN);
  }
  if (/^(https?:|data:|file:|content:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${SERVER_ORIGIN}${trimmed}`;
  return `${SERVER_ORIGIN}/${trimmed}`;
}
