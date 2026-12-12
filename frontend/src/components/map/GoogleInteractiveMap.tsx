import React, { useEffect, useRef, useState } from 'react';
import { LocateFixed, Maximize2, Minimize2 } from 'lucide-react';
import { formatDistanceCompact, haversineDistanceKmClient } from '../../lib/location';
import { CandidateMatch, NearbyOnlinePeer } from '../../types';

interface GoogleMapsGlobal {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
    Circle: new (opts: Record<string, unknown>) => GoogleCircleInstance;
    Polyline: new (opts: Record<string, unknown>) => GooglePolylineInstance;
    Size: new (w: number, h: number) => unknown;
    Point: new (x: number, y: number) => unknown;
    SymbolPath: { CIRCLE: unknown };
    event: {
      removeListener: (listener: unknown) => void;
    };
  };
}

interface GoogleMapInstance {
  setCenter: (pos: { lat: number; lng: number }) => void;
  getZoom: () => number | undefined;
  setZoom: (z: number) => void;
  setMapTypeId: (id: string) => void;
  addListener: (event: string, fn: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => unknown;
}

interface GoogleMarkerInstance {
  setMap: (map: GoogleMapInstance | null) => void;
  addListener: (event: string, fn: (e?: { latLng?: { lat: () => number; lng: () => number } }) => void) => unknown;
}

interface GoogleCircleInstance {
  setMap: (map: GoogleMapInstance | null) => void;
}

interface GooglePolylineInstance {
  setMap: (map: GoogleMapInstance | null) => void;
}

let googleScriptPromise: Promise<GoogleMapsGlobal> | null = null;

function loadGoogleMapsSdk(apiKey: string): Promise<GoogleMapsGlobal> {
  const win = window as unknown as { google?: GoogleMapsGlobal };
  if (win.google?.maps?.Map) {
    return Promise.resolve(win.google);
  }
  if (googleScriptPromise) return googleScriptPromise;

  googleScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (win.google?.maps?.Map) {
        resolve(win.google);
      } else {
        googleScriptPromise = null;
        reject(new Error('Google Maps SDK loaded without Map constructor.'));
      }
    };
    script.onerror = () => {
      googleScriptPromise = null;
      reject(new Error('Failed to load Google Maps JS API. Check key restrictions & billing.'));
    };
    document.head.appendChild(script);
  });

  return googleScriptPromise;
}

