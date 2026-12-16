import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import axios from 'axios';
import {
  api,
  canPersistAppSession,
  clearPersistentAppSession,
  getAccessToken,
  getRefreshToken,
  getStoredAppUser,
  refreshSessionSingleFlight,
  setAccessToken,
  setOnUnauthorized,
  setRefreshToken,
  setStoredAppUser,
} from '../lib/api';
import {
  clearSavedLocation,
  detectBrowserPosition,
  readSavedLocation,
  reverseGeocodeArea,
  saveVerifiedLocation,
} from '../lib/location';
import { OwnUser } from '../types';

interface AuthContextValue {
  user: OwnUser | null;
  accessToken: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (identifier: string, password: string) => Promise<OwnUser>;
  loginWithOtp: (payload: { phone: string; otp: string; name?: string }) => Promise<OwnUser>;
  loginWithEmailOtp?: (payload: {
    email: string;
    otp: string;
    name?: string;
    phone?: string;
  }) => Promise<OwnUser>;
  signup: (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
    preferredMeetupArea?: string;
  }) => Promise<OwnUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<OwnUser | null>>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<OwnUser | null>(() => getStoredAppUser());
  const [token, setToken] = useState<string | null>(() => getAccessToken());
  const [isLoading, setIsLoading] = useState(() => !(getStoredAppUser() && getAccessToken()));

  const clearAuth = useCallback(() => {
    clearPersistentAppSession();
    setToken(null);
    setUser(null);
    clearSavedLocation();
  }, []);

  const syncLiveLocationForUser = useCallback(async (ownUser: OwnUser, freshLogin: boolean) => {
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return;
    }

    if (freshLogin) {
      clearSavedLocation();
    }

    const pos = await detectBrowserPosition();
    if (pos.ok) {
      if (!freshLogin && pos.accuracy > 3500) {
        const existingSaved = readSavedLocation(30 * 60 * 1000);
        if (
          existingSaved &&
          (existingSaved.source === 'manual' ||
            (typeof existingSaved.accuracy === 'number' && existingSaved.accuracy <= 2500))
        ) {
          return;
        }
      }

      const areaLabel = await reverseGeocodeArea(
        pos.lat,
        pos.lng,
        ownUser.currentAreaLabel || 'Current Area'
      );
      saveVerifiedLocation({
        lat: pos.lat,
        lng: pos.lng,
        areaLabel,
        accuracy: pos.accuracy,
        source: 'gps',
      });

      await api
        .post('/users/location', {
          latitude: pos.lat,
          longitude: pos.lng,
          areaLabel,
        })
        .catch(() => undefined);

      setUser((prev) =>
        prev && prev.id === ownUser.id
          ? {
              ...prev,
              currentLocation: { type: 'Point', coordinates: [pos.lng, pos.lat] },
              currentAreaLabel: areaLabel,
            }
          : prev
      );
      return;
    }

    // Only seed from network approx if this user has never saved coordinates yet
    const existingCoords = ownUser.currentLocation?.coordinates;
    const hasSavedCoords =
      Array.isArray(existingCoords) &&
      existingCoords.length === 2 &&
      (existingCoords[0] !== 0 || existingCoords[1] !== 0);

    if (!hasSavedCoords) {
      try {
        const approxRes = await api.get('/maps/current-approx');
        const approx = approxRes.data?.data as
          | { latitude?: number; longitude?: number; areaLabel?: string }
          | undefined;
        if (approx?.latitude && approx?.longitude) {
          const areaLabel = approx.areaLabel || 'Current City';
          await api
            .post('/users/location', {
              latitude: approx.latitude,
              longitude: approx.longitude,
              areaLabel,
            })
            .catch(() => undefined);
          setUser((prev) =>
            prev && prev.id === ownUser.id
              ? {
                  ...prev,
                  currentLocation: {
                    type: 'Point',
                    coordinates: [approx.longitude!, approx.latitude!],
                  },
                  currentAreaLabel: areaLabel,
                }
              : prev
          );
        }
      } catch {
        // Ignore network fallback failure cleanly
      }
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(clearAuth);
  }, [clearAuth]);

  const bootstrapSession = useCallback(async () => {
    try {
      const existingAccess = getAccessToken();
      const storedRefresh = getRefreshToken();

      if (!storedRefresh && existingAccess && canPersistAppSession()) {
        try {
          const profileRes = await api.get('/profile');
          const profileUser = profileRes.data?.data?.user as OwnUser | undefined;
          if (profileUser) {
            setStoredAppUser(profileUser);
            setUser(profileUser);
            setToken(existingAccess);
            void syncLiveLocationForUser(profileUser, false);
            return;
          }
        } catch (profileErr) {
          const status = axios.isAxiosError(profileErr) ? profileErr.response?.status : undefined;
          if (status !== 401 && status !== 403) {
            return;
          }
        }
      }

      const result = await refreshSessionSingleFlight();
      if (result.ok && result.payload) {
        setAccessToken(result.payload.accessToken);
        if (result.payload.refreshToken) setRefreshToken(result.payload.refreshToken);
        setStoredAppUser(result.payload.user);
        setToken(result.payload.accessToken);
        setUser(result.payload.user);
        void syncLiveLocationForUser(result.payload.user, false);
      } else if (result.authRejected || !canPersistAppSession() || !getAccessToken()) {
        clearAuth();
      }
    } catch {
      if (!canPersistAppSession() || !getAccessToken()) {
        clearAuth();
      }
    } finally {
      setIsLoading(false);
    }
  }, [clearAuth, syncLiveLocationForUser]);

  useEffect(() => {
    bootstrapSession();
  }, [bootstrapSession]);

  const applySessionPayload = (payload: {
    accessToken: string;
    refreshToken?: string;
    user: OwnUser;
  }) => {
    setAccessToken(payload.accessToken);
    if (payload.refreshToken) setRefreshToken(payload.refreshToken);
    setStoredAppUser(payload.user);
    setToken(payload.accessToken);
    setUser(payload.user);
    void syncLiveLocationForUser(payload.user, true);
    return payload.user;
  };

  const login = async (identifier: string, password: string): Promise<OwnUser> => {
    const res = await api.post('/auth/login', { identifier, password });
    return applySessionPayload(res.data.data);
  };

  const loginWithOtp = async (payload: {
    phone: string;
    otp: string;
    name?: string;
  }): Promise<OwnUser> => {
    const res = await api.post('/auth/otp/verify', payload);
    return applySessionPayload(res.data.data);
  };

  const loginWithEmailOtp = async (payload: {
    email: string;
    otp: string;
    name?: string;
    phone?: string;
  }): Promise<OwnUser> => {
    const res = await api.post('/auth/email-otp/verify', payload);
    return applySessionPayload(res.data.data);
  };

  const signup = async (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
    preferredMeetupArea?: string;
  }): Promise<OwnUser> => {
    const res = await api.post('/auth/signup', payload);
    return applySessionPayload(res.data.data);
  };

  const logout = async () => {
    const storedRefresh = getRefreshToken();
    try {
      await api.post(
        '/auth/logout',
        storedRefresh ? { refreshToken: storedRefresh } : undefined
      );
    } finally {
      clearAuth();
    }
  };

  const refreshUser = async () => {
    const res = await api.get('/profile');
    setUser(res.data.data.user);
    setStoredAppUser(res.data.data.user);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken: token,
        isLoading,
        isAuthenticated: Boolean(user && token),
        login,
        loginWithOtp,
        loginWithEmailOtp,
        signup,
        logout,
        refreshUser,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
