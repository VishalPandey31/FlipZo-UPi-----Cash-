import * as Location from 'expo-location';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from '../services/api';
import { useAuth } from './AuthContext';
import { useSocket } from './SocketContext';

export interface LiveCoords {
  lat: number;
  lng: number;
}

interface LocationContextValue {
  coords: LiveCoords | null;
  areaLabel: string;
  locating: boolean;
  permissionDenied: boolean;
  gpsError: string;
  refreshCurrentGps: (clearManualOverride?: boolean, forceHardware?: boolean) => Promise<LiveCoords | null>;
  setManualLocation: (lat: number, lng: number, label?: string) => Promise<void>;
}

const LocationContext = createContext<LocationContextValue>({
  coords: null,
  areaLabel: 'Detecting GPS...',
  locating: true,
  permissionDenied: false,
  gpsError: '',
  refreshCurrentGps: async () => null,
  setManualLocation: async () => undefined,
});

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const { socket } = useSocket();

  const [coords, setCoords] = useState<LiveCoords | null>(() => {
    const c = user?.currentLocation?.coordinates;
    if (c && c.length === 2 && (c[0] !== 0 || c[1] !== 0)) {
      return { lat: c[1], lng: c[0] };
    }
    return null;
  });
  const [areaLabel, setAreaLabel] = useState<string>(user?.currentAreaLabel || 'Detecting GPS...');
  const [locating, setLocating] = useState<boolean>(true);
  const [permissionDenied, setPermissionDenied] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string>('');

  const manualOverrideRef = useRef<boolean>(false);
  const lastRevCoordsRef = useRef<LiveCoords | null>(null);
  const lastBackendSyncAtRef = useRef<number>(0);
  const lastAutoGpsAtRef = useRef<number>(0);
  const gpsInFlightRef = useRef<Promise<LiveCoords | null> | null>(null);
  const socketRef = useRef(socket);
  socketRef.current = socket;

  const syncCoordsToServer = useCallback(
    async (lat: number, lng: number, explicitLabel?: string, forceLabelLookup = false) => {
      const cleanLat = Number(lat.toFixed(6));
      const cleanLng = Number(lng.toFixed(6));
      setCoords((prev) =>
        prev && Math.abs(prev.lat - cleanLat) < 0.00055 && Math.abs(prev.lng - cleanLng) < 0.00055
          ? prev
          : { lat: cleanLat, lng: cleanLng }
      );

      // Only reverse-geocode if moved meaningfully (~150m+) or first lock
      const prev = lastRevCoordsRef.current;
      const movedFar =
        !prev ||
        Math.abs(prev.lat - cleanLat) > 0.0014 ||
        Math.abs(prev.lng - cleanLng) > 0.0014;

      let resolved = explicitLabel?.trim();
      if (!resolved && (forceLabelLookup || movedFar)) {
        lastRevCoordsRef.current = { lat: cleanLat, lng: cleanLng };
        try {
          const rev = await api.get(`/maps/reverse?lat=${cleanLat}&lng=${cleanLng}`);
          resolved = (rev.data?.data?.areaLabel as string | undefined)?.trim();
        } catch {
          // Optional reverse geocode
        }
      }

      if (resolved) {
        setAreaLabel(resolved);
      } else {
        setAreaLabel((curr) => (curr === 'Detecting GPS...' ? 'Live GPS Active' : curr));
      }

      const finalLabel = resolved || 'Live GPS Active';
      socketRef.current?.emit('location:update', {
        latitude: cleanLat,
        longitude: cleanLng,
        areaLabel: finalLabel,
      });

      const now = Date.now();
      if (forceLabelLookup || now - lastBackendSyncAtRef.current > 15_000) {
        lastBackendSyncAtRef.current = now;
        await api
          .post('/users/location', {
            latitude: cleanLat,
            longitude: cleanLng,
            areaLabel: finalLabel,
          })
          .catch(() => undefined);
      }
    },
    []
  );

  const refreshCurrentGps = useCallback(
    async (clearManualOverride = true, forceHardware = false): Promise<LiveCoords | null> => {
      if (!isAuthenticated) return null;
      if (gpsInFlightRef.current) return gpsInFlightRef.current;

      const now = Date.now();
      if (!forceHardware && now - lastAutoGpsAtRef.current < 15_000) {
        return null;
      }
      lastAutoGpsAtRef.current = now;

      if (clearManualOverride) manualOverrideRef.current = false;

      const run = (async (): Promise<LiveCoords | null> => {
        setLocating(true);
        setGpsError('');
        try {
          const perm = await Location.requestForegroundPermissionsAsync();
          if (perm.status !== 'granted') {
            setPermissionDenied(true);
            setGpsError('Enable Location permission so FlipZo auto-loads maps for your current area.');
            return null;
          }
          setPermissionDenied(false);

          // Fast lock first (<100ms) so map never stalls waiting for cold GPS
          const cached = await Location.getLastKnownPositionAsync({ maxAge: 300_000 }).catch(() => null);
          if (cached && !manualOverrideRef.current) {
            await syncCoordsToServer(cached.coords.latitude, cached.coords.longitude, undefined, false);
          }

          let fresh: Location.LocationObject | null = null;
          try {
            fresh = await Location.getCurrentPositionAsync({
              accuracy: forceHardware ? Location.Accuracy.High : Location.Accuracy.Balanced,
            });
          } catch {
            fresh = cached;
          }

          if (!fresh) {
            setGpsError('Unable to detect GPS fix yet — turn on Phone Location/GPS and retry.');
            return null;
          }

          const next = { lat: fresh.coords.latitude, lng: fresh.coords.longitude };
          if (!manualOverrideRef.current) {
            await syncCoordsToServer(next.lat, next.lng, undefined, true);
          }
          return next;
        } catch {
          setGpsError('Turn on phone GPS to auto-detect your current location.');
          return null;
        } finally {
          setLocating(false);
          gpsInFlightRef.current = null;
        }
      })();

      gpsInFlightRef.current = run;
      return run;
    },
    [isAuthenticated, syncCoordsToServer]
  );

  const setManualLocation = useCallback(
    async (lat: number, lng: number, label?: string) => {
      manualOverrideRef.current = true;
      await syncCoordsToServer(lat, lng, label, true);
    },
    [syncCoordsToServer]
  );

  // Auto-sync live GPS on sign-in, continuous movement watch, AND every foreground app open
  useEffect(() => {
    if (!isAuthenticated) {
      setLocating(false);
      return;
    }

    let active = true;
    let watchSub: Location.LocationSubscription | null = null;

    void (async () => {
      const okCoords = await refreshCurrentGps(true);
      if (!active || !okCoords) return;

      try {
        watchSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 35,
            timeInterval: 15000,
          },
          (pos) => {
            if (!active || manualOverrideRef.current) return;
            void syncCoordsToServer(pos.coords.latitude, pos.coords.longitude);
          }
        );
      } catch {
        // Watch optional if OEM throttles background updates
      }
    })();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && active) {
        void refreshCurrentGps(true);
      }
    });

    return () => {
      active = false;
      watchSub?.remove();
      appStateSub.remove();
    };
  }, [isAuthenticated, refreshCurrentGps, syncCoordsToServer]);

  return (
    <LocationContext.Provider
      value={{
        coords,
        areaLabel,
        locating,
        permissionDenied,
        gpsError,
        refreshCurrentGps,
        setManualLocation,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useLiveLocation() {
  return useContext(LocationContext);
}
