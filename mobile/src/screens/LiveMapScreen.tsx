import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { notifyMatchFoundState } from '../components/LiveMatchPopupModal';
import { NativeMapCanvas, NativeMapMode } from '../components/NativeMapCanvas';
import { RapidoSearchingBar } from '../components/RapidoSearchingBar';
import { SelectedPeerSheet } from '../components/SelectedPeerSheet';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export function LiveMapScreen({
  route,
  navigation,
}: {
  route?: { params?: { focusActiveSearch?: boolean; preferredMode?: NativeMapMode } };
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { user } = useAuth();
  const { socket } = useSocket();
  const [myCoords, setMyCoords] = useState<{ lat: number; lng: number }>(() => {
    const c = user?.currentLocation?.coordinates;
    if (c && c.length === 2 && (c[0] !== 0 || c[1] !== 0)) {
      return { lat: c[1], lng: c[0] };
    }
    return { lat: 19.076, lng: 72.8777 };
  });
  const [areaName, setAreaName] = useState(user?.currentAreaLabel || 'Detecting GPS...');
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [radiusKm, setRadiusKm] = useState<number>(5);
  const [mapMode, setMapMode] = useState<NativeMapMode>(route?.params?.preferredMode || 'google');
  const [peers, setPeers] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [activeRequest, setActiveRequest] = useState<{
    id: string;
    amount: number;
    direction: string;
    searchRadiusKm?: number;
    areaLabel?: string;
  } | null>(null);
  const [selected, setSelected] = useState<RapidoBroadcastItem | null>(null);
  const [selectedOnline, setSelectedOnline] = useState<NearbyOnlinePeer | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [routeSummary, setRouteSummary] = useState<{ distanceKm: number; durationMinutes: number } | null>(null);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const fetchRadar = useCallback(async (lat?: number, lng?: number) => {
    try {
      const q = lat !== undefined && lng !== undefined ? `?lat=${lat}&lng=${lng}` : '';
      const [bcRes, actRes] = await Promise.all([
        api.get(`/requests/nearby-broadcasts${q}`),
        api.get('/requests/active').catch(() => null),
      ]);
      const bc = (bcRes.data?.data?.broadcasts || []) as RapidoBroadcastItem[];
      const onlineFromBc = (bcRes.data?.data?.onlinePeers || []) as NearbyOnlinePeer[];
      const onlineFromAct = (actRes?.data?.data?.nearbyPeers || []) as NearbyOnlinePeer[];
      setPeers(bc);
      setOnlinePeers(onlineFromAct.length > 0 ? onlineFromAct : onlineFromBc);
      const req = actRes?.data?.data?.request || null;
      setActiveRequest(req);
      if (req && ((actRes?.data?.data?.candidates || []).length > 0 || bc.length > 0)) {
        notifyMatchFoundState(true);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      setLoading(false);
    }
  }, []);

  const updateMyPosition = useCallback(
    async (lat: number, lng: number, explicitLabel?: string) => {
      setMyCoords({ lat, lng });
      let resolved = explicitLabel;
      if (!resolved) {
        try {
          const rev = await api.get(`/maps/reverse?lat=${lat}&lng=${lng}`);
          resolved = (rev.data?.data?.areaLabel as string | undefined) || 'Live GPS Active';
        } catch {
          resolved = 'Live GPS Active';
        }
      }
      setAreaName(resolved);
      socket?.emit('location:update', { latitude: lat, longitude: lng, areaLabel: resolved });
      await api
        .post('/users/location', { latitude: lat, longitude: lng, areaLabel: resolved })
        .catch(() => undefined);
      await fetchRadar(lat, lng);
    },
    [fetchRadar, socket]
  );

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
      await updateMyPosition(pos.coords.latitude, pos.coords.longitude);
    } catch (e) {
      setErr(getApiErrorMessage(e));
      setLoading(false);
    }
  }, [updateMyPosition]);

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

  // Real-time two-way Socket.IO radar + 10s GPS broadcast
  useEffect(() => {
    if (!socket) return;
    const onPeerMoved = () => void fetchRadar(myCoords.lat, myCoords.lng);
    socket.on('peer:location_updated', onPeerMoved);
    socket.on('rapido:broadcast_request', onPeerMoved);
    socket.on('nearby:compatible_request', onPeerMoved);
    socket.on('match:accepted', onPeerMoved);
    socket.on('request:expired', onPeerMoved);
    const heartbeat = setInterval(() => {
      void fetchRadar(myCoords.lat, myCoords.lng);
      socket.emit('location:update', {
        latitude: myCoords.lat,
        longitude: myCoords.lng,
        areaLabel: areaName,
      });
    }, 10000);
    return () => {
      clearInterval(heartbeat);
      socket.off('peer:location_updated', onPeerMoved);
      socket.off('rapido:broadcast_request', onPeerMoved);
      socket.off('nearby:compatible_request', onPeerMoved);
      socket.off('match:accepted', onPeerMoved);
      socket.off('request:expired', onPeerMoved);
    };
  }, [areaName, fetchRadar, myCoords.lat, myCoords.lng, socket]);

  // Walking route polyline fetch whenever a peer pin is tapped (Rapido-style path)
  useEffect(() => {
    const coords = selected?.approximateLocation || selectedOnline?.approximateLocation;
    if (!Array.isArray(coords) || coords.length !== 2) {
      setRouteCoords([]);
      setRouteSummary(null);
      return;
    }
    let active = true;
    void api
      .get(
        `/maps/route?fromLat=${myCoords.lat}&fromLng=${myCoords.lng}&toLat=${coords[1]}&toLng=${coords[0]}&profile=walking`
      )
      .then((res) => {
        if (!active) return;
        const d = res.data?.data as {
          distanceKm?: number;
          durationMinutes?: number;
          routeCoordinates?: Array<[number, number]>;
        };
        setRouteCoords(d.routeCoordinates || []);
        if (typeof d.distanceKm === 'number' && typeof d.durationMinutes === 'number') {
          setRouteSummary({ distanceKm: d.distanceKm, durationMinutes: d.durationMinutes });
        }
      })
      .catch(() => {
        if (active) setRouteCoords([]);
      });
    return () => {
      active = false;
    };
  }, [myCoords.lat, myCoords.lng, selected, selectedOnline]);

  const handlePlaceSearch = async (text: string) => {
    setPlaceQuery(text);
    if (text.trim().length < 2) {
      setPlaceSuggestions([]);
      return;
    }
    setSearchingPlaces(true);
    try {
      const q = encodeURIComponent(text.trim());
      const res = await api.get(`/maps/search?q=${q}&lat=${myCoords.lat}&lng=${myCoords.lng}`);
      setPlaceSuggestions(res.data?.data?.places || []);
    } catch {
      setPlaceSuggestions([]);
    } finally {
      setSearchingPlaces(false);
    }
  };

  const handleAccept = async (reqId: string, openChat = false) => {
    setErr('');
    setBusyAction(true);
    try {
      const res = await api.post(`/requests/${reqId}/accept-broadcast`, {
        latitude: myCoords.lat,
        longitude: myCoords.lng,
        areaLabel: areaName,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigation.navigate('MatchRoom', {
        matchId: res.data.data.match.id,
        initialTab: openChat ? 'chat' : 'details',
      });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleExpandRadius = async (nextKm: number) => {
    setRadiusKm(nextKm);
    if (!activeRequest) return;
    await api.patch(`/requests/${activeRequest.id}/radius`, { searchRadiusKm: nextKm }).catch(() => undefined);
    await fetchRadar(myCoords.lat, myCoords.lng);
  };

  const handleCancelActive = async () => {
    if (!activeRequest) return;
    await api.delete(`/requests/${activeRequest.id}`).catch(() => undefined);
    setActiveRequest(null);
    notifyMatchFoundState(false);
  };

  const visiblePeers = peers.filter((p) => p.distanceKm <= radiusKm + 2);
  const visibleOnlinePeers = onlinePeers.filter((op) => op.distanceKm <= radiusKm + 2);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>FlipZo Live Map</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {areaName} · {visiblePeers.length} requests · {visibleOnlinePeers.length} online
          </Text>
        </View>
        <Pressable onPress={recenterGps} style={styles.gpsBtn}>
          <Ionicons name="locate" size={16} color={Colors.primary} />
          <Text style={styles.gpsText}>GPS</Text>
        </Pressable>
      </View>

      {/* Rapido Locality / Meetup Destination Search */}
      <View style={styles.searchWrap}>
        <View style={styles.searchInputWrap}>
          <Ionicons name="search" size={16} color={Colors.primary} />
          <TextInput
            value={placeQuery}
            onChangeText={handlePlaceSearch}
            placeholder="Search locality, metro station, mall (e.g. Vasai, Andheri)..."
            placeholderTextColor="#94A3B8"
            style={styles.searchInput}
          />
          {searchingPlaces ? (
            <ActivityIndicator size="small" color={Colors.primary} />
          ) : placeQuery ? (
            <Pressable onPress={() => { setPlaceQuery(''); setPlaceSuggestions([]); }}>
              <Ionicons name="close-circle" size={16} color="#94A3B8" />
            </Pressable>
          ) : null}
        </View>

        {placeSuggestions.length > 0 && (
          <View style={styles.suggestionsCard}>
            {placeSuggestions.slice(0, 4).map((p) => (
              <Pressable
                key={`${p.label}-${p.latitude}`}
                onPress={() => {
                  const shortName = p.placeName.split(',').slice(0, 2).join(',').trim() || p.label;
                  setPlaceQuery('');
                  setPlaceSuggestions([]);
                  void updateMyPosition(p.latitude, p.longitude, shortName);
                }}
                style={styles.suggestionRow}
              >
                <Ionicons name="location" size={15} color={Colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.sugTitle} numberOfLines={1}>{p.label}</Text>
                  <Text style={styles.sugSub} numberOfLines={1}>{p.placeName}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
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

      {activeRequest && (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <RapidoSearchingBar
            amount={activeRequest.amount}
            direction={activeRequest.direction}
            areaLabel={activeRequest.areaLabel || areaName}
            radiusKm={activeRequest.searchRadiusKm || radiusKm}
            matchFound={visiblePeers.length > 0}
            nearbyCount={visiblePeers.length + visibleOnlinePeers.length}
            onFindCandidates={() => navigation.navigate('CreateRequest')}
            onExpandRadius={handleExpandRadius}
            onCancel={handleCancelActive}
          />
        </View>
      )}

      {err ? <Text style={styles.errText}>{err}</Text> : null}

      <View style={styles.mapWrap}>
        {loading ? (
          <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 80 }} />
        ) : (
          <View style={{ flex: 1 }}>
            <NativeMapCanvas
              centerLat={myCoords.lat}
              centerLng={myCoords.lng}
              radiusKm={radiusKm}
              mode={mapMode}
              mapboxToken={mapboxToken}
              peers={visiblePeers}
              onlinePeers={visibleOnlinePeers}
              selectedRequestId={selected?.requestId}
              selectedPeerId={selectedOnline?.user.id}
              routeCoordinates={routeCoords}
              onSelectPeer={(p) => {
                setSelectedOnline(null);
                setSelected(p);
              }}
              onSelectOnlinePeer={(op) => {
                setSelected(null);
                setSelectedOnline(op);
              }}
              onSelectMapPoint={(lat, lng) => void updateMyPosition(lat, lng)}
              interactive
            />

            {/* Floating Live Route Badge */}
            {routeSummary && (selected || selectedOnline) ? (
              <View style={styles.routeOverlayBadge}>
                <Ionicons name="walk" size={14} color="#FFF" />
                <Text style={styles.routeOverlayText}>
                  {formatDistanceCompact(routeSummary.distanceKm)} · ~{routeSummary.durationMinutes} min away
                </Text>
              </View>
            ) : null}

            {/* In-App Mode Pills: Google | Radar | Satellite — stays 100% INSIDE FlipZo! */}
            <View style={styles.floatingModes}>
              <Pressable
                onPress={() => setMapMode('google')}
                style={[styles.floatPill, mapMode === 'google' && styles.floatPillActive]}
              >
                <Text style={[styles.floatPillText, mapMode === 'google' && { color: '#FFF' }]}>
                  Google Maps
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setMapMode(mapMode === 'radar' ? 'streets' : 'radar')}
                style={[styles.floatPill, (mapMode === 'radar' || mapMode === 'streets') && styles.floatPillActive]}
              >
                <Text
                  style={[
                    styles.floatPillText,
                    (mapMode === 'radar' || mapMode === 'streets') && { color: '#FFF' },
                  ]}
                >
                  {mapMode === 'radar' ? 'Radar Dark' : 'Radar'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setMapMode('satellite')}
                style={[styles.floatPill, mapMode === 'satellite' && styles.floatPillActive]}
              >
                <Text style={[styles.floatPillText, mapMode === 'satellite' && { color: '#FFF' }]}>
                  Satellite
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {selected || selectedOnline ? (
        <SelectedPeerSheet
          userLat={myCoords.lat}
          userLng={myCoords.lng}
          broadcast={selected}
          onlinePeer={selectedOnline}
          busy={busyAction}
          onClose={() => {
            setSelected(null);
            setSelectedOnline(null);
          }}
          onChat={() => {
            if (selected) void handleAccept(selected.requestId, true);
            else navigation.navigate('CreateRequest');
          }}
          onCall={() =>
            navigation.navigate('AiConcierge', {
              initialMode: 'CALL',
              initialPurpose: selected ? 'ACTIVE_MATCH_OTP' : 'NO_MATCH_FOUND',
              peerName: selected?.requester.name || selectedOnline?.user.name,
            })
          }
          onMatchAction={() => {
            if (selected) void handleAccept(selected.requestId, false);
            else navigation.navigate('CreateRequest');
          }}
        />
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
                <Text style={styles.nearbyTitle}>Nearby Users ({visiblePeers.length + visibleOnlinePeers.length})</Text>
                <Text style={styles.nearbySub}>Tap any pin on Google Map above or card below</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip}>
            {visiblePeers.length === 0 && visibleOnlinePeers.length === 0 ? (
              <View style={styles.emptyPill}>
                <Text style={styles.emptyText}>
                  No live peers within {radiusKm} km. Try expanding radius or tapping Find Match on Home.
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
                    <Pressable key={p.requestId} onPress={() => { setSelectedOnline(null); setSelected(p); }} style={styles.miniPeerCard}>
                      <Text style={styles.miniAmt}>{formatINR(p.amount)}</Text>
                      <Text style={styles.miniDir} numberOfLines={1}>
                        {p.requester.name} · {formatDistanceCompact(dist)}
                      </Text>
                    </Pressable>
                  );
                })}
                {visibleOnlinePeers.map((op) => (
                  <Pressable key={op.user.id} onPress={() => { setSelected(null); setSelectedOnline(op); }} style={styles.miniPeerCard}>
                    <Text style={styles.miniAmt}>Online</Text>
                    <Text style={styles.miniDir} numberOfLines={1}>
                      {op.user.name} · {formatDistanceCompact(op.distanceKm)}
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
  searchWrap: { backgroundColor: '#FFF', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, zIndex: 20 },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchInput: { flex: 1, fontSize: 12, fontWeight: '600', color: Colors.navy },
  suggestionsCard: {
    marginTop: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    backgroundColor: '#FFF',
    overflow: 'hidden',
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  sugTitle: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  sugSub: { fontSize: 10, color: Colors.textMuted },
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
  mapWrap: { flex: 1, padding: 10 },
  routeOverlayBadge: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.primaryDark,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    elevation: 4,
  },
  routeOverlayText: { color: '#FFF', fontSize: 11, fontWeight: '900' },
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
  miniDir: { fontSize: 11, fontWeight: '700', color: Colors.textMuted, maxWidth: 145 },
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
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingVertical: 9,
    borderRadius: 99,
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 4,
  },
  floatPillActive: { backgroundColor: Colors.primary },
  floatPillText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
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
