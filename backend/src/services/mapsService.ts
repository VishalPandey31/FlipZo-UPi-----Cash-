import { env } from '../config/env.js';
import { estimateMeetupEtaMinutes } from './spatialDispatch.js';
import { haversineDistanceKm } from '../utils/security.js';

export interface PlaceSuggestion {
  label: string;
  placeName: string;
  latitude: number;
  longitude: number;
}

export interface RouteEstimate {
  distanceKm: number;
  durationMinutes: number;
  profile: 'walking' | 'driving';
  routeCoordinates: Array<[number, number]>; // [lat, lng] pairs for Leaflet Polyline
  provider: 'mapbox-directions' | 'haversine-fallback';
}

export interface SafePoiSpot {
  label: string;
  category: string;
  latitude: number;
  longitude: number;
  mapsUrl: string;
}

const FALLBACK_INDIAN_PLACES: PlaceSuggestion[] = [
  { label: 'Indiranagar 100ft Road', placeName: 'Indiranagar, Bengaluru, Karnataka', latitude: 12.9784, longitude: 77.6408 },
  { label: 'Koramangala 4th Block', placeName: 'Koramangala, Bengaluru, Karnataka', latitude: 12.9352, longitude: 77.6245 },
  { label: 'MG Road Metro Station', placeName: 'MG Road, Bengaluru, Karnataka', latitude: 12.9756, longitude: 77.6066 },
  { label: 'Andheri West Metro', placeName: 'Andheri West, Mumbai, Maharashtra', latitude: 19.1197, longitude: 72.8464 },
  { label: 'Bandra Linking Road', placeName: 'Bandra West, Mumbai, Maharashtra', latitude: 19.0607, longitude: 72.8362 },
  { label: 'Connaught Place Block A', placeName: 'Connaught Place, New Delhi', latitude: 28.6315, longitude: 77.2167 },
  { label: 'Hitech City Cyber Towers', placeName: 'HITEC City, Hyderabad, Telangana', latitude: 17.4504, longitude: 78.3808 },
  { label: 'Viman Nagar Phoenix Mall', placeName: 'Viman Nagar, Pune, Maharashtra', latitude: 18.5679, longitude: 73.9143 },
];

function buildGoogleMapsNavUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

async function searchOpenStreetMapIndia(
  cleanQuery: string,
  proximityLat?: number,
  proximityLng?: number
): Promise<PlaceSuggestion[]> {
  // 1. Photon (fast OpenStreetMap autocomplete biased to proximity)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const bias =
      typeof proximityLat === 'number' && typeof proximityLng === 'number'
        ? `&lat=${proximityLat}&lon=${proximityLng}`
        : '&lat=19.076&lon=72.8777';
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      `${cleanQuery}, India`
    )}&limit=6${bias}`;
    const resp = await fetch(photonUrl, {
      headers: { 'User-Agent': 'FlipZo-App/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (resp.ok) {
      const json = (await resp.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            name?: string;
            locality?: string;
            city?: string;
            state?: string;
            countrycode?: string;
          };
        }>;
      };
      const places = (json.features || [])
        .filter(
          (f) =>
            Array.isArray(f.geometry?.coordinates) &&
            f.geometry!.coordinates!.length === 2 &&
            (!f.properties?.countrycode || f.properties.countrycode.toUpperCase() === 'IN')
        )
        .map((f) => {
          const p = f.properties || {};
          const mainLabel = p.name || p.locality || p.city || cleanQuery;
          const placeName = [p.name, p.locality, p.city, p.state].filter(Boolean).join(', ') || mainLabel;
          return {
            label: mainLabel.slice(0, 80),
            placeName: placeName.slice(0, 140),
            latitude: Number(f.geometry!.coordinates![1].toFixed(5)),
            longitude: Number(f.geometry!.coordinates![0].toFixed(5)),
          };
        });
      if (places.length > 0) return places;
    }
  } catch {
    // Fall through to Nominatim
  }

  // 2. Nominatim India fallback
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&limit=6&q=${encodeURIComponent(
      cleanQuery
    )}`;
    const resp = await fetch(nomUrl, {
      headers: { 'User-Agent': 'FlipZo-App/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (resp.ok) {
      const rows = (await resp.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      return rows
        .filter((r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)))
        .map((r) => {
          const full = r.display_name || cleanQuery;
          return {
            label: full.split(',')[0].trim() || cleanQuery,
            placeName: full.slice(0, 140),
            latitude: Number(Number(r.lat).toFixed(5)),
            longitude: Number(Number(r.lon).toFixed(5)),
          };
        });
    }
  } catch {
    // Fall through cleanly
  }

  return [];
}

