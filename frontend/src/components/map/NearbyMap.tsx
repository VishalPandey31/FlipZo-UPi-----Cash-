import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Globe,
  Layers,
  LocateFixed,
  Map as MapIcon,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatDirectionShort, formatINR } from '../../lib/format';
import {
  estimateWalkingMinutes,
  formatDistanceCompact,
  haversineDistanceKmClient,
} from '../../lib/location';
import { CandidateMatch, NearbyOnlinePeer } from '../../types';
import { GoogleInteractiveMap } from './GoogleInteractiveMap';

function escapeHtmlAttr(val: string): string {
  return val.replace(/[<>"'&]/g, '');
}

function formatDistancePill(km: number): string {
  return formatDistanceCompact(km);
}

function createBlueDotIcon() {
  return L.divIcon({
    className: 'flipzo-gps-dot',
    html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;width:96px;height:74px;">
      <div style="margin-bottom:3px;padding:3px 9px;border-radius:10px;background:#FFFFFF;color:#0F172A;font-weight:800;font-size:10px;line-height:1.15;box-shadow:0 4px 12px rgba(15,23,42,0.18);border:1px solid rgba(226,232,240,0.9);text-align:center;white-space:nowrap;">
        <div>You</div>
        <div style="font-weight:600;font-size:9px;color:#475569;">(0 km)</div>
      </div>
      <div style="position:relative;display:flex;align-items:center;justify-content:center;width:36px;height:36px;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(59,130,246,0.24);animation:ping 2s cubic-bezier(0,0,0.2,1) infinite;"></span>
        <span style="position:absolute;width:24px;height:24px;border-radius:9999px;background:rgba(59,130,246,0.32);"></span>
        <span style="position:relative;display:flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:9999px;background:#2563EB;border:3px solid #fff;box-shadow:0 3px 10px rgba(37,99,235,0.55);"></span>
      </div>
    </div>`,
    iconSize: [96, 74],
    iconAnchor: [48, 56],
  });
}

function createAvatarPeerPin(params: {
  name: string;
  avatarUrl?: string;
  badgeText: string;
  selected?: boolean;
  accentColor?: string;
}) {
  const safeName = escapeHtmlAttr(params.name || 'U').charAt(0).toUpperCase();
  const safeBadge = escapeHtmlAttr(params.badgeText);
  const badgeBg = params.selected ? '#6D28D9' : '#334155';
  const ringBg = params.selected ? '#7C3AED' : params.accentColor || '#E2E8F0';
  const avatarInner = params.avatarUrl
    ? `<img src="${escapeHtmlAttr(params.avatarUrl)}" alt="${safeName}" style="width:100%;height:100%;object-fit:cover;border-radius:9999px;" />`
    : `<span style="font-size:13px;font-weight:800;color:#4C1D95;">${safeName}</span>`;

  return L.divIcon({
    className: 'flipzo-avatar-pin',
    html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;width:68px;height:74px;">
      <span style="margin-bottom:3px;padding:2px 8px;border-radius:9999px;background:${badgeBg};color:#FFFFFF;font-weight:800;font-size:10px;line-height:1.25;box-shadow:0 3px 8px rgba(15,23,42,0.28);white-space:nowrap;">${safeBadge}</span>
      <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
        <div style="display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:9999px;background:#EDE9FE;border:3px solid ${ringBg};box-shadow:0 4px 12px rgba(15,23,42,0.28);overflow:hidden;">
          ${avatarInner}
        </div>
        <div style="width:0;height:0;margin-top:-2px;border-left:7px solid transparent;border-right:7px solid transparent;border-top:9px solid ${ringBg};"></div>
      </div>
    </div>`,
    iconSize: [68, 74],
    iconAnchor: [34, 72],
  });
}

function MapControllerBridge({
  center,
  mapRef,
}: {
  center: [number, number];
  mapRef: React.MutableRefObject<L.Map | null>;
}) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    return () => {
      if (mapRef.current === map) {
        mapRef.current = null;
      }
    };
  }, [map, mapRef]);
  useEffect(() => {
    map.setView(center, map.getZoom(), { animate: true });
  }, [center, map]);
  return null;
}

