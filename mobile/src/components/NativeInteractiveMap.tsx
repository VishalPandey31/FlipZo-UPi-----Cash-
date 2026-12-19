import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent, WebViewProps } from 'react-native-webview';
const NativeWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.RefObject<{ injectJavaScript: (script: string) => void } | null> }
>;
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { CandidateMatch, NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export interface MapPinBroadcast {
  requestId: string;
  name: string;
  amount: number;
  direction: 'CASH_TO_UPI' | 'UPI_TO_CASH';
  distanceKm: number;
  etaMinutes?: number;
  lat: number;
  lng: number;
  areaLabel?: string;
}

export interface MapPinOnlinePeer {
  userId: string;
  name: string;
  distanceKm: number;
  etaMinutes?: number;
  lat: number;
  lng: number;
  areaLabel?: string;
}

interface NativeInteractiveMapProps {
  center: { lat: number; lng: number };
  radiusKm: number;
  mapboxToken?: string;
  broadcasts?: RapidoBroadcastItem[];
  candidates?: CandidateMatch[];
  onlinePeers?: NearbyOnlinePeer[];
  routeCoordinates?: Array<[number, number]>; // [lng, lat]
  selectedId?: string | null;
  height?: number;
  onSelectBroadcast?: (requestId: string) => void;
  onSelectOnlinePeer?: (userId: string) => void;
  onRecenterGps?: () => void;
}

function buildLeafletHtml(params: {
  center: { lat: number; lng: number };
  radiusKm: number;
  mapboxToken: string;
  mode: 'radar' | 'satellite';
  broadcastPins: MapPinBroadcast[];
  onlinePins: MapPinOnlinePeer[];
  routeCoordinates: Array<[number, number]>;
  selectedId: string | null;
}): string {
  const { center, radiusKm, mapboxToken, mode, broadcastPins, onlinePins, routeCoordinates, selectedId } = params;
  const zoom = radiusKm <= 2 ? 14 : radiusKm <= 5 ? 13 : radiusKm <= 12 ? 12 : 11;

  const tileUrl =
    mode === 'satellite'
      ? mapboxToken
        ? `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${mapboxToken}`
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : mapboxToken
        ? `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${mapboxToken}`
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  const payload = JSON.stringify({
    center,
    zoom,
    radiusMeters: radiusKm * 1000,
    tileUrl,
    broadcastPins,
    onlinePins,
    routeLatLngs: routeCoordinates.map((c) => [c[1], c[0]]),
    selectedId,
  });

  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #EDE9FE; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  .leaflet-control-attribution { display: none !important; }
  @keyframes pulseRing { 0% { transform: scale(0.8); opacity: 0.75; } 100% { transform: scale(2.2); opacity: 0; } }
  .you-wrap { position: relative; width: 72px; height: 54px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
  .you-tag { background: #fff; color: #0F172A; font-weight: 800; font-size: 10px; padding: 2px 7px; border-radius: 99px; box-shadow: 0 2px 8px rgba(15,23,42,0.2); margin-bottom: 3px; white-space: nowrap; }
  .you-dot-wrap { position: relative; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; }
  .you-pulse { position: absolute; inset: 0; border-radius: 999px; background: rgba(37,99,235,0.45); animation: pulseRing 1.8s infinite; }
  .you-dot { position: relative; width: 14px; height: 14px; border-radius: 50%; background: #2563EB; border: 3px solid #fff; box-shadow: 0 2px 6px rgba(37,99,235,0.6); }
  .peer-pin { display: flex; flex-direction: column; align-items: center; }
  .peer-pill { color: #fff; font-weight: 800; font-size: 10px; padding: 3px 8px; border-radius: 99px; border: 2px solid #fff; box-shadow: 0 3px 8px rgba(0,0,0,0.28); white-space: nowrap; }
  .peer-arrow { width: 0; height: 0; border-left: 5px solid transparent; border-right: 5px solid transparent; margin-top: -1px; }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function() {
  var cfg = ${payload};
  var map = L.map('map', { zoomControl: false, attributionControl: false }).setView([cfg.center.lat, cfg.center.lng], cfg.zoom);
  L.tileLayer(cfg.tileUrl, { maxZoom: 19 }).addTo(map);

  L.circle([cfg.center.lat, cfg.center.lng], {
    radius: cfg.radiusMeters,
    color: '#7C3AED',
    weight: 1.5,
    fillColor: '#8B5CF6',
    fillOpacity: 0.11
  }).addTo(map);

  var youIcon = L.divIcon({
    className: '',
    html: '<div class="you-wrap"><div class="you-tag">You (0 km)</div><div class="you-dot-wrap"><div class="you-pulse"></div><div class="you-dot"></div></div></div>',
    iconSize: [72, 54],
    iconAnchor: [36, 44]
  });
  L.marker([cfg.center.lat, cfg.center.lng], { icon: youIcon, zIndexOffset: 500 }).addTo(map);

  if (cfg.routeLatLngs && cfg.routeLatLngs.length >= 2) {
    L.polyline(cfg.routeLatLngs, { color: '#6D28D9', weight: 4.5, opacity: 0.9, dashArray: '8, 6' }).addTo(map);
  }

  cfg.broadcastPins.forEach(function(p) {
    var sel = cfg.selectedId === p.requestId;
    var bg = sel ? '#1E1B4B' : (p.direction === 'CASH_TO_UPI' ? '#059669' : '#7C3AED');
    var distTxt = p.distanceKm < 1 ? Math.round(p.distanceKm * 1000) + 'm' : p.distanceKm.toFixed(1) + 'km';
    var icon = L.divIcon({
      className: '',
      html: '<div class="peer-pin"><div class="peer-pill" style="background:' + bg + ';">₹' + Math.round(p.amount) + ' · ' + distTxt + '</div><div class="peer-arrow" style="border-top:7px solid ' + bg + ';"></div></div>',
      iconSize: [96, 34],
      iconAnchor: [48, 32]
    });
    var m = L.marker([p.lat, p.lng], { icon: icon }).addTo(map);
    m.on('click', function() {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectBroadcast', id: p.requestId }));
      }
    });
  });

  cfg.onlinePins.forEach(function(p) {
    var sel = cfg.selectedId === p.userId;
    var bg = sel ? '#1E1B4B' : '#0EA5E9';
    var distTxt = p.distanceKm < 1 ? Math.round(p.distanceKm * 1000) + 'm' : p.distanceKm.toFixed(1) + 'km';
    var icon = L.divIcon({
      className: '',
      html: '<div class="peer-pin"><div class="peer-pill" style="background:' + bg + ';">' + (p.name || 'Peer').split(' ')[0] + ' · ' + distTxt + '</div><div class="peer-arrow" style="border-top:7px solid ' + bg + ';"></div></div>',
      iconSize: [100, 34],
      iconAnchor: [50, 32]
    });
    var m = L.marker([p.lat, p.lng], { icon: icon }).addTo(map);
    m.on('click', function() {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectOnline', id: p.userId }));
      }
    });
  });

  window.__flipzoZoom = function(delta) {
    map.setZoom(map.getZoom() + delta);
  };
  window.__flipzoRecenter = function(lat, lng) {
    map.setView([lat, lng], cfg.zoom, { animate: true });
  };
})();
</script>
</body>
</html>`;
}

export function NativeInteractiveMap({
  center,
  radiusKm,
  mapboxToken = '',
  broadcasts = [],
  candidates = [],
  onlinePeers = [],
  routeCoordinates = [],
  selectedId = null,
  height = 330,
  onSelectBroadcast,
  onSelectOnlinePeer,
  onRecenterGps,
}: NativeInteractiveMapProps) {
  const webRef = useRef<{ injectJavaScript: (script: string) => void } | null>(null);
  const [layer, setLayer] = useState<'radar' | 'satellite' | 'google'>('radar');
  const [googleBusy, setGoogleBusy] = useState(false);

  const broadcastPins = useMemo<MapPinBroadcast[]>(() => {
    const out: MapPinBroadcast[] = [];
    for (const b of broadcasts) {
      const lat = b.approximateLocation?.[1] ?? center.lat;
      const lng = b.approximateLocation?.[0] ?? center.lng;
      out.push({
        requestId: b.requestId,
        name: b.requester.verifiedLegalName || b.requester.name,
        amount: b.amount,
        direction: b.direction,
        distanceKm: b.distanceKm ?? haversineKm(center.lat, center.lng, lat, lng),
        etaMinutes: b.etaMinutes,
        lat,
        lng,
        areaLabel: b.areaLabel,
      });
    }
    for (const c of candidates) {
      if (out.some((x) => x.requestId === c.requestId)) continue;
      const lat = c.approximateLocation?.[1] ?? center.lat;
      const lng = c.approximateLocation?.[0] ?? center.lng;
      out.push({
        requestId: c.requestId,
        name: c.user.verifiedLegalName || c.user.name,
        amount: c.agreedAmount,
        direction: c.direction,
        distanceKm: c.distanceKm ?? haversineKm(center.lat, center.lng, lat, lng),
        etaMinutes: c.etaMinutes,
        lat,
        lng,
        areaLabel: c.areaLabel,
      });
    }
    return out;
  }, [broadcasts, candidates, center.lat, center.lng]);

  const onlinePins = useMemo<MapPinOnlinePeer[]>(
    () =>
      onlinePeers.map((p) => {
        const lat = p.approximateLocation?.[1] ?? center.lat;
        const lng = p.approximateLocation?.[0] ?? center.lng;
        return {
          userId: p.user.id,
          name: p.user.name,
          distanceKm: p.distanceKm ?? haversineKm(center.lat, center.lng, lat, lng),
          etaMinutes: p.etaMinutes,
          lat,
          lng,
          areaLabel: p.areaLabel,
        };
      }),
    [center.lat, center.lng, onlinePeers]
  );

  const selectedBroadcast = broadcastPins.find((p) => p.requestId === selectedId);
  const selectedOnline = onlinePins.find((p) => p.userId === selectedId);
  const targetPin = selectedBroadcast || selectedOnline;

  const googleEmbedUrl = targetPin
    ? `https://maps.google.com/maps?saddr=${center.lat},${center.lng}&daddr=${targetPin.lat},${targetPin.lng}&hl=en&output=embed`
    : `https://maps.google.com/maps?ll=${center.lat},${center.lng}&q=${center.lat},${center.lng}&z=${
        radiusKm <= 2 ? 15 : radiusKm <= 5 ? 14 : 13
      }&hl=en&output=embed`;

  const leafletHtml = useMemo(
    () =>
      buildLeafletHtml({
        center,
        radiusKm,
        mapboxToken,
        mode: layer === 'satellite' ? 'satellite' : 'radar',
        broadcastPins,
        onlinePins,
        routeCoordinates,
        selectedId,
      }),
    [broadcastPins, center, layer, mapboxToken, onlinePins, radiusKm, routeCoordinates, selectedId]
  );

  const totalLive = broadcastPins.length + onlinePins.length;

  const handleMessage = (ev: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(ev.nativeEvent.data) as { type?: string; id?: string };
      if (msg.type === 'selectBroadcast' && msg.id && onSelectBroadcast) {
        onSelectBroadcast(msg.id);
      } else if (msg.type === 'selectOnline' && msg.id && onSelectOnlinePeer) {
        onSelectOnlinePeer(msg.id);
      }
    } catch {
      // Ignore malformed WebView message
    }
  };

  return (
    <View style={[styles.wrap, { height }]}>
      {layer === 'google' ? (
        <NativeWebView
          source={{ uri: googleEmbedUrl }}
          style={StyleSheet.absoluteFill}
          javaScriptEnabled
          domStorageEnabled
          onLoadStart={() => setGoogleBusy(true)}
          onLoadEnd={() => setGoogleBusy(false)}
        />
      ) : (
        <NativeWebView
          ref={webRef}
          originWhitelist={['*']}
          source={{ html: leafletHtml }}
          style={StyleSheet.absoluteFill}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="compatibility"
          onMessage={handleMessage}
        />
      )}

      {layer === 'google' && googleBusy ? (
        <View style={styles.loaderPill}>
          <ActivityIndicator size="small" color={Colors.primary} />
          <Text style={styles.loaderText}>Loading in-app Google Maps...</Text>
        </View>
      ) : null}

      {/* Top Live Counter Pill */}
      <View style={styles.topLivePill} pointerEvents="none">
        <View style={styles.greenDot} />
        <Text style={styles.topLiveText}>
          Live · {totalLive} {totalLive === 1 ? 'nearby peer' : 'nearby peers'}
          {targetPin ? ` · ${formatDistanceCompact(targetPin.distanceKm)}` : ''}
        </Text>
      </View>

      {/* Right Zoom & GPS Controls (inside Radar/Satellite) */}
      <View style={styles.controlsCol}>
        {layer !== 'google' ? (
          <>
            <Pressable
              onPress={() => webRef.current?.injectJavaScript('window.__flipzoZoom && window.__flipzoZoom(1); true;')}
              style={styles.ctrlBtn}
            >
              <Text style={styles.ctrlTxt}>+</Text>
            </Pressable>
            <Pressable
              onPress={() => webRef.current?.injectJavaScript('window.__flipzoZoom && window.__flipzoZoom(-1); true;')}
              style={styles.ctrlBtn}
            >
              <Text style={styles.ctrlTxt}>−</Text>
            </Pressable>
          </>
        ) : null}
        {onRecenterGps ? (
          <Pressable
            onPress={() => {
              onRecenterGps();
              webRef.current?.injectJavaScript(
                `window.__flipzoRecenter && window.__flipzoRecenter(${center.lat}, ${center.lng}); true;`
              );
            }}
            style={styles.ctrlBtn}
          >
            <Ionicons name="locate" size={16} color={Colors.primary} />
          </Pressable>
        ) : null}
      </View>

      {/* Bottom Mode Switcher (Radar | Satellite | Google — all inside FlipZo!) */}
      <View style={styles.modeRow}>
        {(
          [
            { id: 'radar', label: 'Radar' },
            { id: 'satellite', label: 'Satellite' },
            { id: 'google', label: 'Google' },
          ] as const
        ).map((m) => (
          <Pressable
            key={m.id}
            onPress={() => setLayer(m.id)}
            style={[styles.modePill, layer === m.id && styles.modePillActive]}
          >
            <Text style={[styles.modeText, layer === m.id && { color: '#FFF' }]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>

      {targetPin && 'amount' in targetPin ? (
        <View style={styles.routeTag} pointerEvents="none">
          <Text style={styles.routeTagText}>
            {targetPin.name.split(' ')[0]} · {formatINR(targetPin.amount)} ·{' '}
            {formatDistanceCompact(targetPin.distanceKm)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    backgroundColor: '#EDE9FE',
    position: 'relative',
  },
  topLivePill: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    elevation: 3,
  },
  greenDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  topLiveText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  controlsCol: { position: 'absolute', right: 10, top: 48, gap: 6 },
  ctrlBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  ctrlTxt: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  modeRow: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingVertical: 8,
    borderRadius: 99,
    alignItems: 'center',
    elevation: 3,
  },
  modePillActive: { backgroundColor: Colors.primary },
  modeText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  loaderPill: {
    position: 'absolute',
    top: 46,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    elevation: 4,
  },
  loaderText: { fontSize: 11, fontWeight: '700', color: Colors.navy },
  routeTag: {
    position: 'absolute',
    left: 10,
    top: 46,
    backgroundColor: '#1E1B4B',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  routeTagText: { color: '#FFF', fontSize: 10, fontWeight: '800' },
});
