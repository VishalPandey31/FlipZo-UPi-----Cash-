import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { RapidoBroadcastItem } from '../types';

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
  const [peers, setPeers] = useState<RapidoBroadcastItem[]>([]);
  const [selected, setSelected] = useState<RapidoBroadcastItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const fetchRadar = useCallback(async (lat?: number, lng?: number) => {
    try {
      const q =
        lat !== undefined && lng !== undefined
          ? `?lat=${lat}&lng=${lng}`
          : '';
      const res = await api.get(`/requests/nearby-broadcasts${q}`);
      setPeers(res.data?.data?.broadcasts || []);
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
      await api.post('/users/location', { latitude: live.lat, longitude: live.lng, areaLabel: 'Live Map' });
      await fetchRadar(live.lat, live.lng);
    } catch (e) {
      setErr(getApiErrorMessage(e));
      setLoading(false);
    }
  }, [fetchRadar]);

  useEffect(() => {
    void recenterGps();
  }, [recenterGps]);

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
    try {
      const res = await api.post(`/requests/${reqId}/accept-broadcast`, {
        latitude: myCoords.lat,
        longitude: myCoords.lng,
      });
      navigation.navigate('MatchRoom', { matchId: res.data.data.match.id });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>Live Nearby Radar ({peers.length})</Text>
        <Pressable onPress={recenterGps} style={styles.gpsBtn}>
          <Ionicons name="locate" size={16} color={Colors.primary} />
          <Text style={styles.gpsText}>Recenter</Text>
        </Pressable>
      </View>

      {err ? <Text style={styles.errText}>{err}</Text> : null}

      <View style={styles.mapWrap}>
        {loading ? (
          <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 80 }} />
        ) : (
          <MapView
            style={StyleSheet.absoluteFill}
            showsUserLocation
            region={{
              latitude: myCoords.lat,
              longitude: myCoords.lng,
              latitudeDelta: 0.025,
              longitudeDelta: 0.025,
            }}
          >
            <Circle
              center={{ latitude: myCoords.lat, longitude: myCoords.lng }}
              radius={2000}
              strokeColor="rgba(109,40,217,0.45)"
              fillColor="rgba(109,40,217,0.08)"
            />
            {peers.map((p) => {
              const peerLat = p.approximateLocation?.[1] ?? myCoords.lat;
              const peerLng = p.approximateLocation?.[0] ?? myCoords.lng;
              const distKm = haversineKm(myCoords.lat, myCoords.lng, peerLat, peerLng);
              return (
                <Marker
                  key={p.requestId}
                  coordinate={{ latitude: peerLat, longitude: peerLng }}
                  title={`${p.requester.verifiedLegalName || p.requester.name} · ${formatINR(p.amount)}`}
                  description={`${formatDistanceCompact(distKm)} · ${p.direction}`}
                  pinColor={Colors.primary}
                  onPress={() => setSelected(p)}
                />
              );
            })}
          </MapView>
        )}
      </View>

      {selected && (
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
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, fontSize: 12, fontWeight: '700' },
  mapWrap: { flex: 1 },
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
});
