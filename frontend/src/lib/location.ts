import { api } from './api';
import { OwnUser } from '../types';

export const FLIPZO_GPS_STORAGE_KEY = 'flipzo_last_gps';

export function haversineDistanceKmClient(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function estimateWalkingMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 1;
  return Math.max(1, Math.round(distanceKm * 12));
}

export function formatDistanceCompact(km: number): string {
  if (!Number.isFinite(km) || km < 0) return 'Nearby';
  if (km < 1) return `${Math.max(20, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

export interface SavedLocation {
  lat: number;
  lng: number;
  areaLabel?: string;
  accuracy?: number;
  source?: 'gps' | 'manual';
  ts: number;
}

export type GeolocationFailureReason = 'INSECURE_HTTP' | 'PERMISSION_DENIED' | 'UNAVAILABLE';

export function isInsecureLanOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return !window.isSecureContext && host !== 'localhost' && host !== '127.0.0.1';
}

export function clearSavedLocation(): void {
  try {
    localStorage.removeItem(FLIPZO_GPS_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function readSavedLocation(maxAgeMs = 24 * 60 * 60 * 1000): SavedLocation | null {
  try {
    const raw = localStorage.getItem(FLIPZO_GPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocation>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts < maxAgeMs
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        areaLabel: parsed.areaLabel,
        accuracy: parsed.accuracy,
        source: parsed.source || 'gps',
        ts: parsed.ts,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function saveVerifiedLocation(params: {
  lat: number;
  lng: number;
  areaLabel?: string;
  accuracy?: number;
  source: 'gps' | 'manual';
}): boolean {
  const acc = params.accuracy ?? (params.source === 'manual' ? 100 : undefined);
  // Never store coarse ISP/network guesses (> 5km) as a verified GPS pin
  if (params.source === 'gps' && typeof acc === 'number' && acc > 5000) {
    return false;
  }

  // Avoid overwriting a recent manual or accurate GPS pin with a slightly coarser scan
  if (params.source === 'gps' && typeof acc === 'number' && acc > 2000) {
    const existing = readSavedLocation(60 * 60 * 1000);
    if (
      existing &&
      (existing.source === 'manual' || (typeof existing.accuracy === 'number' && existing.accuracy <= 2000))
    ) {
      return false;
    }
  }

  try {
    const existing = readSavedLocation();
    localStorage.setItem(
      FLIPZO_GPS_STORAGE_KEY,
      JSON.stringify({
        lat: Number(params.lat.toFixed(5)),
        lng: Number(params.lng.toFixed(5)),
        areaLabel: params.areaLabel || existing?.areaLabel,
        accuracy: acc,
        source: params.source,
        ts: Date.now(),
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function getUserProfileLocation(user?: OwnUser | null): {
  lat: number;
  lng: number;
  areaLabel: string;
} | null {
  const coords = user?.currentLocation?.coordinates;
  if (!Array.isArray(coords) || coords.length !== 2) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return null;
  }
  return {
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    areaLabel: user?.currentAreaLabel || user?.preferredMeetupArea || 'Saved Area',
  };
}

export function getInitialCenterForUser(
  user?: OwnUser | null,
  defaultCoords: { lat: number; lng: number; areaLabel: string } = {
    lat: 19.076,
    lng: 72.8777,
    areaLabel: 'Mumbai',
  }
): { lat: number; lng: number; areaLabel: string; source: 'gps' | 'manual' } {
  const saved = readSavedLocation();
  if (saved) {
    return {
      lat: saved.lat,
      lng: saved.lng,
      areaLabel: saved.areaLabel || user?.currentAreaLabel || defaultCoords.areaLabel,
      source: saved.source || 'gps',
    };
  }
  const fromProfile = getUserProfileLocation(user);
  if (fromProfile) {
    return {
      lat: fromProfile.lat,
      lng: fromProfile.lng,
      areaLabel: fromProfile.areaLabel,
      source: 'manual',
    };
  }
  return { ...defaultCoords, source: 'manual' };
}

function requestSinglePosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export async function detectBrowserPosition(): Promise<
  | { ok: true; lat: number; lng: number; accuracy: number }
  | { ok: false; reason: GeolocationFailureReason }
> {
  if (isInsecureLanOrigin()) {
    return { ok: false, reason: 'INSECURE_HTTP' };
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { ok: false, reason: 'UNAVAILABLE' };
  }

  let bestPos: GeolocationPosition | null = null;
  try {
    const pos = await requestSinglePosition({
      enableHighAccuracy: true,
      timeout: 6000,
      maximumAge: 0,
    });
    bestPos = pos;
    if ((pos.coords.accuracy || 99999) <= 1500) {
      return {
        ok: true,
        lat: Number(pos.coords.latitude.toFixed(5)),
        lng: Number(pos.coords.longitude.toFixed(5)),
        accuracy: Math.round(pos.coords.accuracy || 0),
      };
    }
  } catch (err) {
    const geoErr = err as { code?: number } | undefined;
    if (geoErr?.code === 1) {
      return { ok: false, reason: isInsecureLanOrigin() ? 'INSECURE_HTTP' : 'PERMISSION_DENIED' };
    }
  }

  // Tier 2: Standard Wi-Fi / OS Location service (essential on Windows laptops & indoor phones)
  try {
    const pos2 = await requestSinglePosition({
      enableHighAccuracy: false,
      timeout: 5000,
      maximumAge: 15000,
    });
    if (
      !bestPos ||
      (pos2.coords.accuracy || 99999) < (bestPos.coords.accuracy || 99999)
    ) {
      bestPos = pos2;
    }
  } catch (err) {
    const geoErr = err as { code?: number } | undefined;
    if (!bestPos && geoErr?.code === 1) {
      return { ok: false, reason: isInsecureLanOrigin() ? 'INSECURE_HTTP' : 'PERMISSION_DENIED' };
    }
  }

  if (bestPos) {
    return {
      ok: true,
      lat: Number(bestPos.coords.latitude.toFixed(5)),
      lng: Number(bestPos.coords.longitude.toFixed(5)),
      accuracy: Math.round(bestPos.coords.accuracy || 0),
    };
  }

  return { ok: false, reason: 'UNAVAILABLE' };
}

export async function reverseGeocodeArea(
  lat: number,
  lng: number,
  fallbackLabel = 'Current GPS Area'
): Promise<string> {
  try {
    const rev = await api.get(`/maps/reverse?lat=${lat}&lng=${lng}`);
    const label = rev.data?.data?.areaLabel as string | undefined;
    if (label && label !== 'Selected GPS Area') {
      return label;
    }
  } catch {
    // Keep fallback
  }
  return fallbackLabel;
}

export function getLocationDiagnosticMessage(reason: GeolocationFailureReason): string {
  if (reason === 'INSECURE_HTTP') {
    return 'Phone browser HTTP (192.168...) par GPS block karta hai — exact location ke liye Search box me apna area chunein (ya HTTPS URL kholein).';
  }
  if (reason === 'PERMISSION_DENIED') {
    return 'Browser me Location permission denied hai — address bar ke site icon se Location Allow karein ya Search me apna area chunein.';
  }
  return 'Device GPS / Windows Location unavailable hai — device Location on karein ya Search box me apna exact area select karein.';
}

export function startGpsRefinementWatch(
  initialAccuracy: number,
  onBetterFix: (fix: { lat: number; lng: number; accuracy: number }) => void,
  maxDurationMs = 7000
): () => void {
  if (
    isInsecureLanOrigin() ||
    typeof navigator === 'undefined' ||
    !navigator.geolocation?.watchPosition ||
    initialAccuracy <= 1000
  ) {
    return () => undefined;
  }

  let bestAcc = initialAccuracy;
  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const acc = Math.round(pos.coords.accuracy || 99999);
      if (acc < bestAcc) {
        bestAcc = acc;
        onBetterFix({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          accuracy: acc,
        });
      }
      if (acc <= 500 && navigator.geolocation.clearWatch) {
        navigator.geolocation.clearWatch(watchId);
      }
    },
    () => undefined,
    { enableHighAccuracy: true, maximumAge: 0, timeout: maxDurationMs }
  );

  const timer = setTimeout(() => {
    if (navigator.geolocation?.clearWatch) {
      navigator.geolocation.clearWatch(watchId);
    }
  }, maxDurationMs);

  return () => {
    clearTimeout(timer);
    if (navigator.geolocation?.clearWatch) {
      navigator.geolocation.clearWatch(watchId);
    }
  };
}
