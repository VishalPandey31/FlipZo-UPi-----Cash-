import axios from 'axios';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import {
  api,
  getAccessToken,
  getCachedUser,
  getRefreshToken,
  refreshMobileAccessToken,
  saveAuthTokens,
  saveCachedUser,
  setOnKycRequired,
  setOnUnauthorized,
} from '../services/api';
import { OwnUser } from '../types';

interface AuthContextValue {
  user: OwnUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  strictKycGate: boolean;
  isKycComplete: boolean;
  kycPromptVisible: boolean;
  openKycPrompt: () => void;
  closeKycPrompt: () => void;
  sendPhoneOtp: (
    phone: string,
    email?: string,
    deliverBothToEmail?: boolean
  ) => Promise<{
    isNewUser: boolean;
    message: string;
    deliveredViaGmail?: boolean;
    requiresGmailOtp?: boolean;
    email?: string;
    devOtp?: string;
    devEmailOtp?: string;
  }>;
  verifyPhoneOtpLogin: (payload: {
    phone: string;
    otp: string;
    email?: string;
    emailOtp?: string;
    name?: string;
  }) => Promise<OwnUser>;
  sendEmailOtp: (email: string) => Promise<{ isNewUser: boolean; message: string; devOtp?: string }>;
  verifyEmailOtpLogin: (payload: {
    email: string;
    otp: string;
    name?: string;
    phone?: string;
  }) => Promise<OwnUser>;
  loginWithPassword: (identifier: string, password: string) => Promise<OwnUser>;
  signupWithPassword: (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<OwnUser>;
  refreshUser: () => Promise<OwnUser | null>;
  patchUserLocally: (patch: Partial<OwnUser>) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<OwnUser | null>(null);
  const [strictKycGate, setStrictKycGate] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [kycPromptVisible, setKycPromptVisible] = useState(false);

  useEffect(() => {
    setOnKycRequired(() => setKycPromptVisible(true));
    setOnUnauthorized(() => setUser(null));
    return () => {
      setOnKycRequired(null);
      setOnUnauthorized(null);
    };
  }, []);

  const fetchIntegrations = useCallback(async () => {
    try {
      const res = await api.get('/auth/integrations');
      setStrictKycGate(Boolean(res.data?.data?.integrations?.strictKycGate ?? true));
    } catch {
      // Keep default strict gate if offline during bootstrap
    }
  }, []);

  const refreshUser = useCallback(async (): Promise<OwnUser | null> => {
    try {
      const res = await api.get('/profile');
      const nextUser = res.data?.data?.user as OwnUser;
      await saveCachedUser(nextUser);
      setUser(nextUser);
      return nextUser;
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const code = (err.response?.data as { error?: { code?: string } } | undefined)?.error?.code;
        // Never wipe persisted session on transient 401 if refresh token is still intact;
        // refreshMobileAccessToken() already clears tokens if the refresh session itself was revoked.
        if (status === 403 && code === 'ACCOUNT_RESTRICTED') {
          await saveAuthTokens(null, null);
          await saveCachedUser(null);
          setUser(null);
        }
        // Never wipe persisted session on 401 here: the Axios response interceptor
        // calls refreshMobileAccessToken(), which ONLY logs out if the server explicitly
        // responds SESSION_REVOKED / INVALID_REFRESH_TOKEN / ACCOUNT_RESTRICTED.
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [cachedUser, existingAccess, existingRefresh] = await Promise.all([
          getCachedUser(),
          getAccessToken(),
          getRefreshToken(),
        ]);

        // Mirror any legacy SecureStore tokens immediately into redundant disk vault
        if (existingAccess || existingRefresh) {
          void saveAuthTokens(existingAccess, existingRefresh);
        }
        if (cachedUser) {
          void saveCachedUser(cachedUser);
        }

        // Hydrate persisted user instantly on launch so restarts never flash/drop to OTP login
        if (cachedUser && (existingAccess || existingRefresh) && active) {
          setUser(cachedUser);
          setIsLoading(false);
        } else if ((existingAccess || existingRefresh) && active) {
          // Emergency fallback if OS Keystore missed cache while tokens exist on device
          try {
            const rawJwt = existingAccess || existingRefresh || '';
            const payloadB64 = rawJwt.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
            if (payloadB64 && typeof globalThis.atob === 'function') {
              const decoded = JSON.parse(globalThis.atob(payloadB64)) as {
                sub?: string;
                role?: 'USER' | 'ADMIN' | 'SUPPORT';
              };
              if (decoded.sub) {
                setUser({
                  id: decoded.sub,
                  name: 'FlipZo User',
                  phone: '',
                  role: decoded.role || 'USER',
                  accountStatus: 'ACTIVE',
                  isAvailable: true,
                  preferredMeetupArea: '',
                  verificationStatus: {
                    emailVerified: true,
                    phoneVerified: true,
                    identityVerified: false,
                    level: 'BASIC',
                  },
                  reputation: {
                    score: 0,
                    totalRatings: 0,
                    completedExchanges: 0,
                    cancelledExchanges: 0,
                    disputedExchanges: 0,
                  },
                  notificationPreferences: {
                    push: true,
                    email: true,
                    nearbyAlerts: true,
                    chatAlerts: true,
                  },
                  blockedUsers: [],
                  suspiciousFlagsCount: 0,
                  createdAt: new Date().toISOString(),
                });
                setIsLoading(false);
              }
            }
          } catch {
            // Fall back to /profile hydration below
          }
        }

        void fetchIntegrations();

        let hydrated: OwnUser | null = null;
        if (existingAccess) {
          hydrated = await refreshUser();
        } else if (existingRefresh) {
          const nextAccess = await refreshMobileAccessToken();
          if (nextAccess && active) {
            hydrated = await refreshUser();
          }
        }
        if (!hydrated && active) {
          const stillHasTokens = (await getAccessToken()) || (await getRefreshToken());
          if (stillHasTokens) {
            await new Promise((r) => setTimeout(r, 3500));
            if (active) await refreshUser();
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && active) {
        void refreshUser();
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [fetchIntegrations, refreshUser]);

  const sendPhoneOtp = async (phone: string, email?: string, deliverBothToEmail?: boolean) => {
    const res = await api.post('/auth/otp/send', {
      phone,
      ...(email ? { email } : {}),
      ...(deliverBothToEmail ? { deliverBothToEmail: true } : {}),
    });
    return res.data.data as {
      isNewUser: boolean;
      message: string;
      deliveredViaGmail?: boolean;
      requiresGmailOtp?: boolean;
      email?: string;
      devOtp?: string;
      devEmailOtp?: string;
    };
  };

  const applySignedInSession = async (payload: {
    accessToken: string;
    refreshToken?: string;
    user: OwnUser;
  }) => {
    await saveAuthTokens(payload.accessToken, payload.refreshToken || null);
    await saveCachedUser(payload.user);
    setUser(payload.user);
    return payload.user;
  };

  const verifyPhoneOtpLogin = async (payload: {
    phone: string;
    otp: string;
    email?: string;
    emailOtp?: string;
    name?: string;
  }) => {
    const res = await api.post('/auth/otp/verify', payload);
    return applySignedInSession(res.data.data);
  };

  const sendEmailOtp = async (email: string) => {
    const res = await api.post('/auth/email-otp/send', { email });
    return res.data.data as { isNewUser: boolean; message: string; devOtp?: string };
  };

  const verifyEmailOtpLogin = async (payload: {
    email: string;
    otp: string;
    name?: string;
    phone?: string;
  }) => {
    const res = await api.post('/auth/email-otp/verify', payload);
    return applySignedInSession(res.data.data);
  };

  const loginWithPassword = async (identifier: string, password: string) => {
    const res = await api.post('/auth/login', { identifier, password });
    return applySignedInSession(res.data.data);
  };

  const signupWithPassword = async (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
  }) => {
    const res = await api.post('/auth/signup', payload);
    return applySignedInSession(res.data.data);
  };

  const logout = async () => {
    try {
      const storedRefresh = await getRefreshToken();
      await api.post('/auth/logout', storedRefresh ? { refreshToken: storedRefresh } : undefined);
    } catch {
      // Ignore network errors on local signout
    } finally {
      await saveAuthTokens(null, null);
      await saveCachedUser(null);
      setUser(null);
    }
  };

  const isKycComplete = Boolean(
    user?.verificationStatus?.phoneVerified &&
      user?.verificationStatus?.emailVerified &&
      user?.verificationStatus?.identityVerified
  );

  const patchUserLocally = useCallback((patch: Partial<OwnUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      void saveCachedUser(next);
      return next;
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      strictKycGate,
      isKycComplete,
      kycPromptVisible,
      openKycPrompt: () => setKycPromptVisible(true),
      closeKycPrompt: () => setKycPromptVisible(false),
      sendPhoneOtp,
      verifyPhoneOtpLogin,
      sendEmailOtp,
      verifyEmailOtpLogin,
      loginWithPassword,
      signupWithPassword,
      refreshUser,
      patchUserLocally,
      logout,
    }),
    [user, isLoading, strictKycGate, isKycComplete, kycPromptVisible, refreshUser, patchUserLocally]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
