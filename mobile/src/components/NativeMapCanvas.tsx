import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { resolveMediaUrl } from '../config/env';
import { Colors, formatDistanceCompact } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

const MapWebView = WebView as unknown as React.ComponentType<
  Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript?: (script: string) => void }> }
>;

export type NativeMapMode = 'google' | 'streets' | 'radar' | 'satellite';

export interface MapSpotMarker {
  lat: number;
  lng: number;
  label: string;
}

function getZoomForRadius(radiusKm: number): number {
  if (radiusKm <= 2) return 14;
  if (radiusKm <= 5) return 13;
  if (radiusKm <= 12) return 12;
  if (radiusKm <= 30) return 11;
  if (radiusKm <= 65) return 10;
  if (radiusKm <= 130) return 9;
  return 8;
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
  const shard = Math.abs(wrappedX + clampedY) % 4;
  if (mode === 'google') {
    return `https://mt${shard}.google.com/vt/lyrs=m&x=${wrappedX}&y=${clampedY}&z=${z}`;
  }
  if (mode === 'satellite') {
    return `https://mt${shard}.google.com/vt/lyrs=y&x=${wrappedX}&y=${clampedY}&z=${z}`;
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
    html, body, #map { width: 100%; height: 100%; background: #E2E8F0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.7; }
    .leaflet-tile-container img { image-rendering: auto; }
    .you-pin-wrap { position: relative; width: 92px; height: 58px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
    .you-badge { margin-bottom: 3px; background: #0F172A; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 99px; box-shadow: 0 2px 6px rgba(15,23,42,0.28); white-space: nowrap; }
    .you-dot-outer { position: relative; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; }
    .you-halo { position: absolute; width: 24px; height: 24px; border-radius: 50%; background: rgba(37,99,235,0.28); }
    .you-dot { width: 15px; height: 15px; border-radius: 50%; background: #2563EB; border: 3px solid #FFF; box-shadow: 0 2px 6px rgba(37,99,235,0.55); z-index: 2; }
    .peer-wrap { position: relative; width: 88px; height: 64px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
    .peer-pill { margin-bottom: 3px; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 99px; box-shadow: 0 2px 6px rgba(0,0,0,0.28); white-space: nowrap; }
    .peer-circle { width: 30px; height: 30px; border-radius: 50%; background: #EDE9FE; border: 3px solid #6D28D9; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 900; color: #4C1D95; box-shadow: 0 2px 8px rgba(0,0,0,0.25); }
    .spot-pill { background: #10B981; color: #FFF; font-size: 10px; font-weight: 800; padding: 4px 8px; border-radius: 10px; border: 2px solid #FFF; box-shadow: 0 3px 8px rgba(0,0,0,0.25); white-space: nowrap; }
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
      var map = L.map('map', {
        zoomControl: false,
        attributionControl: true,
        fadeAnimation: true,
        zoomAnimation: true,
        markerZoomAnimation: true
      }).setView([19.076, 72.8777], 13);
      var tileLayer = null;
      var overlays = L.layerGroup().addTo(map);
      var lastCenterKey = '';

      map.on('click', function (e) {
        post({ type: 'mapTap', lat: e.latlng.lat, lng: e.latlng.lng });
      });

      function createTileLayer(mode, tok) {
        var opts = {
          maxZoom: 19,
          tileSize: 256,
          keepBuffer: 2,
          updateWhenIdle: false,
          attribution: mode === 'google' || mode === 'satellite' ? 'Google Maps' : 'FlipZo Radar'
        };
        if (mode === 'satellite') {
          return L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', Object.assign({ subdomains: ['0', '1', '2', '3'] }, opts));
        }
        if (mode === 'google') {
          return L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', Object.assign({ subdomains: ['0', '1', '2', '3'] }, opts));
        }
        if (mode === 'radar') {
          var rUrl = tok
            ? 'https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=' + tok
            : 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png';
          return L.tileLayer(rUrl, opts);
        }
        if (tok) {
          return L.tileLayer('https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=' + tok, opts);
        }
        return L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', Object.assign({ subdomains: ['0', '1', '2', '3'] }, opts));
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
          document.getElementById('map').style.background = state.mode === 'radar' ? '#0F172A' : '#E2E8F0';
          tileLayer = createTileLayer(state.mode, state.mapboxToken).addTo(map);
          tileLayer.on('tileerror', function () {
            tileErrCount++;
            if (tileErrCount === 4 && tileLayer) {
              tileLayer.setUrl(
                state.mode === 'radar'
                  ? 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'
                  : 'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png'
              );
            }
          });
        }

        var zoom = state.radiusKm <= 2 ? 14 : state.radiusKm <= 5 ? 13 : state.radiusKm <= 12 ? 12 : state.radiusKm <= 30 ? 11 : state.radiusKm <= 65 ? 10 : state.radiusKm <= 130 ? 9 : 8;
        var nextCenterKey = state.centerLat.toFixed(4) + ',' + state.centerLng.toFixed(4) + ',' + zoom;
        if (lastCenterKey !== nextCenterKey) {
          lastCenterKey = nextCenterKey;
          map.setView([state.centerLat, state.centerLng], zoom, { animate: false });
        }

        overlays.clearLayers();

        var rMeters = Math.max(500, (state.radiusKm || 5) * 1000);
        [1, 0.55].forEach(function (f, i) {
          L.circle([state.centerLat, state.centerLng], {
            radius: rMeters * f,
            color: i === 1 ? '#6D28D9' : '#3B82F6',
            weight: i === 0 ? 1.5 : 1,
            fillColor: i === 1 ? '#8B5CF6' : '#60A5FA',
            fillOpacity: 0.11
          }).addTo(overlays);
        });

        var youIcon = L.divIcon({
          className: '',
          html: '<div class="you-pin-wrap"><div class="you-badge">You · 0 km</div><div class="you-dot-outer"><span class="you-halo"></span><span class="you-dot"></span></div></div>',
          iconSize: [92, 58],
          iconAnchor: [46, 46]
        });
        L.marker([state.centerLat, state.centerLng], { icon: youIcon, zIndexOffset: 900 }).addTo(overlays);

        if (Array.isArray(state.routeCoordinates) && state.routeCoordinates.length >= 2) {
          L.polyline(state.routeCoordinates, { color: '#6D28D9', weight: 4.5, opacity: 0.92 }).addTo(overlays);
        }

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
            iconSize: [88, 64],
            iconAnchor: [44, 60]
          });
          L.marker([state.peerLiveSpot.lat, state.peerLiveSpot.lng], { icon: liveIcon }).addTo(overlays);
          if (!state.routeCoordinates || state.routeCoordinates.length < 2) {
            L.polyline([[state.centerLat, state.centerLng], [state.peerLiveSpot.lat, state.peerLiveSpot.lng]], {
              color: '#6D28D9', weight: 3, dashArray: '6,6'
            }).addTo(overlays);
          }
        }

        (state.peers || []).forEach(function (p) {
          var lat = p.lat;
          var lng = p.lng;
          var isSel = state.selectedRequestId === p.requestId;
          var bg = isSel ? '#111827' : (p.direction === 'CASH_TO_UPI' ? '#059669' : '#6D28D9');
          var ring = isSel ? '#F59E0B' : bg;
          var initial = (p.name || 'U').charAt(0).toUpperCase();
          var avatarHtml = p.avatar
            ? '<img src="' + String(p.avatar).replace(/"/g, '&quot;') + '" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />'
            : initial;
          var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">₹' + Math.round(p.amount) + ' · ' + p.distText + '</div><div class="peer-circle" style="border-color:' + ring + ';overflow:hidden;">' + avatarHtml + '</div></div>';
          var icon = L.divIcon({ className: '', html: html, iconSize: [88, 64], iconAnchor: [44, 60] });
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

        (state.onlinePeers || []).forEach(function (op) {
          var isSel = state.selectedPeerId === op.userId;
          var initial = (op.name || 'P').charAt(0).toUpperCase();
          var bg = isSel ? '#111827' : '#4F46E5';
          var avatarHtml = op.avatar
            ? '<img src="' + String(op.avatar).replace(/"/g, '&quot;') + '" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />'
            : initial;
          var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">' + op.distText + '</div><div class="peer-circle" style="border-color:' + bg + ';overflow:hidden;">' + avatarHtml + '</div></div>';
          var icon = L.divIcon({ className: '', html: html, iconSize: [88, 64], iconAnchor: [44, 60] });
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
  scanning = false,
  matchFound = false,
  showRadarSweep = false,
  onRecenterPress,
  recenterBottomOffset = 14,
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
  scanning?: boolean;
  matchFound?: boolean;
  showRadarSweep?: boolean;
  onRecenterPress?: () => void;
  recenterBottomOffset?: number;
}) {
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: height || 420,
  });
  const [mapboxFailed, setMapboxFailed] = useState(false);
  const [webMapReady, setWebMapReady] = useState(false);
  const [webMapFailed, setWebMapFailed] = useState(false);
  const webViewRef = useRef<{ injectJavaScript?: (script: string) => void } | null>(null);
  const lastInjectedJsonRef = useRef<string>('');

  const pulseA = useRef(new Animated.Value(0)).current;
  const pulseB = useRef(new Animated.Value(0)).current;
  const blinkAnim = useRef(new Animated.Value(1)).current;
  const radarSpin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!scanning && !showRadarSweep) {
      radarSpin.setValue(0);
      return;
    }
    const spinLoop = Animated.loop(
      Animated.timing(radarSpin, {
        toValue: 1,
        duration: scanning ? 2200 : 4200,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    spinLoop.start();
    return () => spinLoop.stop();
  }, [radarSpin, scanning, showRadarSweep]);

  useEffect(() => {
    if (!scanning) {
      pulseA.setValue(0);
      pulseB.setValue(0);
      blinkAnim.setValue(1);
      return;
    }

    const waveLoop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pulseA, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pulseA, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.delay(900),
          Animated.timing(pulseB, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pulseB, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
      ])
    );

    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(blinkAnim, { toValue: 0.25, duration: 550, useNativeDriver: true }),
        Animated.timing(blinkAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
      ])
    );

    waveLoop.start();
    blinkLoop.start();
    return () => {
      waveLoop.stop();
      blinkLoop.stop();
    };
  }, [blinkAnim, pulseA, pulseB, scanning]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 40 && h > 40 && (Math.abs(w - stageSize.width) > 4 || Math.abs(h - stageSize.height) > 4)) {
      setStageSize({ width: w, height: h });
    }
  };

  const mapStateJson = useMemo(
    () =>
      JSON.stringify({
        centerLat: Number(centerLat.toFixed(5)),
        centerLng: Number(centerLng.toFixed(5)),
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
          avatar: resolveMediaUrl(p.requester.profileImage) || '',
          distText: formatDistanceCompact(p.distanceKm),
        })),
        onlinePeers: onlinePeers.map((op) => ({
          userId: op.user.id,
          lat: op.approximateLocation?.[1] ?? centerLat,
          lng: op.approximateLocation?.[0] ?? centerLng,
          name: op.user.verifiedLegalName || op.user.name,
          avatar: resolveMediaUrl(op.user.profileImage) || '',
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
    if (lastInjectedJsonRef.current === mapStateJson) return;
    lastInjectedJsonRef.current = mapStateJson;
    webViewRef.current?.injectJavaScript?.(`window.updateFlipZoMap && window.updateFlipZoMap(${mapStateJson}); true;`);
  }, [interactive, mapStateJson, webMapReady]);

  useEffect(() => {
    if (!interactive || webMapReady) return;
    const t = setTimeout(() => {
      if (!webMapReady) setWebMapFailed(true);
    }, 9000);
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
        lastInjectedJsonRef.current = mapStateJson;
        webViewRef.current?.injectJavaScript?.(`window.updateFlipZoMap && window.updateFlipZoMap(${mapStateJson}); true;`);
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
      // Ignore non-JSON messages
    }
  };

  const intZoom = getZoomForRadius(radiusKm);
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

  // Strictly square pixel tiles so map tiles NEVER crop horizontally or split into vertical strips
  const tilePx = Math.max(256, Math.ceil(Math.max(stageSize.width, stageSize.height) / 1.8));
  const gridLeft = Math.round(stageSize.width / 2 - (1 + fracX) * tilePx);
  const gridTop = Math.round(stageSize.height / 2 - (1 + fracY) * tilePx);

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
      onLayout={handleLayout}
      style={[
        styles.stage,
        mode === 'radar' && { backgroundColor: '#0F172A' },
        height ? { height } : { flex: 1 },
      ]}
    >
      {/* Pixel-aligned 1:1 square 3x3 XYZ / Mapbox layer */}
      {useMapbox ? (
        <Image
          key={staticMapUrl}
          source={{ uri: staticMapUrl }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          fadeDuration={0}
          onError={() => setMapboxFailed(true)}
        />
      ) : (
        <View
          style={{
            position: 'absolute',
            left: gridLeft,
            top: gridTop,
            width: tilePx * 3,
            height: tilePx * 3,
          }}
          pointerEvents="none"
        >
          {tiles.map((t) => (
            <Image
              key={t.key}
              source={{ uri: t.url }}
              style={{
                position: 'absolute',
                left: t.col * tilePx,
                top: t.row * tilePx,
                width: tilePx + 1,
                height: tilePx + 1,
              }}
              resizeMode="stretch"
              fadeDuration={0}
            />
          ))}
        </View>
      )}

      {/* Interactive Pan/Zoom WebView (only on full Map screen, never on Home ScrollView) */}
      {showInteractiveWebView && (
        <MapWebView
          ref={webViewRef}
          source={{ html: INTERACTIVE_MAP_HTML }}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'transparent', opacity: webMapReady ? 1 : 0.01 }]}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          androidLayerType="hardware"
          allowsFullscreenVideo={false}
          nestedScrollEnabled
          onMessage={handleWebMessage}
          onError={() => setWebMapFailed(true)}
        />
      )}

      {/* Blinkit-style Circular Sweeping Radar Scanner Badge at Top-Center */}
      {(scanning || showRadarSweep) && (
        <View pointerEvents="none" style={styles.topRadarCluster}>
          <View style={[styles.radarDish, scanning && styles.radarDishActive]}>
            <View style={styles.radarDishRing} />
            <Animated.View
              style={[
                styles.radarSweepArm,
                {
                  transform: [
                    {
                      rotate: radarSpin.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '360deg'],
                      }),
                    },
                  ],
                },
              ]}
            >
              <View style={styles.radarSweepBeam} />
            </Animated.View>
            <View style={styles.radarDishDot} />
          </View>
          {scanning ? (
            <View style={[styles.scanPillInline, matchFound && styles.scanPillFound]}>
              <Animated.View
                style={[
                  styles.scanDot,
                  { backgroundColor: matchFound || peers.length > 0 ? '#10B981' : '#F59E0B', opacity: blinkAnim },
                ]}
              />
              <Text style={[styles.scanText, matchFound && { color: '#065F46' }]}>
                {peers.length > 0
                  ? `Found ${peers.length} nearby user${peers.length > 1 ? 's' : ''} (${radiusKm} km)`
                  : `Finding nearby users (${radiusKm} km)...`}
              </Text>
            </View>
          ) : null}
        </View>
      )}

      {/* 60fps Native Radar Scanning Ripples */}
      {scanning && (
        <>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.radarRipple,
              matchFound && styles.radarRippleFound,
              {
                opacity: pulseA.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.75, 0.25, 0] }),
                transform: [
                  { scale: pulseA.interpolate({ inputRange: [0, 1], outputRange: [0.35, 2.25] }) },
                ],
              },
            ]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.radarRipple,
              matchFound && styles.radarRippleFound,
              {
                opacity: pulseB.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.75, 0.25, 0] }),
                transform: [
                  { scale: pulseB.interpolate({ inputRange: [0, 1], outputRange: [0.35, 2.25] }) },
                ],
              },
            ]}
          />
        </>
      )}

      {onRecenterPress ? (
        <Pressable
          onPress={onRecenterPress}
          style={[styles.recenterFab, { bottom: recenterBottomOffset }]}
        >
          <Ionicons name="locate" size={20} color="#0F172A" />
        </Pressable>
      ) : null}

      {/* Native Overlays (shown on Home radar preview or if WebView hasn't mounted yet) */}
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
            const dxPx = (pt.x - centerTile.x) * tilePx;
            const dyPx = (pt.y - centerTile.y) * tilePx;
            const leftPx = Math.max(24, Math.min(stageSize.width - 72, stageSize.width / 2 + dxPx - 36));
            const topPx = Math.max(16, Math.min(stageSize.height - 40, stageSize.height / 2 + dyPx - 14));
            const isSelected = selectedRequestId === p.requestId;
            const hasCash = p.direction === 'CASH_TO_UPI';

            return (
              <Pressable
                key={p.requestId}
                onPress={() => onSelectPeer?.(p)}
                style={[
                  styles.peerPin,
                  {
                    left: leftPx,
                    top: topPx,
                    backgroundColor: hasCash ? '#059669' : Colors.primary,
                    transform: [{ scale: isSelected ? 1.12 : 1 }],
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
  outerRing: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    borderWidth: 1.5,
    borderColor: 'rgba(109, 40, 217, 0.45)',
    backgroundColor: 'rgba(124, 58, 237, 0.08)',
  },
  innerRing: {
    position: 'absolute',
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 1.5,
    borderColor: 'rgba(59, 130, 246, 0.5)',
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
    backgroundColor: 'rgba(37, 99, 235, 0.26)',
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
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFF',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
  },
  peerPinText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  radarRipple: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 2.5,
    borderColor: 'rgba(109, 40, 217, 0.75)',
    backgroundColor: 'rgba(124, 58, 237, 0.14)',
  },
  radarRippleFound: {
    borderColor: 'rgba(16, 185, 129, 0.8)',
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
  },
  scanPill: {
    position: 'absolute',
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
  },
  scanPillFound: {
    backgroundColor: 'rgba(236, 253, 245, 0.96)',
    borderColor: '#6EE7B7',
  },
  scanDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  scanText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  topRadarCluster: {
    position: 'absolute',
    top: 12,
    alignItems: 'center',
    gap: 6,
  },
  radarDish: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderWidth: 2,
    borderColor: '#93C5FD',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#2563EB',
    shadowOpacity: 0.24,
    shadowRadius: 8,
  },
  radarDishActive: {
    borderColor: '#6D28D9',
    shadowColor: '#6D28D9',
  },
  radarDishRing: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.2,
    borderColor: 'rgba(37, 99, 235, 0.4)',
  },
  radarSweepArm: {
    position: 'absolute',
    width: 38,
    height: 38,
    alignItems: 'center',
  },
  radarSweepBeam: {
    width: 2.5,
    height: 18,
    borderRadius: 2,
    backgroundColor: '#2563EB',
    opacity: 0.85,
  },
  radarDishDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#2563EB',
  },
  scanPillInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 6,
  },
  recenterFab: {
    position: 'absolute',
    right: 14,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
});
