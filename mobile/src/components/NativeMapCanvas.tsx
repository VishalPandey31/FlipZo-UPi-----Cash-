import React, { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../theme/colors';
import { RapidoBroadcastItem } from '../types';

export type NativeMapMode = 'radar' | 'streets' | 'satellite';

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
  if (mode === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${clampedY}/${wrappedX}`;
  }
  if (mode === 'radar') {
    return `https://a.basemaps.cartocdn.com/dark_all/${z}/${wrappedX}/${clampedY}@2x.png`;
  }
  return `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${wrappedX}/${clampedY}@2x.png`;
}

export function NativeMapCanvas({
  centerLat,
  centerLng,
  radiusKm,
  mode,
  mapboxToken,
  peers,
  selectedRequestId,
  onSelectPeer,
  height,
}: {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  mode: NativeMapMode;
  mapboxToken?: string;
  peers: RapidoBroadcastItem[];
  selectedRequestId?: string | null;
  onSelectPeer?: (peer: RapidoBroadcastItem) => void;
  height?: number;
}) {
  const [mapboxFailed, setMapboxFailed] = useState(false);

  const intZoom = radiusKm <= 2 ? 14 : radiusKm <= 5 ? 13 : radiusKm <= 10 ? 12 : 11;
  const mapboxStyle =
    mode === 'satellite'
      ? 'satellite-streets-v12'
      : mode === 'radar'
        ? 'dark-v11'
        : 'streets-v12';

  const staticMapUrl = mapboxToken
    ? `https://api.mapbox.com/styles/v1/mapbox/${mapboxStyle}/static/${centerLng.toFixed(5)},${centerLat.toFixed(5)},${intZoom},0/680x560@2x?access_token=${mapboxToken}`
    : '';

  const centerTile = useMemo(
    () => latLngToTileFloat(centerLat, centerLng, intZoom),
    [centerLat, centerLng, intZoom]
  );

  const cx = Math.floor(centerTile.x);
  const cy = Math.floor(centerTile.y);
  // Shift the 3x3 tile grid so the exact user GPS sits at 50% / 50%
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

  return (
    <View
      style={[
        styles.stage,
        mode === 'radar' && { backgroundColor: '#0F172A' },
        height ? { height } : { flex: 1 },
      ]}
    >
      {/* Background Real Street / Radar / Satellite Map Layer */}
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

      {/* Concentric Radar Privacy Rings */}
      <View style={styles.outerRing} pointerEvents="none" />
      <View style={styles.innerRing} pointerEvents="none" />

      {/* Center User Location Dot */}
      <View style={styles.youPin} pointerEvents="none">
        <View style={styles.youHalo} />
        <View style={styles.youDot} />
        <Text style={styles.youLabel}>You</Text>
      </View>

      {/* Geographically Projected Nearby Peer Pins */}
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
            <Text style={styles.peerPinText}>₹{Math.round(p.amount)}</Text>
          </Pressable>
        );
      })}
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
    marginLeft: -26,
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
  peerPinText: { color: '#FFF', fontSize: 11, fontWeight: '900' },
});
