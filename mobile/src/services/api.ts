import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as Device from 'expo-device';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../config/env';

import { OwnUser } from '../types';

const ACCESS_TOKEN_KEY = 'flipzo_access_token';
const REFRESH_TOKEN_KEY = 'flipzo_refresh_token';
const DEVICE_FP_KEY = 'flipzo_device_fingerprint';
const USER_CACHE_KEY = 'flipzo_cached_user';
const ONBOARDED_KEY = 'flipzo_native_onboarded_v1';

interface AuthDiskVault {
  accessToken?: string | null;
  refreshToken?: string | null;
  user?: OwnUser | null;
  deviceFingerprint?: string | null;
  onboarded?: boolean;
}

function getAuthVaultPaths(): string[] {
  const paths: string[] = [];
  if (LegacyFileSystem.documentDirectory) {
    paths.push(`${LegacyFileSystem.documentDirectory}flipzo_auth_vault.json`);
    paths.push(`${LegacyFileSystem.documentDirectory}flipzo_session_backup.json`);
  }
  return paths;
}

let vaultWriteQueue: Promise<void> = Promise.resolve();

async function readAuthDiskVault(): Promise<AuthDiskVault> {
  for (const filePath of getAuthVaultPaths()) {
    try {
      const raw = await LegacyFileSystem.readAsStringAsync(filePath);
      const parsed = JSON.parse(raw) as AuthDiskVault;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Try secondary mirror path
    }
  }
  return {};
}

function writeAuthDiskVault(patch: AuthDiskVault): Promise<void> {
  const run = async () => {
    const paths = getAuthVaultPaths();
    if (paths.length === 0) return;
    try {
      const prev = await readAuthDiskVault();
      const next: AuthDiskVault = { ...prev, ...patch };
      const serialized = JSON.stringify(next);
      await Promise.all(
        paths.map((p) => LegacyFileSystem.writeAsStringAsync(p, serialized).catch(() => undefined))
      );
    } catch {
      // Best-effort persistent disk mirror
    }
  };
  vaultWriteQueue = vaultWriteQueue.then(run, run);
  return vaultWriteQueue;
}

export async function getHasOnboarded(): Promise<boolean> {
  const vault = await readAuthDiskVault();
  if (vault.onboarded || vault.accessToken || vault.refreshToken || vault.user?.id) {
    return true;
  }
  const stored = await SecureStore.getItemAsync(ONBOARDED_KEY).catch(() => null);
  if (stored === '1') {
    void writeAuthDiskVault({ onboarded: true });
    return true;
  }
  return false;
}

export async function markHasOnboarded(): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ONBOARDED_KEY, '1').catch(() => undefined),
    writeAuthDiskVault({ onboarded: true }),
  ]);
}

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
  const [stored, vault] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY).catch(() => null),
    readAuthDiskVault(),
  ]);
  if (stored) {
    memoryAccessToken = stored;
    if (vault.accessToken !== stored) {
      void writeAuthDiskVault({ accessToken: stored, onboarded: true });
    }
    return stored;
  }
  if (vault.accessToken) {
    memoryAccessToken = vault.accessToken;
    void SecureStore.setItemAsync(ACCESS_TOKEN_KEY, vault.accessToken).catch(() => undefined);
    return vault.accessToken;
  }
  return null;
}

export async function getRefreshToken(): Promise<string | null> {
  if (memoryRefreshToken) return memoryRefreshToken;
  const [stored, vault] = await Promise.all([
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY).catch(() => null),
    readAuthDiskVault(),
  ]);
  if (stored) {
    memoryRefreshToken = stored;
    if (vault.refreshToken !== stored) {
      void writeAuthDiskVault({ refreshToken: stored, onboarded: true });
    }
    return stored;
  }
  if (vault.refreshToken) {
    memoryRefreshToken = vault.refreshToken;
    void SecureStore.setItemAsync(REFRESH_TOKEN_KEY, vault.refreshToken).catch(() => undefined);
    return vault.refreshToken;
  }
  return null;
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
  await writeAuthDiskVault({
    accessToken,
    ...(refreshToken !== undefined ? { refreshToken } : {}),
  });
}

export async function saveCachedUser(user: OwnUser | null) {
  if (!user) {
    await SecureStore.deleteItemAsync(USER_CACHE_KEY).catch(() => undefined);
    await writeAuthDiskVault({ user: null });
    return;
  }
  const slimUser: OwnUser = {
    ...user,
    profileImage:
      user.profileImage && user.profileImage.length < 300 ? user.profileImage : undefined,
  };
  await writeAuthDiskVault({ user: slimUser });
  await SecureStore.setItemAsync(USER_CACHE_KEY, JSON.stringify(slimUser)).catch(() => undefined);
}

