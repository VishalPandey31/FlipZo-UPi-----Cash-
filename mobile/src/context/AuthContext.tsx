import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getAccessToken, saveAuthTokens, setOnKycRequired } from '../services/api';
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
  sendPhoneOtp: (phone: string) => Promise<{ isNewUser: boolean; message: string; devOtp?: string }>;
  verifyPhoneOtpLogin: (payload: { phone: string; otp: string; name?: string }) => Promise<OwnUser>;
  loginWithPassword: (identifier: string, password: string) => Promise<OwnUser>;
  signupWithPassword: (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<OwnUser>;
  refreshUser: () => Promise<OwnUser | null>;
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
    return () => setOnKycRequired(null);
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
      setUser(nextUser);
      return nextUser;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await fetchIntegrations();
        const existingToken = await getAccessToken();
        if (existingToken) {
          const loaded = await refreshUser();
          if (!loaded && active) {
            await saveAuthTokens(null, null);
            setUser(null);
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchIntegrations, refreshUser]);

  const sendPhoneOtp = async (phone: string) => {
    const res = await api.post('/auth/otp/send', { phone });
    return res.data.data as { isNewUser: boolean; message: string; devOtp?: string };
  };

  const verifyPhoneOtpLogin = async (payload: { phone: string; otp: string; name?: string }) => {
    const res = await api.post('/auth/otp/verify', payload);
    const { accessToken, refreshToken, user: u } = res.data.data;
    await saveAuthTokens(accessToken, refreshToken || null);
    setUser(u);
    return u as OwnUser;
  };

  const loginWithPassword = async (identifier: string, password: string) => {
    const res = await api.post('/auth/login', { identifier, password });
    const { accessToken, refreshToken, user: u } = res.data.data;
    await saveAuthTokens(accessToken, refreshToken || null);
    setUser(u);
    return u as OwnUser;
  };

  const signupWithPassword = async (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
  }) => {
    const res = await api.post('/auth/signup', payload);
    const { accessToken, refreshToken, user: u } = res.data.data;
    await saveAuthTokens(accessToken, refreshToken || null);
    setUser(u);
    return u as OwnUser;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Ignore network errors on local signout
    } finally {
      await saveAuthTokens(null, null);
      setUser(null);
    }
  };

  const isKycComplete = Boolean(
    user?.verificationStatus?.phoneVerified &&
      user?.verificationStatus?.emailVerified &&
      user?.verificationStatus?.identityVerified
  );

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
      loginWithPassword,
      signupWithPassword,
      refreshUser,
      logout,
    }),
    [user, isLoading, strictKycGate, isKycComplete, kycPromptVisible, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