function MapClickSelector({
  onSelectLocation,
}: {
  onSelectLocation?: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (onSelectLocation) {
        onSelectLocation(e.latlng.lat, e.latlng.lng);
      }
    },
  });
  return null;
}

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
const GOOGLE_MAPS_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
const HAS_REAL_GOOGLE_MAPS_KEY = GOOGLE_MAPS_KEY.startsWith('AIza');

export function NearbyMap({
  center,
  radiusKm,
  candidates = [],
  nearbyPeers = [],
  routeCoordinates,
  scanning = false,
  selectedRequestId,
  selectedPeerId,
  onSelectCandidate,
  onSelectPeer,
  onSelectLocation,
  onRequestCurrentLocation,
  areaLabel,
  locating = false,
  locationHint,
  defaultLayer = 'street',
  heightClass = 'h-72 sm:h-96',
}: {
  center: [number, number]; // [lat, lng]
  radiusKm: number;
  candidates?: CandidateMatch[];
  nearbyPeers?: NearbyOnlinePeer[];
  routeCoordinates?: Array<[number, number]>;
  scanning?: boolean;
  selectedRequestId?: string | null;
  selectedPeerId?: string | null;
  onSelectCandidate?: (candidate: CandidateMatch) => void;
  onSelectPeer?: (peer: NearbyOnlinePeer) => void;
  onSelectLocation?: (lat: number, lng: number) => void;
  onRequestCurrentLocation?: () => void;
  areaLabel?: string;
  locating?: boolean;
  locationHint?: string;
  defaultLayer?: 'street' | 'satellite' | 'google';
  heightClass?: string;
}) {
  const [mapLayer, setMapLayer] = useState<'street' | 'satellite' | 'google'>(defaultLayer);
  const [expanded, setExpanded] = useState(false);
  const [googleZoomOffset, setGoogleZoomOffset] = useState(0);
  const [googleLoaded, setGoogleLoaded] = useState(false);
  const [googleTimedOut, setGoogleTimedOut] = useState(false);
  const leafletMapRef = useRef<L.Map | null>(null);
  const userIcon = createBlueDotIcon();
  const selectedCand = candidates.find((c) => c.requestId === selectedRequestId);
  const selectedPeer = nearbyPeers.find((p) => p.user.id === selectedPeerId);
  const activeTargetCoords = selectedCand
    ? selectedCand.approximateLocation
    : selectedPeer?.approximateLocation;
  const totalNearbyCount = candidates.length + nearbyPeers.length;
  const zoomLevel = radiusKm <= 2 ? 14 : radiusKm <= 5 ? 13 : 12;
  const googleEmbedZoom = Math.min(20, Math.max(10, zoomLevel + 1 + googleZoomOffset));

  const googleEmbedSrc = activeTargetCoords
    ? `https://maps.google.com/maps?saddr=${center[0]},${center[1]}&daddr=${activeTargetCoords[1]},${activeTargetCoords[0]}&hl=en&output=embed`
    : `https://maps.google.com/maps?ll=${center[0]},${center[1]}&q=${center[0]},${center[1]}&z=${googleEmbedZoom}&hl=en&output=embed`;

  useEffect(() => {
    if (mapLayer !== 'google' || HAS_REAL_GOOGLE_MAPS_KEY) {
      setGoogleLoaded(false);
      setGoogleTimedOut(false);
      return;
    }
    setGoogleLoaded(false);
    setGoogleTimedOut(false);
    const t = setTimeout(() => setGoogleTimedOut(true), 6000);
    return () => clearTimeout(t);
  }, [mapLayer, googleEmbedSrc]);

  const googleExternalUrl = activeTargetCoords
    ? `https://www.google.com/maps/dir/?api=1&origin=${center[0]},${center[1]}&destination=${activeTargetCoords[1]},${activeTargetCoords[0]}&travelmode=walking`
    : `https://www.google.com/maps/search/?api=1&query=${center[0]},${center[1]}`;

  // Rapido/Uber clean pastel street tiles using configured Mapbox token (with OSM fallback)
  const activeTileUrl =
    mapLayer === 'satellite'
      ? MAPBOX_TOKEN
        ? `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : MAPBOX_TOKEN
        ? `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${MAPBOX_TOKEN}`
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  return (
    <div
      className={
        expanded
          ? 'fixed inset-3 z-[900] flex flex-col overflow-hidden rounded-3xl border border-electric-200 bg-white shadow-2xl sm:inset-6'
          : 'relative overflow-hidden rounded-[1.75rem] border border-electric-100 bg-slate-100 shadow-card'
      }
    >
      <div className={`relative ${expanded ? 'flex-1 min-h-[65vh]' : heightClass}`}>
        {!(HAS_REAL_GOOGLE_MAPS_KEY && mapLayer === 'google') && (
          <>
            {/* Top-Center Live Users Floating Pill matching Reference Screen */}
            <div className="pointer-events-none absolute left-1/2 top-3 z-[500] -translate-x-1/2">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3.5 py-1.5 text-xs font-extrabold text-navy-900 shadow-md backdrop-blur whitespace-nowrap">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>
                  Live &bull; {totalNearbyCount} nearby {totalNearbyCount === 1 ? 'user' : 'users'}
                </span>
              </div>
            </div>

            {/* Top-Right Expand Button */}
            <div className="absolute right-3 top-3 z-[500]">
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                aria-label={expanded ? 'Exit full screen map' : 'Expand map full screen'}
                title={expanded ? 'Exit full screen' : 'Full screen map'}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-navy-900 shadow-md backdrop-blur hover:bg-electric-50 hover:text-electric-700"
              >
                {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>

            {/* Right-Side Stacked +, -, Locate Controls matching Reference Screen */}
            <div className="absolute right-3 top-1/2 z-[500] flex -translate-y-1/2 flex-col gap-2">
              <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white/95 shadow-lg backdrop-blur">
                <button
                  type="button"
                  onClick={() => {
                    if (mapLayer === 'google') setGoogleZoomOffset((z) => Math.min(5, z + 1));
                    else leafletMapRef.current?.zoomIn();
                  }}
                  aria-label="Zoom in map"
                  className="flex h-9 w-9 items-center justify-center text-base font-extrabold text-navy-900 hover:bg-slate-100"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (mapLayer === 'google') setGoogleZoomOffset((z) => Math.max(-4, z - 1));
                    else leafletMapRef.current?.zoomOut();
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
                  title="Center on my current location"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-electric-700 shadow-lg backdrop-blur transition hover:bg-electric-50 active:scale-95 disabled:opacity-70"
                >
                  <LocateFixed className={`h-4 w-4 ${locating ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </>
        )}

        {locationHint && (
          <div className="absolute left-3 right-14 top-12 z-[500] rounded-xl border border-amber-200 bg-amber-50/95 px-3 py-2 text-[11px] font-semibold text-amber-900 shadow-md backdrop-blur">
            {locationHint}
          </div>
        )}

        {/* Bottom Floating Layer Switcher Pills matching Screen 6 */}
        <div className="absolute bottom-3.5 left-1/2 z-[500] flex -translate-x-1/2 items-center gap-2">
          <button
            type="button"
            onClick={() => setMapLayer('street')}
            className={`inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-bold shadow-lg transition ${
              mapLayer === 'street'
                ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white'
                : 'bg-white/95 text-navy-900 hover:bg-electric-50'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            Radar
          </button>
          <button
            type="button"
            onClick={() => setMapLayer('satellite')}
            className={`inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-bold shadow-lg transition ${
              mapLayer === 'satellite'
                ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white'
                : 'bg-white/95 text-navy-900 hover:bg-electric-50'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Satellite
          </button>
          <button
            type="button"
            onClick={() => setMapLayer('google')}
            className={`inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-bold shadow-lg transition ${
              mapLayer === 'google'
                ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white'
                : 'bg-white/95 text-navy-900 hover:bg-electric-50'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Google
          </button>
        </div>

        {mapLayer === 'google' ? (
          HAS_REAL_GOOGLE_MAPS_KEY ? (
            <GoogleInteractiveMap
              apiKey={GOOGLE_MAPS_KEY}
              center={center}
              radiusKm={radiusKm}
              candidates={candidates}
              nearbyPeers={nearbyPeers}
              routeCoordinates={routeCoordinates}
              selectedRequestId={selectedRequestId}
              selectedPeerId={selectedPeerId}
              onSelectCandidate={onSelectCandidate}
              onSelectPeer={onSelectPeer}
              onSelectLocation={onSelectLocation}
              onRequestCurrentLocation={onRequestCurrentLocation}
              locating={locating}
              heightClass={expanded ? 'h-[65vh]' : heightClass}
            />
          ) : (
            <div className="relative h-full w-full bg-slate-100">
              <iframe
                key={googleEmbedSrc}
                title="FlipZo Google Maps Live View"
                src={googleEmbedSrc}
                onLoad={() => {
                  setGoogleLoaded(true);
                  setGoogleTimedOut(false);
                }}
                allow="geolocation *"
                className="h-full w-full border-0"
                referrerPolicy="no-referrer-when-downgrade"
                allowFullScreen
              />
              {areaLabel && (
                <div className="pointer-events-none absolute left-3 top-3 z-[450] max-w-[44%] truncate rounded-full border border-slate-200/90 bg-white/95 px-3 py-1 text-[11px] font-bold text-navy-900 shadow-md backdrop-blur">
                  {areaLabel}
                </div>
              )}
              {googleTimedOut && !googleLoaded && (
                <div className="pointer-events-auto absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-[11px] shadow-md backdrop-blur">
                  <span className="font-medium text-slate-600">
                    Google Maps preview slow or blocked by browser?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMapLayer('satellite')}
                      className="rounded-lg bg-navy-900 px-2.5 py-1 font-bold text-white"
                    >
                      Use Satellite
                    </button>
                    <a
                      href={googleExternalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg bg-electric-600 px-2.5 py-1 font-bold text-white"
                    >
                      Open App
                    </a>
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          <>
            {scanning && totalNearbyCount === 0 && (
              <div className="pointer-events-none absolute inset-0 z-[400] flex items-center justify-center">
                <span className="h-28 w-28 animate-ping rounded-full bg-electric-500/20" />
              </div>
            )}
            <MapContainer
              center={center}
              zoom={zoomLevel}
              zoomControl={false}
              scrollWheelZoom={true}
              touchZoom={true}
              doubleClickZoom={true}
              className="h-full w-full"
            >
              <TileLayer
                key={`${mapLayer}-${Boolean(MAPBOX_TOKEN)}`}
                attribution={
                  MAPBOX_TOKEN
                    ? '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                    : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                }
                url={activeTileUrl}
                tileSize={256}
              />
              <MapControllerBridge center={center} mapRef={leafletMapRef} />
              {onSelectLocation && <MapClickSelector onSelectLocation={onSelectLocation} />}

          {/* Concentric Rapido/Uber Radar Rings */}
          <Circle
            center={center}
            radius={radiusKm * 1000}
            pathOptions={{
              color: '#3B82F6',
              fillColor: '#60A5FA',
              fillOpacity: 0.14,
              weight: 1.5,
            }}
          />
          <Circle
            center={center}
            radius={radiusKm * 620}
            pathOptions={{
              color: '#6366F1',
              fillColor: '#818CF8',
              fillOpacity: 0.14,
              weight: 1,
            }}
          />
          <Circle
            center={center}
            radius={radiusKm * 300}
            pathOptions={{
              color: '#6D28D9',
              fillColor: '#8B5CF6',
              fillOpacity: 0.16,
              weight: 1,
            }}
          />

          <Marker
            position={center}
            icon={userIcon}
            draggable={Boolean(onSelectLocation)}
            eventHandlers={
              onSelectLocation
                ? {
                    dragend: (e) => {
                      const latLng = e.target.getLatLng();
                      onSelectLocation(latLng.lat, latLng.lng);
                    },
                  }
                : undefined
            }
          >
            <Popup>
              <div className="text-xs font-semibold text-navy-900">
                You (0 km) · {areaLabel || `${radiusKm} km radar`}. Drag pin or tap map to adjust.
              </div>
            </Popup>
          </Marker>

          {(routeCoordinates && routeCoordinates.length >= 2) ? (
            <Polyline
              positions={routeCoordinates}
              pathOptions={{ color: '#6D28D9', weight: 4, opacity: 0.9 }}
            />
          ) : selectedCand ? (
            <Polyline
              positions={[
                center,
                [selectedCand.approximateLocation[1], selectedCand.approximateLocation[0]],
              ]}
              pathOptions={{ color: '#6D28D9', weight: 3, dashArray: '7 7' }}
            />
          ) : selectedPeer ? (
            <Polyline
              positions={[
                center,
                [selectedPeer.approximateLocation[1], selectedPeer.approximateLocation[0]],
              ]}
              pathOptions={{ color: '#6D28D9', weight: 3, dashArray: '7 7' }}
            />
          ) : null}

          {nearbyPeers.map((peer) => {
            const [lng, lat] = peer.approximateLocation;
            const liveKm = haversineDistanceKmClient(center[0], center[1], lat, lng);
            const isPeerSelected = selectedPeerId === peer.user.id;
            const peerIcon = createAvatarPeerPin({
              name: peer.user.name,
              avatarUrl: peer.user.profileImage,
              badgeText: formatDistancePill(liveKm),
              selected: isPeerSelected,
              accentColor: isPeerSelected ? '#7C3AED' : '#FFFFFF',
            });
            return (
              <Marker
                key={peer.user.id}
                position={[lat, lng]}
                icon={peerIcon}
                eventHandlers={{
                  click: () => onSelectPeer?.(peer),
                }}
              >
                <Popup>
                  <div className="min-w-[150px] space-y-1 text-xs">
                    <p className="font-bold text-navy-900">{peer.user.name}</p>
                    <p className="font-semibold text-emerald-600">Online Nearby</p>
                    <p className="text-slate-500">
                      {formatDistancePill(liveKm)} &bull; {estimateWalkingMinutes(liveKm)} min walk
                    </p>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {candidates.map((c) => {
            const [lng, lat] = c.approximateLocation;
            const liveKm = haversineDistanceKmClient(center[0], center[1], lat, lng);
            const isSelected = selectedRequestId === c.requestId;
            const icon = createAvatarPeerPin({
              name: c.user.name,
              avatarUrl: c.user.profileImage,
              badgeText: formatDistancePill(liveKm),
              selected: isSelected,
              accentColor: c.direction === 'CASH_TO_UPI' ? '#10B981' : '#FFFFFF',
            });

            return (
              <Marker
                key={c.requestId}
                position={[lat, lng]}
                icon={icon}
                eventHandlers={{
                  click: () => onSelectCandidate?.(c),
                }}
              >
                <Popup>
                  <div className="min-w-[160px] space-y-1 text-xs">
                    <p className="font-bold text-navy-900">{c.user.name}</p>
                    <p className="font-semibold text-electric-600">
                      {formatDirectionShort(c.direction)} &bull; {formatINR(c.agreedAmount)}
                    </p>
                    <p className="text-slate-500">
                      {formatDistancePill(liveKm)} away &bull; {estimateWalkingMinutes(liveKm)} min walk
                    </p>
                  </div>
                </Popup>
              </Marker>
            );
          })}
            </MapContainer>
          </>
        )}

      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-electric-100 bg-white px-4 py-2 text-[11px] text-slate-500">
        <span>
          {mapLayer === 'google'
            ? HAS_REAL_GOOGLE_MAPS_KEY
              ? 'Google Maps Live SDK active — tap any peer marker for real-time distance & actions.'
              : 'Google Maps view — shows your pin & route to selected peer. Switch to Radar to tap pins.'
            : 'Approximate neighborhood markers — exact coordinates stay private.'}
        </span>
        <div className="flex items-center gap-3 font-semibold">
          <a
            href={googleExternalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-bold text-electric-600 hover:text-electric-700"
          >
            <ExternalLink className="h-3 w-3" />
            Google Maps
          </a>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Has Cash
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-electric-600" /> Has UPI
          </span>
        </div>
      </div>
    </div>
  );
}