export async function getCachedUser(): Promise<OwnUser | null> {
  const vault = await readAuthDiskVault();
  if (vault.user?.id) return vault.user;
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
  const [cached, vault] = await Promise.all([
    SecureStore.getItemAsync(DEVICE_FP_KEY).catch(() => null),
    readAuthDiskVault(),
  ]);
  const existing = cached || vault.deviceFingerprint || null;
  if (existing) {
    memoryDeviceFingerprint = existing;
    if (vault.deviceFingerprint !== existing) void writeAuthDiskVault({ deviceFingerprint: existing });
    if (!cached) void SecureStore.setItemAsync(DEVICE_FP_KEY, existing).catch(() => undefined);
    return existing;
  }
  const raw = [
    Platform.OS,
    Device.brand || 'brand',
    Device.modelName || 'model',
    Device.osBuildId || 'build',
    Math.random().toString(36).slice(2, 10),
  ].join(':');
  memoryDeviceFingerprint = raw;
  await Promise.all([
    SecureStore.setItemAsync(DEVICE_FP_KEY, raw).catch(() => undefined),
    writeAuthDiskVault({ deviceFingerprint: raw }),
  ]);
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
  config.headers.Accept = 'application/json';
  config.headers['x-client-platform'] = 'mobile';
  config.headers['x-device-fingerprint'] = fp;
  return config;
});

export async function refreshMobileAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const retryDelaysMs = [1500, 3500, 6000];
    try {
      const refreshToken = await getRefreshToken();
      if (!refreshToken) return null;
      const fp = await getDeviceFingerprint();

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        try {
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
          const axiosErr = err as AxiosError<{ error?: { code?: string } }>;
          const status = axiosErr?.response?.status;
          const errCode = axiosErr?.response?.data?.error?.code;
          const explicitRevoke =
            (status === 403 && errCode === 'ACCOUNT_RESTRICTED') ||
            (status === 401 &&
              ['SESSION_REVOKED', 'INVALID_REFRESH_TOKEN', 'NO_REFRESH_TOKEN'].includes(
                errCode || ''
              ));
          // Only log out when server explicitly invalidates/revokes the refresh session
          if (explicitRevoke) {
            await saveAuthTokens(null, null);
            await saveCachedUser(null);
            onUnauthorizedCallback?.();
            return null;
          }
          const isTransient = !axiosErr?.response || status === 502 || status === 503 || status === 504 || status === 429;
          if (isTransient && attempt < retryDelaysMs.length && !isRenderSuspendedResponse(axiosErr)) {
            await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
            continue;
          }
          return null;
        }
      }
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

function isRenderSuspendedResponse(error: AxiosError): boolean {
  const headers = (error.response?.headers || {}) as Record<string, string | undefined>;
  if (headers['x-render-routing'] === 'suspend') return true;
  const data = error.response?.data;
  return typeof data === 'string' && data.toLowerCase().includes('service has been suspended');
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { message?: string; code?: string } }>) => {
    const original = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean; _netRetryCount?: number })
      | undefined;
    if (error.response?.status === 403 && error.response.data?.error?.code === 'KYC_GATE_INCOMPLETE') {
      onKycRequiredCallback?.();
    }
    const status = error.response?.status;
    const errorCode = error.response?.data?.error?.code;
    const isTransientWakeup = !error.response || status === 502 || status === 503 || status === 504;
    const isRetryableRateLimit =
      status === 429 &&
      errorCode !== 'OTP_RATE_LIMITED' &&
      errorCode !== 'TOO_MANY_OTP_ATTEMPTS' &&
      errorCode !== 'AUTH_RATE_LIMITED';

    if (original && (isTransientWakeup || isRetryableRateLimit) && !isRenderSuspendedResponse(error)) {
      const attempt = original._netRetryCount ?? 0;
      const retryDelaysMs = isRetryableRateLimit ? [2200] : [1500, 3500, 6000];
      if (attempt < retryDelaysMs.length) {
        original._netRetryCount = attempt + 1;
        const retryAfterHdr = Number(
          (error.response?.headers as Record<string, string | undefined> | undefined)?.['retry-after']
        );
        const waitMs =
          Number.isFinite(retryAfterHdr) && retryAfterHdr > 0 && retryAfterHdr <= 5
            ? retryAfterHdr * 1000
            : retryDelaysMs[attempt];
        await new Promise((r) => setTimeout(r, waitMs));
        return api(original);
      }
    }
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes('/auth/login') &&
      !original.url?.includes('/auth/refresh') &&
      !original.url?.includes('/auth/otp') &&
      !original.url?.includes('/auth/email-otp')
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
  const status = axiosErr.response?.status;
  if (isRenderSuspendedResponse(axiosErr)) {
    return 'FlipZo backend server on Render is paused/suspended (503). Ask Admin to un-suspend it on Render Dashboard.';
  }
  const dataObj =
    axiosErr.response?.data && typeof axiosErr.response.data === 'object'
      ? axiosErr.response.data
      : undefined;
  const serverMsg = dataObj?.error?.message || dataObj?.message;
  if (serverMsg) {
    return serverMsg;
  }
  if (status === 429) {
    return 'Too many quick requests (429). Please wait 15 seconds and tap again.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'Server is waking up right now (503). Please wait 5 seconds and tap again.';
  }
  const raw = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
  if (raw === 'Network Error' || raw.includes('timeout')) {
    return 'Server is waking up or connection is slow — tap again in a few seconds.';
  }
  return raw;
}
