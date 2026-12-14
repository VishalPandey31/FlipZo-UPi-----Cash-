import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const API_URL = import.meta.env.VITE_API_URL || '/api';

let accessToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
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
    if (accessToken) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    config.headers['x-device-fingerprint'] = getDeviceFingerprint();
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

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
      !originalRequest.url?.includes('/auth/refresh')
    ) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = api
            .post('/auth/refresh')
            .then((res) => {
              const newToken = res.data?.data?.accessToken as string | undefined;
              setAccessToken(newToken || null);
              return newToken || null;
            })
            .catch(() => {
              setAccessToken(null);
              onUnauthorizedCallback?.();
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }
        const newToken = await refreshPromise;
        if (newToken && originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return api(originalRequest);
        }
      } catch {
        // Fall through to error rejection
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