function buildPeerMarkerSvgDataUrl(params: {
  initial: string;
  distLabel: string;
  selected: boolean;
  hasCash: boolean;
}): string {
  const badgeBg = params.selected ? '#6D28D9' : '#1E293B';
  const ring = params.selected ? '#7C3AED' : params.hasCash ? '#10B981' : '#4F46E5';
  const safeInitial = params.initial.replace(/[<>"'&]/g, '').charAt(0).toUpperCase() || 'U';
  const safeLabel = params.distLabel.replace(/[<>"'&]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="72" viewBox="0 0 84 72">
    <rect x="12" y="2" width="60" height="19" rx="9.5" fill="${badgeBg}"/>
    <text x="42" y="15" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="#FFFFFF">${safeLabel}</text>
    <circle cx="42" cy="41" r="16" fill="#EDE9FE" stroke="${ring}" stroke-width="3.5"/>
    <text x="42" y="46" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" font-weight="800" fill="#4C1D95">${safeInitial}</text>
    <polygon points="36,56 48,56 42,67" fill="${ring}"/>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function buildYouMarkerSvgDataUrl(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="86" height="66" viewBox="0 0 86 66">
    <rect x="11" y="2" width="64" height="24" rx="8" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.5"/>
    <text x="43" y="14" text-anchor="middle" font-family="Arial,sans-serif" font-size="9.5" font-weight="800" fill="#0F172A">You (0 km)</text>
    <text x="43" y="23" text-anchor="middle" font-family="Arial,sans-serif" font-size="8" font-weight="600" fill="#2563EB">Live GPS</text>
    <circle cx="43" cy="46" r="15" fill="#3B82F6" fill-opacity="0.22"/>
    <circle cx="43" cy="46" r="9" fill="#2563EB" stroke="#FFFFFF" stroke-width="3"/>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function GoogleInteractiveMap({
  apiKey,
  center,
  radiusKm,
  candidates = [],
  nearbyPeers = [],
  routeCoordinates,
  selectedRequestId,
  selectedPeerId,
  onSelectCandidate,
  onSelectPeer,
  onSelectLocation,
  onRequestCurrentLocation,
  locating = false,
  mapType = 'roadmap',
  heightClass = 'h-72 sm:h-96',
}: {
  apiKey: string;
  center: [number, number];
  radiusKm: number;
  candidates?: CandidateMatch[];
  nearbyPeers?: NearbyOnlinePeer[];
  routeCoordinates?: Array<[number, number]>;
  selectedRequestId?: string | null;
  selectedPeerId?: string | null;
  onSelectCandidate?: (candidate: CandidateMatch) => void;
  onSelectPeer?: (peer: NearbyOnlinePeer) => void;
  onSelectLocation?: (lat: number, lng: number) => void;
  onRequestCurrentLocation?: () => void;
  locating?: boolean;
  mapType?: 'roadmap' | 'hybrid';
  heightClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const overlaysRef = useRef<
    Array<GoogleMarkerInstance | GoogleCircleInstance | GooglePolylineInstance>
  >([]);
  const clickListenerRef = useRef<unknown>(null);
  const [sdkError, setSdkError] = useState('');
  const [sdkReady, setSdkReady] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadGoogleMapsSdk(apiKey)
      .then((g) => {
        if (cancelled || !containerRef.current) return;
        if (!mapRef.current) {
          const zoomLevel = radiusKm <= 2 ? 15 : radiusKm <= 5 ? 14 : 13;
          mapRef.current = new g.maps.Map(containerRef.current, {
            center: { lat: center[0], lng: center[1] },
            zoom: zoomLevel,
            mapTypeId: mapType,
            disableDefaultUI: true,
            gestureHandling: 'greedy',
            clickableIcons: false,
          });
        }
        setSdkReady(true);
        setSdkError('');
      })
      .catch((err) => {
        if (!cancelled) {
          setSdkError(err instanceof Error ? err.message : 'Google Maps failed to load.');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  useEffect(() => {
    if (!sdkReady || !mapRef.current) return;
    mapRef.current.setCenter({ lat: center[0], lng: center[1] });
  }, [center, sdkReady]);

  useEffect(() => {
    if (!sdkReady || !mapRef.current) return;
    mapRef.current.setMapTypeId(mapType);
  }, [mapType, sdkReady]);

  useEffect(() => {
    const win = window as unknown as { google?: GoogleMapsGlobal };
    const g = win.google;
    const map = mapRef.current;
    if (!sdkReady || !g?.maps || !map) return;

    if (clickListenerRef.current) {
      g.maps.event.removeListener(clickListenerRef.current);
      clickListenerRef.current = null;
    }
    if (onSelectLocation) {
      clickListenerRef.current = map.addListener('click', (e) => {
        const lat = e.latLng?.lat();
        const lng = e.latLng?.lng();
        if (typeof lat === 'number' && typeof lng === 'number') {
          onSelectLocation(lat, lng);
        }
      });
    }

    return () => {
      if (clickListenerRef.current && g?.maps?.event) {
        g.maps.event.removeListener(clickListenerRef.current);
        clickListenerRef.current = null;
      }
    };
  }, [sdkReady, onSelectLocation]);

  useEffect(() => {
    const win = window as unknown as { google?: GoogleMapsGlobal };
    const g = win.google;
    const map = mapRef.current;
    if (!sdkReady || !g?.maps || !map) return;

    for (const ov of overlaysRef.current) {
      ov.setMap(null);
    }
    overlaysRef.current = [];

    // Concentric Radar Rings
    [1, 0.62, 0.3].forEach((factor, idx) => {
      const circle = new g.maps.Circle({
        map,
        center: { lat: center[0], lng: center[1] },
        radius: radiusKm * 1000 * factor,
        strokeColor: idx === 2 ? '#6D28D9' : '#3B82F6',
        strokeOpacity: 0.75,
        strokeWeight: idx === 0 ? 1.5 : 1,
        fillColor: idx === 2 ? '#8B5CF6' : '#60A5FA',
        fillOpacity: 0.12,
        clickable: false,
      });
      overlaysRef.current.push(circle);
    });

    // Glowing "You (0 km)" GPS Marker
    const youMarker = new g.maps.Marker({
      map,
      position: { lat: center[0], lng: center[1] },
      icon: {
        url: buildYouMarkerSvgDataUrl(),
        scaledSize: new g.maps.Size(86, 66),
        anchor: new g.maps.Point(43, 46),
      },
      draggable: Boolean(onSelectLocation),
      zIndex: 999,
      title: 'You (0 km)',
    });
    if (onSelectLocation) {
      youMarker.addListener('dragend', (e) => {
        const lat = e?.latLng?.lat();
        const lng = e?.latLng?.lng();
        if (typeof lat === 'number' && typeof lng === 'number') {
          onSelectLocation(lat, lng);
        }
      });
    }
    overlaysRef.current.push(youMarker);

    const selectedCand = candidates.find((c) => c.requestId === selectedRequestId);
    const selectedPeer = nearbyPeers.find((p) => p.user.id === selectedPeerId);

    // Route / Connector Line
    if (routeCoordinates && routeCoordinates.length >= 2) {
      const line = new g.maps.Polyline({
        map,
        path: routeCoordinates.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: '#6D28D9',
        strokeOpacity: 0.95,
        strokeWeight: 4,
      });
      overlaysRef.current.push(line);
    } else if (selectedCand || selectedPeer) {
      const targetCoords = selectedCand
        ? selectedCand.approximateLocation
        : selectedPeer!.approximateLocation;
      const line = new g.maps.Polyline({
        map,
        path: [
          { lat: center[0], lng: center[1] },
          { lat: targetCoords[1], lng: targetCoords[0] },
        ],
        strokeColor: '#6D28D9',
        strokeOpacity: 0.85,
        strokeWeight: 3,
      });
      overlaysRef.current.push(line);
    }

    // Live Online Peers Markers
    for (const peer of nearbyPeers) {
      const [lng, lat] = peer.approximateLocation;
      const liveKm = haversineDistanceKmClient(center[0], center[1], lat, lng);
      const isSelected = selectedPeerId === peer.user.id;
      const marker = new g.maps.Marker({
        map,
        position: { lat, lng },
        icon: {
          url: buildPeerMarkerSvgDataUrl({
            initial: peer.user.name,
            distLabel: formatDistanceCompact(liveKm),
            selected: isSelected,
            hasCash: false,
          }),
          scaledSize: new g.maps.Size(84, 72),
          anchor: new g.maps.Point(42, 67),
        },
        zIndex: isSelected ? 500 : 200,
        title: `${peer.user.name} (${formatDistanceCompact(liveKm)})`,
      });
      marker.addListener('click', () => onSelectPeer?.(peer));
      overlaysRef.current.push(marker);
    }

    // Compatible Candidate / Broadcast Markers
    for (const c of candidates) {
      const [lng, lat] = c.approximateLocation;
      const liveKm = haversineDistanceKmClient(center[0], center[1], lat, lng);
      const isSelected = selectedRequestId === c.requestId;
      const marker = new g.maps.Marker({
        map,
        position: { lat, lng },
        icon: {
          url: buildPeerMarkerSvgDataUrl({
            initial: c.user.name,
            distLabel: formatDistanceCompact(liveKm),
            selected: isSelected,
            hasCash: c.direction === 'CASH_TO_UPI',
          }),
          scaledSize: new g.maps.Size(84, 72),
          anchor: new g.maps.Point(42, 67),
        },
        zIndex: isSelected ? 600 : 300,
        title: `${c.user.name} (${formatDistanceCompact(liveKm)})`,
      });
      marker.addListener('click', () => onSelectCandidate?.(c));
      overlaysRef.current.push(marker);
    }
  }, [
    sdkReady,
    center,
    radiusKm,
    candidates,
    nearbyPeers,
    routeCoordinates,
    selectedRequestId,
    selectedPeerId,
    onSelectCandidate,
    onSelectPeer,
    onSelectLocation,
  ]);

  const totalNearby = candidates.length + nearbyPeers.length;

  return (
    <div
      className={
        expanded
          ? 'fixed inset-3 z-[900] flex flex-col overflow-hidden rounded-3xl border border-electric-200 bg-white shadow-2xl sm:inset-6'
          : 'relative overflow-hidden rounded-[1.75rem] border border-electric-100 bg-slate-100 shadow-card'
      }
    >
      <div className={`relative ${expanded ? 'flex-1 min-h-[65vh]' : heightClass}`}>
        <div className="pointer-events-none absolute left-1/2 top-3 z-[500] -translate-x-1/2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3.5 py-1.5 text-xs font-extrabold text-navy-900 shadow-md backdrop-blur whitespace-nowrap">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>
              Live &bull; {totalNearby} nearby {totalNearby === 1 ? 'user' : 'users'}
            </span>
          </div>
        </div>

        <div className="absolute right-3 top-3 z-[500]">
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-label={expanded ? 'Exit full screen map' : 'Expand map full screen'}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-navy-900 shadow-md backdrop-blur hover:bg-electric-50"
          >
            {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>

        <div className="absolute right-3 top-1/2 z-[500] flex -translate-y-1/2 flex-col gap-2">
          <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-lg backdrop-blur">
            <button
              type="button"
              onClick={() => {
                const z = mapRef.current?.getZoom() ?? 14;
                mapRef.current?.setZoom(z + 1);
              }}
              aria-label="Zoom in map"
              className="flex h-9 w-9 items-center justify-center text-base font-extrabold text-navy-900 hover:bg-slate-100"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => {
                const z = mapRef.current?.getZoom() ?? 14;
                mapRef.current?.setZoom(z - 1);
              }}
              aria-label="Zoom out map"
              className="flex h-9 w-9 items-center justify-center border-t border-slate-200 text-base font-extrabold text-navy-900 hover:bg-slate-100"
            >
              &minus;
            </button>
          </div>
          {onRequestCurrentLocation && (
            <button
              type="button"
              onClick={onRequestCurrentLocation}
              disabled={locating}
              aria-label="Center map on my current GPS location"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-electric-700 shadow-lg backdrop-blur hover:bg-electric-50 disabled:opacity-70"
            >
              <LocateFixed className={`h-4 w-4 ${locating ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        <div ref={containerRef} className="h-full w-full" />

        {sdkError && (
          <div className="absolute inset-0 z-[450] flex items-center justify-center bg-slate-100/95 p-4 text-center text-xs font-semibold text-rose-700">
            {sdkError}
          </div>
        )}
      </div>
    </div>
  );
}
