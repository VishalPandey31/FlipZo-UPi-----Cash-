import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { RapidoBroadcastItem } from '../types';

function projectPinOffset(
  centerLat: number,
  centerLng: number,
  peerLat: number,
  peerLng: number,
  radiusKm: number
): { leftPct: number; topPct: number } {
  const latDegPerKm = 1 / 110.574;
  const lngDegPerKm = 1 / (111.32 * Math.max(0.25, Math.cos((centerLat * Math.PI) / 180)));
  const dxKm = (peerLng - centerLng) / lngDegPerKm;
  const dyKm = (peerLat - centerLat) / latDegPerKm;
  const maxSpan = Math.max(1.5, radiusKm * 1.15);
  const clampedX = Math.max(-0.92, Math.min(0.92, dxKm / maxSpan));
  const clampedY = Math.max(-0.92, Math.min(0.92, dyKm / maxSpan));
  return {
    leftPct: 50 + clampedX * 42,
    topPct: 50 - clampedY * 42,
  };
}

export function LiveMapScreen({
  navigation,
}: {
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { socket } = useSocket();
  const [myCoords, setMyCoords] = useState<{ lat: number; lng: number }>({
    lat: 19.076,
    lng: 72.8777,
  });
  const [areaName, setAreaName] = useState('Detecting GPS...');
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [radiusKm, setRadiusKm] = useState<number>(5);
  const [mapStyle, setMapStyle] = useState<'streets-v12' | 'dark-v11' | 'satellite-streets-v12'>('streets-v12');
  const [mapMode, setMapMode] = useState<'radar' | 'satellite'>('radar');
  const [peers, setPeers] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeersCount, setOnlinePeersCount] = useState(0);
  const [selected, setSelected] = useState<RapidoBroadcastItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [mapImgFailed, setMapImgFailed] = useState(false);

  const fetchRadar = useCallback(async (lat?: number, lng?: number) => {
    try {
      const q =
        lat !== undefined && lng !== undefined
          ? `?lat=${lat}&lng=${lng}`
          : '';
      const [bcRes, actRes] = await Promise.all([
        api.get(`/requests/nearby-broadcasts${q}`),
        api.get('/requests/active').catch(() => null),
      ]);
      setPeers(bcRes.data?.data?.broadcasts || []);
      const online = actRes?.data?.data?.nearbyPeers || [];
      setOnlinePeersCount(Array.isArray(online) ? online.length : 0);
    } catch {
      // Ignore transient poll errors
    } finally {
      setLoading(false);
    }
  }, []);

  const recenterGps = useCallback(async () => {
    setErr('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setErr('Location permission required for live map radar.');
        setLoading(false);
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const live = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setMyCoords(live);
      setMapImgFailed(false);

      try {
        const rev = await api.get(`/maps/reverse?lat=${live.lat}&lng=${live.lng}`);
        const label = rev.data?.data?.areaLabel as string | undefined;
        if (label) setAreaName(label);
        await api.post('/users/location', {
          latitude: live.lat,
          longitude: live.lng,
          areaLabel: label || 'Live Radar',
        });
      } catch {
        setAreaName('Live GPS Active');
      }
      await fetchRadar(live.lat, live.lng);
    } catch (e) {
      setErr(getApiErrorMessage(e));
      setLoading(false);
    }
  }, [fetchRadar]);

  useEffect(() => {
    void recenterGps();
    if (!mapboxToken) {
      void api
        .get('/maps/tile-config')
        .then((res) => {
          const tok = res.data?.data?.mapboxToken as string | undefined;
          if (tok) setMapboxToken(tok);
        })
        .catch(() => undefined);
    }
  }, [mapboxToken, recenterGps]);

  useEffect(() => {
    if (!socket) return;
    const onPeerMoved = () => void fetchRadar(myCoords.lat, myCoords.lng);
    socket.on('peer:location_updated', onPeerMoved);
    socket.on('request:nearby_broadcast', onPeerMoved);
    return () => {
      socket.off('peer:location_updated', onPeerMoved);
      socket.off('request:nearby_broadcast', onPeerMoved);
    };
  }, [fetchRadar, myCoords.lat, myCoords.lng, socket]);

  const handleAccept = async (reqId: string) => {
    setErr('');
    try {
      const res = await api.post(`/requests/${reqId}/accept-broadcast`, {
        latitude: myCoords.lat,
        longitude: myCoords.lng,
        areaLabel: areaName,
      });
      navigation.navigate('MatchRoom', { matchId: res.data.data.match.id });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const zoom = radiusKm <= 2 ? 13.4 : radiusKm <= 5 ? 12.1 : 11.1;
  const staticMapUrl = mapboxToken
    ? `https://api.mapbox.com/styles/v1/mapbox/${mapStyle}/static/${myCoords.lng.toFixed(5)},${myCoords.lat.toFixed(5)},${zoom},0/680x560@2x?access_token=${mapboxToken}`
    : '';

  const visiblePeers = peers.filter((p) => p.distanceKm <= radiusKm + 2);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>Nearby Map</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {areaName} · {visiblePeers.length} requests · {onlinePeersCount} online
          </Text>
        </View>
        <Pressable onPress={recenterGps} style={styles.gpsBtn}>
          <Ionicons name="locate" size={16} color={Colors.primary} />
          <Text style={styles.gpsText}>GPS</Text>
        </Pressable>
      </View>

      <View style={styles.radiusBar}>
        {[2, 5, 10, 25].map((r) => (
          <Pressable
            key={r}
            onPress={() => setRadiusKm(r)}
            style={[styles.radChip, radiusKm === r && styles.radChipActive]}
          >
            <Text style={[styles.radChipText, radiusKm === r && { color: '#FFF' }]}>
              {r} km
            </Text>
          </Pressable>
        ))}
        <Pressable
          onPress={() => navigation.navigate('CreateRequest')}
          style={[styles.gmapBtn, { backgroundColor: Colors.primary }]}
        >
          <Ionicons name="add" size={14} color="#FFF" />
          <Text style={[styles.gmapText, { color: '#FFF' }]}>5-Step</Text>
        </Pressable>
      </View>

      {err ? <Text style={styles.errText}>{err}</Text> : null}

      <View style={styles.mapWrap}>
        {loading ? (
          <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 80 }} />
        ) : (
          <View style={styles.radarStage}>
            {staticMapUrl && !mapImgFailed ? (
              <Image
                source={{ uri: staticMapUrl }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
                onError={() => setMapImgFailed(true)}
              />
            ) : null}

            {/* Radar privacy concentric rings */}
            <View style={styles.outerRing} pointerEvents="none" />
            <View style={styles.innerRing} pointerEvents="none" />

            {/* User self dot */}
            <View style={styles.youPin} pointerEvents="none">
              <View style={styles.youDot} />
              <Text style={styles.youLabel}>You</Text>
            </View>

            {/* Interactive Peer Pins */}
            {visiblePeers.map((p) => {
              const peerLat = p.approximateLocation?.[1] ?? myCoords.lat;
              const peerLng = p.approximateLocation?.[0] ?? myCoords.lng;
              const pos = projectPinOffset(myCoords.lat, myCoords.lng, peerLat, peerLng, radiusKm);
              const isSelected = selected?.requestId === p.requestId;
              const hasCash = p.direction === 'CASH_TO_UPI';
              return (
                <Pressable
                  key={p.requestId}
                  onPress={() => setSelected(p)}
                  style={[
                    styles.peerPin,
                    {
                      left: `${pos.leftPct}%`,
                      top: `${pos.topPct}%`,
                      backgroundColor: hasCash ? '#059669' : Colors.primary,
                      transform: [{ scale: isSelected ? 1.15 : 1 }],
                    },
                  ]}
                >
                  <Text style={styles.peerPinText}>₹{Math.round(p.amount)}</Text>
                </Pressable>
              );
            })}

            {/* Floating Radar | Satellite | Google pills matching Screen 4 */}
            <View style={styles.floatingModes}>
              <Pressable
                onPress={() => {
                  const nextStyle = mapMode === 'radar' && mapStyle === 'streets-v12' ? 'dark-v11' : 'streets-v12';
                  setMapMode('radar');
                  setMapStyle(nextStyle);
                  setMapImgFailed(false);
                }}
                style={[styles.floatPill, mapMode === 'radar' && styles.floatPillActive]}
              >
                <Text style={[styles.floatPillText, mapMode === 'radar' && { color: '#FFF' }]}>Radar</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMapMode('satellite');
                  setMapStyle('satellite-streets-v12');
                  setMapImgFailed(false);
                }}
                style={[styles.floatPill, mapMode === 'satellite' && styles.floatPillActive]}
              >
                <Text style={[styles.floatPillText, mapMode === 'satellite' && { color: '#FFF' }]}>Satellite</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${myCoords.lat},${myCoords.lng}`)
                }
                style={styles.floatPill}
              >
                <Text style={styles.floatPillText}>Google</Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {selected ? (
        <View style={styles.bottomCard}>
          <View style={styles.bottomHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.peerName}>
                {selected.requester.verifiedLegalName || selected.requester.name}
              </Text>
              <Text style={styles.peerMeta}>
                {selected.direction === 'CASH_TO_UPI' ? 'Cash → UPI' : 'UPI → Cash'} ·{' '}
                {formatINR(selected.amount)} · {selected.distanceKm.toFixed(1)} km (~{selected.etaMinutes} min walk)
              </Text>
            </View>
            <Pressable onPress={() => setSelected(null)}>
              <Ionicons name="close-circle" size={24} color="#94A3B8" />
            </Pressable>
          </View>
          <Pressable onPress={() => handleAccept(selected.requestId)} style={styles.acceptBtn}>
            <Text style={styles.acceptText}>Accept Exchange Request</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.nearbySheet}>
          <Pressable onPress={() => navigation.navigate('CreateRequest')} style={styles.nearbySheetHead}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={styles.stackAvatars}>
                {['R', 'P', 'A'].map((ch, idx) => (
                  <View key={ch} style={[styles.stackDot, idx > 0 && { marginLeft: -8 }]}>
                    <Text style={styles.stackDotText}>{ch}</Text>
                  </View>
                ))}
              </View>
              <View>
                <Text style={styles.nearbyTitle}>Nearby Users</Text>
                <Text style={styles.nearbySub}>{onlinePeersCount || visiblePeers.length} active nearby</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip}>
          {visiblePeers.length === 0 ? (
            <View style={styles.emptyPill}>
              <Text style={styles.emptyText}>
                No live requests within {radiusKm} km. Try increasing radius or broadcast on Home.
              </Text>
            </View>
          ) : (
            visiblePeers.map((p) => {
              const dist = haversineKm(
                myCoords.lat,
                myCoords.lng,
                p.approximateLocation?.[1] ?? myCoords.lat,
                p.approximateLocation?.[0] ?? myCoords.lng
              );
              return (
                <Pressable key={p.requestId} onPress={() => setSelected(p)} style={styles.miniPeerCard}>
                  <Text style={styles.miniAmt}>{formatINR(p.amount)}</Text>
                  <Text style={styles.miniDir} numberOfLines={1}>
                    {p.requester.name} · {formatDistanceCompact(dist)}
                  </Text>
                </Pressable>
              );
            })
          )}
          </ScrollView>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  topTitle: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  topSub: { fontSize: 11, color: Colors.textMuted, marginTop: 1 },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 99,
  },
  gpsText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark },
  radiusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  radChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: '#F1F5F9',
  },
  radChipActive: { backgroundColor: Colors.primary },
  radChipText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  gmapBtn: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: Colors.primaryLight,
  },
  gmapText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, fontSize: 12, fontWeight: '700' },
  mapWrap: { flex: 1, padding: 12 },
  radarStage: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerRing: {
    position: 'absolute',
    width: 260,
    height: 260,
    borderRadius: 130,
    borderWidth: 1.5,
    borderColor: 'rgba(109, 40, 217, 0.45)',
    backgroundColor: 'rgba(124, 58, 237, 0.08)',
  },
  innerRing: {
    position: 'absolute',
    width: 136,
    height: 136,
    borderRadius: 68,
    borderWidth: 1.5,
    borderColor: 'rgba(109, 40, 217, 0.55)',
    backgroundColor: 'rgba(124, 58, 237, 0.10)',
  },
  youPin: {
    alignItems: 'center',
    justifyContent: 'center',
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
    paddingVertical: 2,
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
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
  peerPinText: { color: '#FFF', fontSize: 11, fontWeight: '900' },
  legend: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    flexDirection: 'row',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 10, fontWeight: '800', color: Colors.navy },
  strip: { maxHeight: 74, paddingHorizontal: 12, marginBottom: 10 },
  miniPeerCard: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    justifyContent: 'center',
  },
  miniAmt: { fontSize: 14, fontWeight: '900', color: Colors.primaryDark },
  miniDir: { fontSize: 11, fontWeight: '700', color: Colors.textMuted, maxWidth: 140 },
  emptyPill: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  emptyText: { fontSize: 11, fontWeight: '600', color: Colors.textMuted },
  bottomCard: {
    backgroundColor: '#FFF',
    padding: 16,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#EDE9FE',
    gap: 12,
  },
  bottomHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  peerName: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  peerMeta: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  acceptBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  acceptText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  floatingModes: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  floatPill: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingVertical: 9,
    borderRadius: 99,
    alignItems: 'center',
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
  },
  floatPillActive: { backgroundColor: Colors.primary },
  floatPillText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  nearbySheet: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: '#EDE9FE',
  },
  nearbySheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  stackAvatars: { flexDirection: 'row', alignItems: 'center' },
  stackDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.primary,
    borderWidth: 2,
    borderColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackDotText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  nearbyTitle: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  nearbySub: { fontSize: 11, fontWeight: '600', color: Colors.textMuted },
});
