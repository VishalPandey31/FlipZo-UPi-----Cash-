import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../config/env';

import { OwnUser } from '../types';

const ACCESS_TOKEN_KEY = 'flipzo_access_token';
const REFRESH_TOKEN_KEY = 'flipzo_refresh_token';
const DEVICE_FP_KEY = 'flipzo_device_fingerprint';
const USER_CACHE_KEY = 'flipzo_cached_user';

let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;
let memoryDeviceFingerprint: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let onKycRequiredCallback: (() => void) | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setOnKycRequired(cb: (() => void) | null) {
  onKycRequiredCallback = cb;
}

export function setOnUnauthorized(cb: (() => void) | null) {
  onUnauthorizedCallback = cb;
}

export async function getAccessToken(): Promise<string | null> {
  if (memoryAccessToken) return memoryAccessToken;
  const stored = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY).catch(() => null);
  memoryAccessToken = stored;
  return stored;
}

export async function getRefreshToken(): Promise<string | null> {
  if (memoryRefreshToken) return memoryRefreshToken;
  const stored = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null);
  memoryRefreshToken = stored;
  return stored;
}

export async function saveAuthTokens(accessToken: string | null, refreshToken?: string | null) {
  memoryAccessToken = accessToken;
  if (accessToken) {
    await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken).catch(() => undefined);
  } else {
    await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY).catch(() => undefined);
  }
  if (refreshToken !== undefined) {
    memoryRefreshToken = refreshToken;
    if (refreshToken) {
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken).catch(() => undefined);
    } else {
      await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined);
    }
  }
}

export async function saveCachedUser(user: OwnUser | null) {
  if (!user) {
    await SecureStore.deleteItemAsync(USER_CACHE_KEY).catch(() => undefined);
    return;
  }
  const slimUser: OwnUser = {
    ...user,
    profileImage:
      user.profileImage && user.profileImage.length < 300 ? user.profileImage : undefined,
  };
  await SecureStore.setItemAsync(USER_CACHE_KEY, JSON.stringify(slimUser)).catch(() => undefined);
}

export async function getCachedUser(): Promise<OwnUser | null> {
  const raw = await SecureStore.getItemAsync(USER_CACHE_KEY).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as OwnUser;
  } catch {
    return null;
  }
}

export async function getDeviceFingerprint(): Promise<string> {
  if (memoryDeviceFingerprint) return memoryDeviceFingerprint;
  const cached = await SecureStore.getItemAsync(DEVICE_FP_KEY).catch(() => null);
  if (cached) {
    memoryDeviceFingerprint = cached;
    return cached;
  }
  const raw = [
    Platform.OS,
    Device.brand || 'brand',
    Device.modelName || 'model',
    Device.osBuildId || 'build',
    Math.random().toString(36).slice(2, 10),
  ].join(':');
  memoryDeviceFingerprint = raw;
  await SecureStore.setItemAsync(DEVICE_FP_KEY, raw).catch(() => undefined);
  return raw;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
});

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const [token, fp] = await Promise.all([getAccessToken(), getDeviceFingerprint()]);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config.headers['x-client-platform'] = 'mobile';
  config.headers['x-device-fingerprint'] = fp;
  return config;
});

export async function refreshMobileAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const refreshToken = await getRefreshToken();
      if (!refreshToken) return null;
      const fp = await getDeviceFingerprint();
      const res = await axios.post(
        `${API_BASE_URL}/auth/refresh`,
        { refreshToken },
        {
          headers: {
            'x-client-platform': 'mobile',
            'x-device-fingerprint': fp,
            'x-refresh-token': refreshToken,
          },
          timeout: 45000,
        }
      );
      const nextAccess = res.data?.data?.accessToken as string | undefined;
      const nextRefresh = res.data?.data?.refreshToken as string | undefined;
      const nextUser = res.data?.data?.user as OwnUser | undefined;
      if (!nextAccess) return null;
      await saveAuthTokens(nextAccess, nextRefresh || refreshToken);
      if (nextUser) {
        await saveCachedUser(nextUser);
      }
      return nextAccess;
    } catch (err) {
      const status = (err as AxiosError)?.response?.status;
      if (status === 401 || status === 403) {
        await saveAuthTokens(null, null);
        await saveCachedUser(null);
        onUnauthorizedCallback?.();
      }
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { message?: string; code?: string } }>) => {
    const original = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean; _netRetry?: boolean })
      | undefined;
    if (error.response?.status === 403 && error.response.data?.error?.code === 'KYC_GATE_INCOMPLETE') {
      onKycRequiredCallback?.();
    }
    if (
      original &&
      !original._netRetry &&
      (!error.response || error.response.status === 502 || error.response.status === 503 || error.response.status === 504)
    ) {
      original._netRetry = true;
      await new Promise((r) => setTimeout(r, 1800));
      return api(original);
    }
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes('/auth/login') &&
      !original.url?.includes('/auth/refresh') &&
      !original.url?.includes('/auth/otp')
    ) {
      original._retry = true;
      const refreshed = await refreshMobileAccessToken();
      if (refreshed) {
        original.headers.Authorization = `Bearer ${refreshed}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  }
);

export function getApiErrorMessage(err: unknown): string {
  const axiosErr = err as AxiosError<{ error?: { message?: string }; message?: string }>;
  const raw =
    axiosErr.response?.data?.error?.message ||
    axiosErr.response?.data?.message ||
    (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
  if (raw === 'Network Error' || raw.includes('timeout')) {
    return 'Server is waking up or connection is slow — tap again in 2 seconds.';
  }
  return raw;
}
