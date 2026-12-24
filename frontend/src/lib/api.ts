import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { isStandaloneAppMode } from '../hooks/usePwaInstall';
import { OwnUser } from '../types';

const PROD_API_FALLBACK = 'https://flipzo-api.onrender.com/api';

function resolveFrontendApiUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (configured && configured !== '/api') {
    return configured;
  }
  if (typeof window !== 'undefined' && /surge\.sh$/i.test(window.location.hostname)) {
    return PROD_API_FALLBACK;
  }
  return configured || '/api';
}

const API_URL = resolveFrontendApiUrl();

const PWA_ACCESS_KEY = 'flipzo_app_access_token';
const PWA_REFRESH_KEY = 'flipzo_app_refresh_token';
const PWA_USER_KEY = 'flipzo_app_user';

export interface RefreshedSessionPayload {
  accessToken: string;
  refreshToken?: string;
  user: OwnUser;
}

export interface RefreshSessionResult {
  ok: boolean;
  payload: RefreshedSessionPayload | null;
  authRejected: boolean;
}

let accessToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function canPersistAppSession(): boolean {
  if (typeof window === 'undefined') return false;
  if (isStandaloneAppMode()) return true;
  try {
    return Boolean(
      localStorage.getItem(PWA_ACCESS_KEY) || localStorage.getItem(PWA_REFRESH_KEY)
    );
  } catch {
    return false;
  }
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (!canPersistAppSession()) return;
  try {
    if (token) {
      localStorage.setItem(PWA_ACCESS_KEY, token);
    } else {
      localStorage.removeItem(PWA_ACCESS_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

export function getAccessToken(): string | null {
  if (accessToken) return accessToken;
  if (!canPersistAppSession()) return null;
  try {
    const stored = localStorage.getItem(PWA_ACCESS_KEY);
    if (stored) {
      accessToken = stored;
      return stored;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function setRefreshToken(token: string | null): void {
  if (!canPersistAppSession()) return;
  try {
    if (token) {
      localStorage.setItem(PWA_REFRESH_KEY, token);
    } else {
      localStorage.removeItem(PWA_REFRESH_KEY);
    }
  } catch {
    // Ignore
  }
}

export function getRefreshToken(): string | null {
  if (!canPersistAppSession()) return null;
  try {
    return localStorage.getItem(PWA_REFRESH_KEY);
  } catch {
    return null;
  }
}

export function setStoredAppUser(user: OwnUser | null): void {
  if (!canPersistAppSession()) return;
  try {
    if (user) {
      localStorage.setItem(PWA_USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(PWA_USER_KEY);
    }
  } catch {
    // Ignore
  }
}

export function getStoredAppUser(): OwnUser | null {
  if (!canPersistAppSession()) return null;
  try {
    const raw = localStorage.getItem(PWA_USER_KEY);
    return raw ? (JSON.parse(raw) as OwnUser) : null;
  } catch {
    return null;
  }
}

export function clearPersistentAppSession(): void {
  accessToken = null;
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PWA_ACCESS_KEY);
    localStorage.removeItem(PWA_REFRESH_KEY);
    localStorage.removeItem(PWA_USER_KEY);
  } catch {
    // Ignore
  }
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

function getDeviceFingerprint(): string {
  const storageKey = 'flipzo_device_fp';
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing && existing.length >= 12) return existing;
    const rawSeed = [
      navigator.userAgent || 'ua',
      navigator.platform || 'plat',
      `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'tz',
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    ].join('|');
    const encoded = btoa(unescape(encodeURIComponent(rawSeed))).slice(0, 64);
    localStorage.setItem(storageKey, encoded);
    return encoded;
  } catch {
    return 'flipzo-web-client';
  }
}

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (config.headers) {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (canPersistAppSession()) {
      config.headers['x-client-platform'] = 'pwa-standalone';
    }
    config.headers['x-device-fingerprint'] = getDeviceFingerprint();
  }
  return config;
});

let inFlightRefreshPromise: Promise<RefreshSessionResult> | null = null;

export function refreshSessionSingleFlight(): Promise<RefreshSessionResult> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  const storedRefresh = getRefreshToken();
  inFlightRefreshPromise = api
    .post(
      '/auth/refresh',
      storedRefresh ? { refreshToken: storedRefresh } : undefined,
      storedRefresh ? { headers: { 'x-refresh-token': storedRefresh } } : undefined
    )
    .then((res) => {
      const data = res.data?.data as RefreshedSessionPayload | undefined;
      if (data?.accessToken && data?.user) {
        setAccessToken(data.accessToken);
        if (data.refreshToken) setRefreshToken(data.refreshToken);
        setStoredAppUser(data.user);
        return { ok: true, payload: data, authRejected: false };
      }
      return { ok: false, payload: null, authRejected: false };
    })
    .catch((refreshErr: AxiosError) => {
      const status = refreshErr?.response?.status;
      return {
        ok: false,
        payload: null,
        authRejected: status === 401 || status === 403,
      };
    })
    .finally(() => {
      inFlightRefreshPromise = null;
    });

  return inFlightRefreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { message?: string; code?: string } }>) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/signup') &&
      !originalRequest.url?.includes('/auth/refresh') &&
      !originalRequest.url?.includes('/auth/otp')
    ) {
      originalRequest._retry = true;
      try {
        const result = await refreshSessionSingleFlight();
        if (result.ok && result.payload?.accessToken && originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${result.payload.accessToken}`;
          return api(originalRequest);
        }
        if (result.authRejected) {
          clearPersistentAppSession();
          onUnauthorizedCallback?.();
        }
      } catch {
        // Fall through
      }
    }

    if (
      error.response?.status === 403 &&
      error.response?.data?.error?.code === 'KYC_GATE_INCOMPLETE' &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(
        new CustomEvent('flipzo:kyc-required', {
          detail: error.response.data.error,
        })
      );
    }

    return Promise.reject(error);
  }
);

export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as {
      error?: { message?: string; details?: Array<{ path?: string; message?: string }> };
    };
    if (data?.error?.details?.length) {
      return data.error.details.map((d) => d.message).filter(Boolean).join('. ');
    }
    if (data?.error?.message) return data.error.message;
    if (err.code === 'ERR_NETWORK') {
      return 'Unable to reach FlipZo server. Check your internet connection and try again.';
    }
  }
  if (err instanceof Error) return err.message;
  return fallback;
}