export async function searchIndianPlaces(
  query: string,
  proximityLat?: number,
  proximityLng?: number
): Promise<{
  provider: 'google-places' | 'mapbox-geocoding' | 'openstreetmap' | 'local-fallback';
  places: PlaceSuggestion[];
}> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return { provider: 'local-fallback', places: [] };
  }

  if (env.GOOGLE_MAPS_API_KEY?.startsWith('AIza') && env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const locationBias =
        typeof proximityLat === 'number' && typeof proximityLng === 'number'
          ? `&location=${proximityLat},${proximityLng}&radius=25000`
          : '';
      const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
        cleanQuery
      )}&region=in${locationBias}&key=${encodeURIComponent(env.GOOGLE_MAPS_API_KEY)}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          status?: string;
          results?: Array<{
            name?: string;
            formatted_address?: string;
            geometry?: { location?: { lat?: number; lng?: number } };
          }>;
        };
        const places: PlaceSuggestion[] = (json.results || [])
          .filter(
            (r) =>
              typeof r.geometry?.location?.lat === 'number' &&
              typeof r.geometry?.location?.lng === 'number'
          )
          .slice(0, 6)
          .map((r) => ({
            label: r.name || cleanQuery,
            placeName: r.formatted_address || r.name || cleanQuery,
            latitude: Number(r.geometry!.location!.lat!.toFixed(5)),
            longitude: Number(r.geometry!.location!.lng!.toFixed(5)),
          }));
        if (places.length > 0) {
          return { provider: 'google-places', places };
        }
      }
    } catch {
      // Fall through cleanly to OpenStreetMap & Mapbox geocoding
    }
  }

  const collectedPlaces: PlaceSuggestion[] = [];
  let usedProvider: 'mapbox-geocoding' | 'openstreetmap' = 'openstreetmap';

  if (env.NODE_ENV !== 'test') {
    const osmPlaces = await searchOpenStreetMapIndia(cleanQuery, proximityLat, proximityLng);
    collectedPlaces.push(...osmPlaces);
  }

  if (env.MAPBOX_TOKEN && env.NODE_ENV !== 'test' && collectedPlaces.length < 4) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const proximityParam =
        typeof proximityLat === 'number' && typeof proximityLng === 'number'
          ? `&proximity=${proximityLng},${proximityLat}`
          : '';
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        cleanQuery
      )}.json?country=IN&limit=6&types=neighborhood,locality,place,poi,address${proximityParam}&access_token=${encodeURIComponent(
        env.MAPBOX_TOKEN
      )}`;

      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          features?: Array<{
            text?: string;
            place_name?: string;
            center?: [number, number]; // [lng, lat]
          }>;
        };
        const mapboxPlaces: PlaceSuggestion[] = (json.features || [])
          .filter((f) => Array.isArray(f.center) && f.center.length === 2)
          .map((f) => ({
            label: f.text || f.place_name || cleanQuery,
            placeName: f.place_name || f.text || cleanQuery,
            latitude: Number(f.center![1].toFixed(5)),
            longitude: Number(f.center![0].toFixed(5)),
          }));

        if (mapboxPlaces.length > 0) {
          if (collectedPlaces.length === 0) usedProvider = 'mapbox-geocoding';
          for (const mp of mapboxPlaces) {
            const exists = collectedPlaces.some(
              (c) => Math.abs(c.latitude - mp.latitude) < 0.002 && Math.abs(c.longitude - mp.longitude) < 0.002
            );
            if (!exists && collectedPlaces.length < 6) {
              collectedPlaces.push(mp);
            }
          }
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  if (collectedPlaces.length > 0) {
    return { provider: usedProvider, places: collectedPlaces.slice(0, 6) };
  }

  const lower = cleanQuery.toLowerCase();
  const filtered = FALLBACK_INDIAN_PLACES.filter(
    (p) => p.label.toLowerCase().includes(lower) || p.placeName.toLowerCase().includes(lower)
  );
  return {
    provider: 'local-fallback',
    places: filtered.length > 0 ? filtered : FALLBACK_INDIAN_PLACES.slice(0, 4),
  };
}

const reverseCache = new Map<
  string,
  {
    areaLabel: string;
    placeName: string;
    provider: 'google-geocoding' | 'mapbox-geocoding' | 'fallback';
    expiresAt: number;
  }
>();

export async function reverseGeocodeLocation(
  latitude: number,
  longitude: number
): Promise<{
  areaLabel: string;
  placeName: string;
  provider: 'google-geocoding' | 'mapbox-geocoding' | 'fallback';
}> {
  const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { areaLabel: cached.areaLabel, placeName: cached.placeName, provider: cached.provider };
  }

  if (env.GOOGLE_MAPS_API_KEY?.startsWith('AIza') && env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${encodeURIComponent(
        env.GOOGLE_MAPS_API_KEY
      )}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          results?: Array<{
            formatted_address?: string;
            address_components?: Array<{ long_name?: string; types?: string[] }>;
          }>;
        };
        const first = json.results?.[0];
        if (first) {
          const comps = first.address_components || [];
          const neighborhood = comps.find(
            (c) =>
              c.types?.includes('sublocality_level_1') ||
              c.types?.includes('sublocality') ||
              c.types?.includes('neighborhood')
          )?.long_name;
          const city = comps.find((c) => c.types?.includes('locality'))?.long_name;
          const label =
            neighborhood && city && neighborhood !== city
              ? `${neighborhood}, ${city}`
              : neighborhood || city || first.formatted_address?.split(',').slice(0, 2).join(',') || 'Selected Area';
          const result = {
            areaLabel: label.slice(0, 80),
            placeName: first.formatted_address || label,
            provider: 'google-geocoding' as const,
          };
          reverseCache.set(cacheKey, { ...result, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
          return result;
        }
      }
    } catch {
      // Fall through cleanly to Mapbox geocoding
    }
  }

  if (env.MAPBOX_TOKEN && env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${longitude},${latitude}.json?country=IN&types=neighborhood,locality,place&limit=1&access_token=${encodeURIComponent(
        env.MAPBOX_TOKEN
      )}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          features?: Array<{
            text?: string;
            place_name?: string;
            context?: Array<{ id?: string; text?: string }>;
          }>;
        };
        const feat = json.features?.[0];
        if (feat) {
          const cityPart = feat.context?.find((c) => c.id?.startsWith('place.'))?.text;
          const mainText = feat.text || 'Selected Area';
          const conciseLabel =
            cityPart && cityPart.toLowerCase() !== mainText.toLowerCase()
              ? `${mainText}, ${cityPart}`
              : mainText;
          const result = {
            areaLabel: conciseLabel.slice(0, 80),
            placeName: feat.place_name || conciseLabel,
            provider: 'mapbox-geocoding' as const,
          };
          reverseCache.set(cacheKey, { ...result, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
          return result;
        }
      }
    } catch {
      // Fallback to Nominatim below
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=16`;
      const nomResp = await fetch(nomUrl, {
        headers: { 'User-Agent': 'FlipZo-App/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (nomResp.ok) {
        const nom = (await nomResp.json()) as {
          display_name?: string;
          address?: {
            suburb?: string;
            neighbourhood?: string;
            city_district?: string;
            city?: string;
            town?: string;
            village?: string;
          };
        };
        const a = nom.address;
        const local = a?.neighbourhood || a?.suburb || a?.city_district || a?.town || a?.village;
        const city = a?.city || a?.town;
        const concise = local && city && local !== city ? `${local}, ${city}` : local || city;
        if (concise) {
          const result = {
            areaLabel: concise.slice(0, 80),
            placeName: nom.display_name || concise,
            provider: 'fallback' as const,
          };
          reverseCache.set(cacheKey, { ...result, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
          return result;
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  return {
    areaLabel: 'Selected GPS Area',
    placeName: `Approximate area (${latitude.toFixed(3)}, ${longitude.toFixed(3)})`,
    provider: 'fallback',
  };
}

export async function getMapboxRouteEstimate(params: {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  profile?: 'walking' | 'driving';
}): Promise<RouteEstimate> {
  const profile: 'walking' | 'driving' = params.profile === 'driving' ? 'driving' : 'walking';
  const fallbackKm = haversineDistanceKm(
    [params.fromLng, params.fromLat],
    [params.toLng, params.toLat]
  );
  const fallbackRoute: Array<[number, number]> = [
    [params.fromLat, params.fromLng],
    [params.toLat, params.toLng],
  ];

  if (env.MAPBOX_TOKEN && env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const url = `https://api.mapbox.com/directions/v5/mapbox/${profile}/${params.fromLng},${params.fromLat};${params.toLng},${params.toLat}?overview=simplified&geometries=geojson&access_token=${encodeURIComponent(
        env.MAPBOX_TOKEN
      )}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          routes?: Array<{
            distance?: number; // meters
            duration?: number; // seconds
            geometry?: { coordinates?: Array<[number, number]> }; // [lng, lat]
          }>;
        };
        const route = json.routes?.[0];
        if (route && typeof route.distance === 'number' && typeof route.duration === 'number') {
          const coords = (route.geometry?.coordinates || []).map(
            ([lng, lat]) => [lat, lng] as [number, number]
          );
          return {
            distanceKm: Number((route.distance / 1000).toFixed(2)),
            durationMinutes: Math.max(1, Math.round(route.duration / 60)),
            profile,
            routeCoordinates: coords.length >= 2 ? coords : fallbackRoute,
            provider: 'mapbox-directions',
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    distanceKm: fallbackKm,
    durationMinutes: estimateMeetupEtaMinutes(fallbackKm),
    profile,
    routeCoordinates: fallbackRoute,
    provider: 'haversine-fallback',
  };
}

export async function findMapboxSafeSpotsAroundMidpoint(
  midLat: number,
  midLng: number
): Promise<SafePoiSpot[]> {
  if (!env.MAPBOX_TOKEN || env.NODE_ENV === 'test') {
    return [];
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/bank%20metro%20mall.json?country=IN&types=poi&proximity=${midLng},${midLat}&limit=4&access_token=${encodeURIComponent(
      env.MAPBOX_TOKEN
    )}`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (!resp.ok) return [];

    const json = (await resp.json()) as {
      features?: Array<{
        text?: string;
        properties?: { category?: string };
        center?: [number, number];
      }>;
    };

    const spots: SafePoiSpot[] = [];
    for (const feat of json.features || []) {
      if (!feat.text || !Array.isArray(feat.center) || feat.center.length !== 2) continue;
      const [lng, lat] = feat.center;
      const distKm = haversineDistanceKm([midLng, midLat], [lng, lat]);
      if (distKm > 3) continue; // Keep strictly near midpoint
      spots.push({
        label: feat.text,
        category: (feat.properties?.category || 'PUBLIC SPOT').split(',')[0].trim().toUpperCase(),
        latitude: Number(lat.toFixed(5)),
        longitude: Number(lng.toFixed(5)),
        mapsUrl: buildGoogleMapsNavUrl(lat, lng),
      });
    }
    return spots;
  } catch {
    return [];
  }
}

export async function getApproxLocationFromIp(clientIp?: string): Promise<{
  latitude: number;
  longitude: number;
  areaLabel: string;
  city: string;
  provider: 'ipwho' | 'fallback';
}> {
  if (env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const rawIp = (clientIp || '').split(',')[0].trim().replace(/^::ffff:/, '');
      const isPrivateOrLocal =
        !rawIp ||
        rawIp === '127.0.0.1' ||
        rawIp === '::1' ||
        rawIp.startsWith('192.168.') ||
        rawIp.startsWith('10.') ||
        rawIp.startsWith('172.16.');

      const url = isPrivateOrLocal ? 'https://ipwho.is/' : `https://ipwho.is/${encodeURIComponent(rawIp)}`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          success?: boolean;
          latitude?: number;
          longitude?: number;
          city?: string;
          region?: string;
        };
        if (
          json.success !== false &&
          typeof json.latitude === 'number' &&
          typeof json.longitude === 'number'
        ) {
          const city = json.city || 'Your City';
          const label = json.region && json.region !== city ? `${city}, ${json.region}` : city;
          return {
            latitude: Number(json.latitude.toFixed(5)),
            longitude: Number(json.longitude.toFixed(5)),
            areaLabel: label,
            city,
            provider: 'ipwho',
          };
        }
      }
    } catch {
      // Fall through to secondary IP provider
    }

    try {
      const controller2 = new AbortController();
      const timeout2 = setTimeout(() => controller2.abort(), 5000);
      const rawIp = (clientIp || '').split(',')[0].trim().replace(/^::ffff:/, '');
      const isPrivateOrLocal =
        !rawIp ||
        rawIp === '127.0.0.1' ||
        rawIp === '::1' ||
        rawIp.startsWith('192.168.') ||
        rawIp.startsWith('10.') ||
        rawIp.startsWith('172.16.');
      const url2 = isPrivateOrLocal
        ? 'https://ipapi.co/json/'
        : `https://ipapi.co/${encodeURIComponent(rawIp)}/json/`;
      const resp2 = await fetch(url2, {
        headers: { 'User-Agent': 'FlipZo-App/1.0' },
        signal: controller2.signal,
      });
      clearTimeout(timeout2);
      if (resp2.ok) {
        const json2 = (await resp2.json()) as {
          error?: boolean;
          latitude?: number;
          longitude?: number;
          city?: string;
          region?: string;
        };
        if (
          !json2.error &&
          typeof json2.latitude === 'number' &&
          typeof json2.longitude === 'number'
        ) {
          const city = json2.city || 'Your City';
          const label = json2.region && json2.region !== city ? `${city}, ${json2.region}` : city;
          return {
            latitude: Number(json2.latitude.toFixed(5)),
            longitude: Number(json2.longitude.toFixed(5)),
            areaLabel: label,
            city,
            provider: 'ipwho',
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    latitude: 12.9784,
    longitude: 77.6412,
    areaLabel: 'Indiranagar 100ft Road, Bengaluru',
    city: 'Bengaluru',
    provider: 'fallback',
  };
}
