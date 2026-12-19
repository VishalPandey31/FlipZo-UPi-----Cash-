import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeInteractiveMap } from '../components/NativeInteractiveMap';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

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
  const [peers, setPeers] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [selectedBroadcast, setSelectedBroadcast] = useState<RapidoBroadcastItem | null>(null);
  const [selectedOnline, setSelectedOnline] = useState<NearbyOnlinePeer | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [routeMeta, setRouteMeta] = useState<{ distanceKm: number; durationMinutes: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const fetchRadar = useCallback(async (lat?: number, lng?: number) => {
    try {
      const q = lat !== undefined && lng !== undefined ? `?lat=${lat}&lng=${lng}` : '';
      const [bcRes, actRes] = await Promise.all([
        api.get(`/requests/nearby-broadcasts${q}`),
        api.get('/requests/active').catch(() => null),
      ]);
      setPeers(bcRes.data?.data?.broadcasts || []);
      const online = actRes?.data?.data?.nearbyPeers || [];
      setOnlinePeers(Array.isArray(online) ? online : []);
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

  const loadRouteTo = async (toLat: number, toLng: number) => {
    try {
      const res = await api.get(
        `/maps/route?fromLat=${myCoords.lat}&fromLng=${myCoords.lng}&toLat=${toLat}&toLng=${toLng}&profile=walking`
      );
      const d = res.data?.data as {
        routeCoordinates?: Array<[number, number]>;
        distanceKm?: number;
        durationMinutes?: number;
      };
      setRouteCoords(d?.routeCoordinates || []);
      if (d?.distanceKm !== undefined && d?.durationMinutes !== undefined) {
        setRouteMeta({ distanceKm: d.distanceKm, durationMinutes: d.durationMinutes });
      }
    } catch {
      setRouteCoords([]);
      setRouteMeta(null);
    }
  };

  const selectBroadcastPin = (item: RapidoBroadcastItem) => {
    setSelectedOnline(null);
    setSelectedBroadcast(item);
    const lat = item.approximateLocation?.[1] ?? myCoords.lat;
    const lng = item.approximateLocation?.[0] ?? myCoords.lng;
    void loadRouteTo(lat, lng);
  };

  const selectOnlinePin = (peer: NearbyOnlinePeer) => {
    setSelectedBroadcast(null);
    setSelectedOnline(peer);
    const lat = peer.approximateLocation?.[1] ?? myCoords.lat;
    const lng = peer.approximateLocation?.[0] ?? myCoords.lng;
    void loadRouteTo(lat, lng);
  };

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

  const visiblePeers = peers.filter((p) => p.distanceKm <= radiusKm + 2);
  const visibleOnline = onlinePeers.filter((p) => p.distanceKm <= radiusKm + 2);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>Nearby Map</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {areaName} · {visiblePeers.length} requests · {visibleOnline.length} online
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
            <Text style={[styles.radChipText, radiusKm === r && { color: '#FFF' }]}>{r} km</Text>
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
          <NativeInteractiveMap
            center={myCoords}
            radiusKm={radiusKm}
            mapboxToken={mapboxToken}
            broadcasts={visiblePeers}
            onlinePeers={visibleOnline}
            routeCoordinates={routeCoords}
            selectedId={selectedBroadcast?.requestId || selectedOnline?.user.id || null}
            height={390}
            onSelectBroadcast={(id) => {
              const found = visiblePeers.find((p) => p.requestId === id);
              if (found) selectBroadcastPin(found);
            }}
            onSelectOnlinePeer={(uid) => {
              const found = visibleOnline.find((p) => p.user.id === uid);
              if (found) selectOnlinePin(found);
            }}
            onRecenterGps={recenterGps}
          />
        )}
      </View>

      {selectedBroadcast ? (
        <View style={styles.bottomCard}>
          <View style={styles.bottomHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.peerName}>
                {selectedBroadcast.requester.verifiedLegalName || selectedBroadcast.requester.name} ·{' '}
                {formatINR(selectedBroadcast.amount)}
              </Text>
              <Text style={styles.peerMeta}>
                {selectedBroadcast.direction === 'CASH_TO_UPI' ? 'Has Cash → Wants UPI' : 'Has UPI → Wants Cash'} ·{' '}
                {formatDistanceCompact(routeMeta?.distanceKm ?? selectedBroadcast.distanceKm)} (~
                {routeMeta?.durationMinutes ?? selectedBroadcast.etaMinutes} min walk) · ★{' '}
                {selectedBroadcast.requester.reputation?.score?.toFixed(1) || '5.0'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setSelectedBroadcast(null);
                setRouteCoords([]);
                setRouteMeta(null);
              }}
            >
              <Ionicons name="close-circle" size={24} color="#94A3B8" />
            </Pressable>
          </View>
          <Pressable onPress={() => handleAccept(selectedBroadcast.requestId)} style={styles.acceptBtn}>
            <Text style={styles.acceptText}>Accept Exchange Request</Text>
          </Pressable>
        </View>
      ) : selectedOnline ? (
        <View style={styles.bottomCard}>
          <View style={styles.bottomHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.peerName}>{selectedOnline.user.name} (Online Verified)</Text>
              <Text style={styles.peerMeta}>
                {formatDistanceCompact(routeMeta?.distanceKm ?? selectedOnline.distanceKm)} away · {selectedOnline.areaLabel} · ★{' '}
                {selectedOnline.user.reputation?.score?.toFixed(1) || '5.0'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setSelectedOnline(null);
                setRouteCoords([]);
                setRouteMeta(null);
              }}
            >
              <Ionicons name="close-circle" size={24} color="#94A3B8" />
            </Pressable>
          </View>
          <Pressable onPress={() => navigation.navigate('CreateRequest')} style={styles.acceptBtn}>
            <Text style={styles.acceptText}>Create Request to Match Nearby →</Text>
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
                <Text style={styles.nearbySub}>
                  {visiblePeers.length + visibleOnline.length} active within {radiusKm} km
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip}>
            {visiblePeers.length === 0 && visibleOnline.length === 0 ? (
              <View style={styles.emptyPill}>
                <Text style={styles.emptyText}>
                  No live peers within {radiusKm} km yet. Try expanding radius or tap 5-Step.
                </Text>
              </View>
            ) : (
              <>
                {visiblePeers.map((p) => {
                  const dist = haversineKm(
                    myCoords.lat,
                    myCoords.lng,
                    p.approximateLocation?.[1] ?? myCoords.lat,
                    p.approximateLocation?.[0] ?? myCoords.lng
                  );
                  return (
                    <Pressable key={p.requestId} onPress={() => selectBroadcastPin(p)} style={styles.miniPeerCard}>
                      <Text style={styles.miniAmt}>{formatINR(p.amount)}</Text>
                      <Text style={styles.miniDir} numberOfLines={1}>
                        {p.requester.name} · {formatDistanceCompact(dist)}
                      </Text>
                    </Pressable>
                  );
                })}
                {visibleOnline.map((o) => (
                  <Pressable key={o.user.id} onPress={() => selectOnlinePin(o)} style={styles.miniPeerCard}>
                    <Text style={[styles.miniAmt, { color: '#0284C7' }]}>Online</Text>
                    <Text style={styles.miniDir} numberOfLines={1}>
                      {o.user.name} · {formatDistanceCompact(o.distanceKm)}
                    </Text>
                  </Pressable>
                ))}
              </>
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
  topTitle: { fontSize: 17, fontWeight: '900', color: Colors.navy },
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
    paddingVertical: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  radChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 99, backgroundColor: '#F1F5F9' },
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
  },
  gmapText: { fontSize: 11, fontWeight: '800' },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, fontSize: 12, fontWeight: '700' },
  mapWrap: { flex: 1, padding: 10, justifyContent: 'center' },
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
  peerName: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  peerMeta: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  acceptBtn: { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  acceptText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
});
