import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

const MapWebView = WebView as unknown as React.ComponentType<
  Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript?: (script: string) => void }> }
>;
import { Colors, formatDistanceCompact } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export type NativeMapMode = 'google' | 'streets' | 'radar' | 'satellite';

export interface MapSpotMarker {
  lat: number;
  lng: number;
  label: string;
}

function latLngToTileFloat(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lng + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function getTileUrl(mode: NativeMapMode, z: number, x: number, y: number): string {
  const max = Math.pow(2, z);
  const wrappedX = ((x % max) + max) % max;
  const clampedY = Math.max(0, Math.min(max - 1, y));
  if (mode === 'google') {
    return `https://mt1.google.com/vt/lyrs=m&x=${wrappedX}&y=${clampedY}&z=${z}`;
  }
  if (mode === 'satellite') {
    return `https://mt1.google.com/vt/lyrs=y&x=${wrappedX}&y=${clampedY}&z=${z}`;
  }
  if (mode === 'radar') {
    return `https://a.basemaps.cartocdn.com/dark_all/${z}/${wrappedX}/${clampedY}@2x.png`;
  }
  return `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${wrappedX}/${clampedY}@2x.png`;
}

const INTERACTIVE_MAP_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map { width: 100%; height: 100%; background: transparent; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.7; }
    @keyframes pulseRing {
      0% { transform: scale(0.75); opacity: 0.85; }
      100% { transform: scale(2.2); opacity: 0; }
    }
    .you-pin-wrap { position: relative; width: 92px; height: 64px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
    .you-badge { margin-bottom: 3px; background: #0F172A; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 99px; box-shadow: 0 3px 8px rgba(15,23,42,0.28); white-space: nowrap; }
    .you-dot-outer { position: relative; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; }
    .you-pulse { position: absolute; width: 24px; height: 24px; border-radius: 50%; background: rgba(37,99,235,0.38); animation: pulseRing 1.9s infinite ease-out; }
    .you-dot { width: 15px; height: 15px; border-radius: 50%; background: #2563EB; border: 3px solid #FFF; box-shadow: 0 2px 8px rgba(37,99,235,0.6); z-index: 2; }
    .peer-wrap { position: relative; width: 88px; height: 68px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
    .peer-pill { margin-bottom: 3px; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 99px; box-shadow: 0 3px 8px rgba(0,0,0,0.28); white-space: nowrap; }
    .peer-circle { width: 32px; height: 32px; border-radius: 50%; background: #EDE9FE; border: 3px solid #6D28D9; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 900; color: #4C1D95; box-shadow: 0 3px 10px rgba(0,0,0,0.25); }
    .spot-pill { background: #10B981; color: #FFF; font-size: 10px; font-weight: 800; padding: 4px 8px; border-radius: 10px; border: 2px solid #FFF; box-shadow: 0 4px 10px rgba(0,0,0,0.25); white-space: nowrap; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" onerror="this.onerror=null;this.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'"></script>
  <script>
    (function () {
      function post(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      }
      if (!window.L) {
        post({ type: 'leafletFailed' });
        return;
      }
      var map = L.map('map', { zoomControl: false, attributionControl: true }).setView([19.076, 72.8777], 13);
      var tileLayer = null;
      var overlays = L.layerGroup().addTo(map);
      var lastCenterKey = '';

      map.on('click', function (e) {
        post({ type: 'mapTap', lat: e.latlng.lat, lng: e.latlng.lng });
      });

      function getLayerUrl(mode, tok) {
        if (mode === 'satellite') {
          return 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
        }
        if (mode === 'google') {
          return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
        }
        if (mode === 'radar') {
          return tok
            ? 'https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=' + tok
            : 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png';
        }
        return tok
          ? 'https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=' + tok
          : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
      }

      var activeMode = '';
      var tileErrCount = 0;
      window.updateFlipZoMap = function (state) {
        if (!state) return;
        var modeKey = state.mode + '::' + (state.mapboxToken || '');
        if (activeMode !== modeKey) {
          activeMode = modeKey;
          tileErrCount = 0;
          if (tileLayer) map.removeLayer(tileLayer);
          tileLayer = L.tileLayer(getLayerUrl(state.mode, state.mapboxToken), {
            maxZoom: 19,
            tileSize: 256,
            attribution: state.mode === 'google' || state.mode === 'satellite' ? 'Google Maps' : 'FlipZo Radar'
          }).addTo(map);
          tileLayer.on('tileerror', function () {
            tileErrCount++;
            if (tileErrCount === 3 && tileLayer) {
              tileLayer.setUrl(
                state.mode === 'radar'
                  ? 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'
                  : 'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png'
              );
            }
          });
        }

        var zoom = state.radiusKm <= 2 ? 14 : state.radiusKm <= 5 ? 13 : state.radiusKm <= 10 ? 12 : 11;
        var nextCenterKey = state.centerLat.toFixed(4) + ',' + state.centerLng.toFixed(4) + ',' + zoom;
        if (lastCenterKey !== nextCenterKey) {
          lastCenterKey = nextCenterKey;
          map.setView([state.centerLat, state.centerLng], zoom, { animate: true });
        }

        overlays.clearLayers();

        // Concentric Rapido radar rings
        var rMeters = Math.max(500, (state.radiusKm || 5) * 1000);
        [1, 0.6, 0.3].forEach(function (f, i) {
          L.circle([state.centerLat, state.centerLng], {
            radius: rMeters * f,
            color: i === 2 ? '#6D28D9' : '#3B82F6',
            weight: i === 0 ? 1.5 : 1,
            fillColor: i === 2 ? '#8B5CF6' : '#60A5FA',
            fillOpacity: 0.12
          }).addTo(overlays);
        });

        // You marker
        var youIcon = L.divIcon({
          className: '',
          html: '<div class="you-pin-wrap"><div class="you-badge">You · 0 km</div><div class="you-dot-outer"><span class="you-pulse"></span><span class="you-dot"></span></div></div>',
          iconSize: [92, 64],
          iconAnchor: [46, 50]
        });
        L.marker([state.centerLat, state.centerLng], { icon: youIcon, zIndexOffset: 900 }).addTo(overlays);

        // Route polyline
        if (Array.isArray(state.routeCoordinates) && state.routeCoordinates.length >= 2) {
          L.polyline(state.routeCoordinates, { color: '#6D28D9', weight: 4.5, opacity: 0.92 }).addTo(overlays);
        }

        // Meetup or Peer Live Spot
        if (state.meetupSpot) {
          var spotIcon = L.divIcon({
            className: '',
            html: '<div class="spot-pill">📍 ' + String(state.meetupSpot.label || 'Meetup').slice(0, 22) + '</div>',
            iconSize: [140, 26],
            iconAnchor: [70, 13]
          });
          L.marker([state.meetupSpot.lat, state.meetupSpot.lng], { icon: spotIcon }).addTo(overlays);
        }
        if (state.peerLiveSpot) {
          var liveIcon = L.divIcon({
            className: '',
            html: '<div class="peer-wrap"><div class="peer-pill" style="background:#059669">' + String(state.peerLiveSpot.label || 'Peer Live') + '</div><div class="peer-circle" style="border-color:#059669">P</div></div>',
            iconSize: [88, 68],
            iconAnchor: [44, 64]
          });
          L.marker([state.peerLiveSpot.lat, state.peerLiveSpot.lng], { icon: liveIcon }).addTo(overlays);
          if (!state.routeCoordinates || state.routeCoordinates.length < 2) {
            L.polyline([[state.centerLat, state.centerLng], [state.peerLiveSpot.lat, state.peerLiveSpot.lng]], {
              color: '#6D28D9', weight: 3, dashArray: '6,6'
            }).addTo(overlays);
          }
        }

        // Nearby broadcast request peers
        (state.peers || []).forEach(function (p) {
          var lat = p.lat;
          var lng = p.lng;
          var isSel = state.selectedRequestId === p.requestId;
          var bg = isSel ? '#111827' : (p.direction === 'CASH_TO_UPI' ? '#059669' : '#6D28D9');
          var ring = isSel ? '#F59E0B' : bg;
          var initial = (p.name || 'U').charAt(0).toUpperCase();
          var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">₹' + Math.round(p.amount) + ' · ' + p.distText + '</div><div class="peer-circle" style="border-color:' + ring + '">' + initial + '</div></div>';
          var icon = L.divIcon({ className: '', html: html, iconSize: [88, 68], iconAnchor: [44, 64] });
          var m = L.marker([lat, lng], { icon: icon, zIndexOffset: isSel ? 850 : 500 }).addTo(overlays);
          m.on('click', function () {
            post({ type: 'selectBroadcast', requestId: p.requestId });
          });
          if (isSel && (!state.routeCoordinates || state.routeCoordinates.length < 2)) {
            L.polyline([[state.centerLat, state.centerLng], [lat, lng]], {
              color: '#6D28D9', weight: 3, dashArray: '6,6'
            }).addTo(overlays);
          }
        });

        // Online peers without active broadcast yet
        (state.onlinePeers || []).forEach(function (op) {
          var isSel = state.selectedPeerId === op.userId;
          var initial = (op.name || 'P').charAt(0).toUpperCase();
          var bg = isSel ? '#111827' : '#4F46E5';
          var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">' + op.distText + '</div><div class="peer-circle" style="border-color:' + bg + '">' + initial + '</div></div>';
          var icon = L.divIcon({ className: '', html: html, iconSize: [88, 68], iconAnchor: [44, 64] });
          var m = L.marker([op.lat, op.lng], { icon: icon, zIndexOffset: isSel ? 850 : 400 }).addTo(overlays);
          m.on('click', function () {
            post({ type: 'selectOnlinePeer', userId: op.userId });
          });
        });
      };

      post({ type: 'ready' });
    })();
  </script>
</body>
</html>`;

export function NativeMapCanvas({
  centerLat,
  centerLng,
  radiusKm,
  mode,
  mapboxToken,
  peers,
  onlinePeers = [],
  selectedRequestId,
  selectedPeerId,
  onSelectPeer,
  onSelectOnlinePeer,
  onSelectMapPoint,
  routeCoordinates,
  meetupSpot,
  peerLiveSpot,
  interactive = true,
  height,
}: {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  mode: NativeMapMode;
  mapboxToken?: string;
  peers: RapidoBroadcastItem[];
  onlinePeers?: NearbyOnlinePeer[];
  selectedRequestId?: string | null;
  selectedPeerId?: string | null;
  onSelectPeer?: (peer: RapidoBroadcastItem) => void;
  onSelectOnlinePeer?: (peer: NearbyOnlinePeer) => void;
  onSelectMapPoint?: (lat: number, lng: number) => void;
  routeCoordinates?: Array<[number, number]>;
  meetupSpot?: MapSpotMarker | null;
  peerLiveSpot?: MapSpotMarker | null;
  interactive?: boolean;
  height?: number;
}) {
  const [mapboxFailed, setMapboxFailed] = useState(false);
  const [webMapReady, setWebMapReady] = useState(false);
  const [webMapFailed, setWebMapFailed] = useState(false);
  const webViewRef = useRef<{ injectJavaScript?: (script: string) => void } | null>(null);

  const mapStatePayload = useMemo(
    () => ({
      centerLat,
      centerLng,
      radiusKm,
      mode,
      mapboxToken: mapboxToken || '',
      selectedRequestId: selectedRequestId || null,
      selectedPeerId: selectedPeerId || null,
      routeCoordinates: routeCoordinates || [],
      meetupSpot: meetupSpot || null,
      peerLiveSpot: peerLiveSpot || null,
      peers: peers.map((p) => ({
        requestId: p.requestId,
        lat: p.approximateLocation?.[1] ?? centerLat,
        lng: p.approximateLocation?.[0] ?? centerLng,
        amount: p.amount,
        direction: p.direction,
        name: p.requester.verifiedLegalName || p.requester.name,
        distText: formatDistanceCompact(p.distanceKm),
      })),
      onlinePeers: onlinePeers.map((op) => ({
        userId: op.user.id,
        lat: op.approximateLocation?.[1] ?? centerLat,
        lng: op.approximateLocation?.[0] ?? centerLng,
        name: op.user.verifiedLegalName || op.user.name,
        distText: formatDistanceCompact(op.distanceKm),
      })),
    }),
    [
      centerLat,
      centerLng,
      mapboxToken,
      meetupSpot,
      mode,
      onlinePeers,
      peerLiveSpot,
      peers,
      radiusKm,
      routeCoordinates,
      selectedPeerId,
      selectedRequestId,
    ]
  );

  useEffect(() => {
    if (!interactive || !webMapReady || !webViewRef.current) return;
    const js = `window.updateFlipZoMap && window.updateFlipZoMap(${JSON.stringify(mapStatePayload)}); true;`;
    webViewRef.current?.injectJavaScript?.(js);
  }, [interactive, mapStatePayload, webMapReady]);

  // If WebView Leaflet takes too long (e.g. offline CDN), seamlessly keep static native tile fallback visible
  useEffect(() => {
    if (!interactive || webMapReady) return;
    const t = setTimeout(() => {
      if (!webMapReady) setWebMapFailed(true);
    }, 3500);
    return () => clearTimeout(t);
  }, [interactive, webMapReady]);

  const handleWebMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        requestId?: string;
        userId?: string;
        lat?: number;
        lng?: number;
      };
      if (msg.type === 'ready') {
        setWebMapReady(true);
        setWebMapFailed(false);
        const js = `window.updateFlipZoMap && window.updateFlipZoMap(${JSON.stringify(mapStatePayload)}); true;`;
        webViewRef.current?.injectJavaScript?.(js);
      } else if (msg.type === 'leafletFailed') {
        setWebMapFailed(true);
      } else if (msg.type === 'selectBroadcast' && msg.requestId) {
        const hit = peers.find((p) => p.requestId === msg.requestId);
        if (hit) onSelectPeer?.(hit);
      } else if (msg.type === 'selectOnlinePeer' && msg.userId) {
        const hit = onlinePeers.find((op) => op.user.id === msg.userId);
        if (hit) onSelectOnlinePeer?.(hit);
      } else if (msg.type === 'mapTap' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        onSelectMapPoint?.(msg.lat, msg.lng);
      }
    } catch {
      // Ignore non-JSON console messages
    }
  };

  const intZoom = radiusKm <= 2 ? 14 : radiusKm <= 5 ? 13 : radiusKm <= 10 ? 12 : 11;
  const mapboxStyle =
    mode === 'satellite'
      ? 'satellite-streets-v12'
      : mode === 'radar'
        ? 'dark-v11'
        : 'streets-v12';

  const staticMapUrl =
    mapboxToken && mode !== 'google'
      ? `https://api.mapbox.com/styles/v1/mapbox/${mapboxStyle}/static/${centerLng.toFixed(5)},${centerLat.toFixed(5)},${intZoom},0/680x560@2x?access_token=${mapboxToken}`
      : '';

  const centerTile = useMemo(
    () => latLngToTileFloat(centerLat, centerLng, intZoom),
    [centerLat, centerLng, intZoom]
  );

  const cx = Math.floor(centerTile.x);
  const cy = Math.floor(centerTile.y);
  const fracX = centerTile.x - cx;
  const fracY = centerTile.y - cy;

  const tiles = useMemo(() => {
    const out: Array<{ key: string; url: string; col: number; row: number }> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        out.push({
          key: `${mode}-${intZoom}-${cx + dx}-${cy + dy}`,
          url: getTileUrl(mode, intZoom, cx + dx, cy + dy),
          col: dx + 1,
          row: dy + 1,
        });
      }
    }
    return out;
  }, [cx, cy, intZoom, mode]);

  const useMapbox = Boolean(staticMapUrl && !mapboxFailed);
  const showInteractiveWebView = interactive && !webMapFailed;

  return (
    <View
      style={[
        styles.stage,
        mode === 'radar' && { backgroundColor: '#0F172A' },
        height ? { height } : { flex: 1 },
      ]}
    >
      {/* Native 3x3 XYZ / Mapbox Layer underneath as instant zero-flash base & offline fallback */}
      {useMapbox ? (
        <Image
          key={staticMapUrl}
          source={{ uri: staticMapUrl }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setMapboxFailed(true)}
        />
      ) : (
        <View
          style={[
            styles.tileGridWrap,
            {
              transform: [
                { translateX: (0.5 - fracX) * 140 },
                { translateY: (0.5 - fracY) * 140 },
              ],
            },
          ]}
          pointerEvents="none"
        >
          {tiles.map((t) => (
            <Image
              key={t.key}
              source={{ uri: t.url }}
              style={[
                styles.tileImg,
                {
                  left: `${t.col * 33.3333}%`,
                  top: `${t.row * 33.3333}%`,
                },
              ]}
              resizeMode="cover"
            />
          ))}
        </View>
      )}

      {/* Interactive Pan/Zoom In-App Google Maps & Radar Layer */}
      {showInteractiveWebView && (
        <MapWebView
          ref={webViewRef}
          source={{ html: INTERACTIVE_MAP_HTML }}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'transparent', opacity: webMapReady ? 1 : 0.01 }]}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          nestedScrollEnabled
          onMessage={handleWebMessage}
          onError={() => setWebMapFailed(true)}
        />
      )}

      {/* Fallback Native Overlays only shown if Interactive WebView isn't ready yet */}
      {(!showInteractiveWebView || !webMapReady) && (
        <>
          <View style={styles.outerRing} pointerEvents="none" />
          <View style={styles.innerRing} pointerEvents="none" />
          <View style={styles.youPin} pointerEvents="none">
            <View style={styles.youHalo} />
            <View style={styles.youDot} />
            <Text style={styles.youLabel}>You · 0 km</Text>
          </View>
          {peers.map((p) => {
            const peerLat = p.approximateLocation?.[1] ?? centerLat;
            const peerLng = p.approximateLocation?.[0] ?? centerLng;
            const pt = latLngToTileFloat(peerLat, peerLng, intZoom);
            const dxTiles = pt.x - centerTile.x;
            const dyTiles = pt.y - centerTile.y;
            const spanTiles = useMapbox ? 2.1 : 2.6;
            const leftPct = Math.max(8, Math.min(92, 50 + (dxTiles / spanTiles) * 84));
            const topPct = Math.max(10, Math.min(86, 50 + (dyTiles / spanTiles) * 84));
            const isSelected = selectedRequestId === p.requestId;
            const hasCash = p.direction === 'CASH_TO_UPI';

            return (
              <Pressable
                key={p.requestId}
                onPress={() => onSelectPeer?.(p)}
                style={[
                  styles.peerPin,
                  {
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    backgroundColor: hasCash ? '#059669' : Colors.primary,
                    transform: [{ scale: isSelected ? 1.16 : 1 }],
                  },
                ]}
              >
                <Text style={styles.peerPinText}>
                  ₹{Math.round(p.amount)} · {formatDistanceCompact(p.distanceKm)}
                </Text>
              </Pressable>
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileGridWrap: {
    position: 'absolute',
    width: '150%',
    height: '150%',
  },
  tileImg: {
    position: 'absolute',
    width: '33.6%',
    height: '33.6%',
  },
  outerRing: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    borderWidth: 1.5,
    borderColor: 'rgba(109, 40, 217, 0.5)',
    backgroundColor: 'rgba(124, 58, 237, 0.08)',
  },
  innerRing: {
    position: 'absolute',
    width: 126,
    height: 126,
    borderRadius: 63,
    borderWidth: 1.5,
    borderColor: 'rgba(59, 130, 246, 0.55)',
    backgroundColor: 'rgba(59, 130, 246, 0.10)',
  },
  youPin: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  youHalo: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(37, 99, 235, 0.28)',
  },
  youDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#2563EB',
    borderWidth: 3,
    borderColor: '#FFF',
  },
  youLabel: {
    marginTop: 2,
    backgroundColor: '#1E1B4B',
    color: '#FFF',
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
  },
  peerPin: {
    position: 'absolute',
    marginLeft: -36,
    marginTop: -14,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFF',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  peerPinText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
});
