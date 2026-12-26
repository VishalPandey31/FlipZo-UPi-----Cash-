import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { notifyMatchFoundState, triggerDispatchPopup } from '../components/LiveMatchPopupModal';
import { NativeMapCanvas, NativeMapMode } from '../components/NativeMapCanvas';
import { RapidoSearchingBar } from '../components/RapidoSearchingBar';
import { SelectedPeerSheet } from '../components/SelectedPeerSheet';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export function LiveMapScreen({
  route,
  navigation,
}: {
  route?: { params?: { focusActiveSearch?: boolean; preferredMode?: NativeMapMode; radiusKm?: number } };
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const isFocused = useIsFocused();
  const { user, refreshUser } = useAuth();
  const isOnline = Boolean(user?.isAvailable);
  const {
    coords: liveCoords,
    areaLabel: liveAreaLabel,
    locating,
    gpsError,
    refreshCurrentGps,
    setManualLocation,
  } = useLiveLocation();
  const { socket } = useSocket();
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialRouteKm =
    typeof route?.params?.radiusKm === 'number' && route.params.radiusKm >= 1
      ? Math.min(250, Math.round(route.params.radiusKm))
      : 5;
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [radiusKm, setRadiusKm] = useState<number>(initialRouteKm);
  const [customKmInput, setCustomKmInput] = useState<string>(String(initialRouteKm));
  const manualRadiusPickedRef = useRef(false);
  const [mapMode, setMapMode] = useState<NativeMapMode>(route?.params?.preferredMode || 'google');
  const [peers, setPeers] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [activeRequest, setActiveRequest] = useState<{
    id: string;
    amount: number;
    direction: string;
    searchRadiusKm?: number;
    areaLabel?: string;
    createdAt?: string;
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
  const [err, setErr] = useState('');

  const myCoords = liveCoords;
  const myCoordsRef = useRef(myCoords);
  myCoordsRef.current = myCoords;
  const lastRadarFetchRef = useRef(0);
  const areaName = liveAreaLabel;

  const fetchRadar = useCallback(async (lat?: number, lng?: number, radiusOverrideKm?: number, force = false) => {
    const now = Date.now();
    if (!force && radiusOverrideKm === undefined && now - lastRadarFetchRef.current < 1800) {
      return;
    }
    lastRadarFetchRef.current = now;
    if (!isOnline) {
      setPeers([]);
      setOnlinePeers([]);
      setActiveRequest(null);
      return;
    }
    try {
      const effectiveKm = radiusOverrideKm ?? radiusKm;
      const parts: string[] = [`radiusKm=${effectiveKm}`];
      if (lat !== undefined && lng !== undefined) {
        parts.push(`lat=${lat}`, `lng=${lng}`);
      }
      const q = `?${parts.join('&')}`;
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
      if (req?.searchRadiusKm && !manualRadiusPickedRef.current && req.searchRadiusKm > effectiveKm) {
        setRadiusKm(req.searchRadiusKm);
        setCustomKmInput(String(req.searchRadiusKm));
      }
      if (req && ((actRes?.data?.data?.candidates || []).length > 0 || bc.length > 0)) {
        notifyMatchFoundState(true);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [isOnline, radiusKm]);

  const updateMyPosition = useCallback(
    async (lat: number, lng: number, explicitLabel?: string) => {
      await setManualLocation(lat, lng, explicitLabel);
      await fetchRadar(lat, lng);
    },
    [fetchRadar, setManualLocation]
  );

  const recenterGps = useCallback(async () => {
    setErr('');
    const next = await refreshCurrentGps(true, true);
    if (next) {
      await fetchRadar(next.lat, next.lng);
    }
  }, [fetchRadar, refreshCurrentGps]);

  useFocusEffect(
    useCallback(() => {
      if (liveCoords) {
        void fetchRadar(liveCoords.lat, liveCoords.lng);
      } else {
        void refreshCurrentGps(true, false);
      }
    }, [fetchRadar, liveCoords, refreshCurrentGps])
  );

  useEffect(() => {
    if (typeof route?.params?.radiusKm === 'number' && route.params.radiusKm >= 1) {
      const clamped = Math.min(250, Math.round(route.params.radiusKm));
      setRadiusKm(clamped);
      setCustomKmInput(String(clamped));
    }
  }, [route?.params?.radiusKm]);

  useEffect(() => {
    if (!mapboxToken) {
      void api
        .get('/maps/tile-config')
        .then((res) => {
          const tok = res.data?.data?.mapboxToken as string | undefined;
          if (tok) setMapboxToken(tok);
        })
        .catch(() => undefined);
    }
  }, [mapboxToken]);

  // Real-time two-way Socket.IO radar + 20s sync (paused when tab unfocused)
  useEffect(() => {
    if (!socket || !isFocused) return;
    const onPeerMoved = () => {
      const c = myCoordsRef.current;
      void fetchRadar(c?.lat, c?.lng);
    };
    const onBroadcastClosed = (d: { requestId?: string }) => {
      if (d?.requestId) {
        setPeers((prev) => prev.filter((p) => p.requestId !== d.requestId));
        setSelected((prev) => (prev?.requestId === d.requestId ? null : prev));
      }
      onPeerMoved();
    };
    const onRadiusUpdated = (d: { searchRadiusKm?: number }) => {
      if (typeof d?.searchRadiusKm === 'number' && d.searchRadiusKm >= 1) {
        const nextKm = Math.min(250, Math.round(d.searchRadiusKm));
        manualRadiusPickedRef.current = true;
        setRadiusKm(nextKm);
        setCustomKmInput(String(nextKm));
        const c = myCoordsRef.current;
        void fetchRadar(c?.lat, c?.lng, nextKm, true);
      }
    };
    socket.on('peer:location_updated', onPeerMoved);
    socket.on('rapido:broadcast_request', onPeerMoved);
    socket.on('broadcast:offer_received', onPeerMoved);
    socket.on('broadcast:closed', onBroadcastClosed);
    socket.on('search:radius-updated', onRadiusUpdated);
    socket.on('nearby:compatible_request', onPeerMoved);
    socket.on('match:accepted', onPeerMoved);
    socket.on('request:expired', onPeerMoved);
    const heartbeat = setInterval(onPeerMoved, 20000);
    return () => {
      clearInterval(heartbeat);
      socket.off('peer:location_updated', onPeerMoved);
      socket.off('rapido:broadcast_request', onPeerMoved);
      socket.off('broadcast:offer_received', onPeerMoved);
      socket.off('broadcast:closed', onBroadcastClosed);
      socket.off('search:radius-updated', onRadiusUpdated);
      socket.off('nearby:compatible_request', onPeerMoved);
      socket.off('match:accepted', onPeerMoved);
      socket.off('request:expired', onPeerMoved);
    };
  }, [fetchRadar, isFocused, socket]);

  // Walking route polyline fetch whenever a peer pin is tapped (Rapido-style path)
  useEffect(() => {
    const coords = selected?.approximateLocation || selectedOnline?.approximateLocation;
    if (!myCoords || !Array.isArray(coords) || coords.length !== 2) {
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
  }, [myCoords, selected, selectedOnline]);

  const handlePlaceSearch = (text: string) => {
    setPlaceQuery(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (text.trim().length < 2) {
      setPlaceSuggestions([]);
      setSearchingPlaces(false);
      return;
    }
    setSearchingPlaces(true);
    searchDebounceRef.current = setTimeout(async () => {
      try {
        const q = encodeURIComponent(text.trim());
        const geo = myCoords ? `&lat=${myCoords.lat}&lng=${myCoords.lng}` : '';
        const res = await api.get(`/maps/search?q=${q}${geo}`);
        setPlaceSuggestions(res.data?.data?.places || []);
      } catch {
        setPlaceSuggestions([]);
      } finally {
        setSearchingPlaces(false);
      }
    }, 320);
  };

  const handleAccept = async (reqId: string, _openChat = false) => {
    setErr('');
    setBusyAction(true);
    try {
      const target = selected;
      const res = await api.post(`/requests/${reqId}/respond-broadcast`, {
        ...(myCoords ? { latitude: myCoords.lat, longitude: myCoords.lng } : {}),
        areaLabel: areaName,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const matchData = res.data.data.match as {
        id: string;
        distanceKm?: number;
        etaMinutes?: number;
      };
      setSelected(null);
      if (target) {
        triggerDispatchPopup({
          kind: 'OFFER_WAITING',
          matchId: matchData.id,
          requestId: reqId,
          peer: target.requester,
          direction: target.direction,
          amount: target.amount,
          distanceKm: matchData.distanceKm ?? target.distanceKm,
          etaMinutes: matchData.etaMinutes ?? target.etaMinutes,
          areaLabel: target.areaLabel,
        });
      }
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusyAction(false);
    }
  };

  const handleExpandRadius = async (nextKm: number) => {
    manualRadiusPickedRef.current = true;
    const clamped = Math.max(1, Math.min(250, Math.round(nextKm)));
    setRadiusKm(clamped);
    setCustomKmInput(String(clamped));
    if (activeRequest) {
      await api
        .patch(`/requests/${activeRequest.id}/radius`, { searchRadiusKm: clamped })
        .catch(() => undefined);
    }
    await fetchRadar(myCoords?.lat, myCoords?.lng, clamped);
  };

  const handleCancelActive = async () => {
    if (!activeRequest) return;
    await api.delete(`/requests/${activeRequest.id}`).catch(() => undefined);
    setActiveRequest(null);
    notifyMatchFoundState(false);
  };

  const visiblePeers = useMemo(
    () => peers.filter((p) => p.distanceKm <= radiusKm + 2),
    [peers, radiusKm]
  );
  const visibleOnlinePeers = useMemo(
    () => onlinePeers.filter((op) => op.distanceKm <= radiusKm + 2),
    [onlinePeers, radiusKm]
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>FlipZo Live Map</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {isOnline
              ? `${areaName} · ${visiblePeers.length} requests · ${visibleOnlinePeers.length} online`
              : `${areaName} · Offline (Searching Paused)`}
          </Text>
        </View>
        {!isOnline ? (
          <Pressable
            onPress={() => {
              void api
                .patch('/profile', { isAvailable: true })
                .then(() => refreshUser())
                .then(() => fetchRadar(myCoords?.lat, myCoords?.lng));
            }}
            style={[styles.gpsBtn, { backgroundColor: '#10B981' }]}
          >
            <Ionicons name="flash" size={14} color="#FFF" />
            <Text style={[styles.gpsText, { color: '#FFF' }]}>Go Online</Text>
          </Pressable>
        ) : (
          <Pressable onPress={recenterGps} style={styles.gpsBtn}>
            <Ionicons name="locate" size={16} color={Colors.primary} />
            <Text style={styles.gpsText}>GPS</Text>
          </Pressable>
        )}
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
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
          {[2, 5, 10, 25, 50, 100].map((r) => (
            <Pressable
              key={r}
              onPress={() => void handleExpandRadius(r)}
              style={[styles.radChip, radiusKm === r && styles.radChipActive]}
            >
              <Text style={[styles.radChipText, radiusKm === r && { color: '#FFF' }]}>{r} km</Text>
            </Pressable>
          ))}
          <View style={styles.customKmWrap}>
            <TextInput
              value={customKmInput}
              onChangeText={(txt) => setCustomKmInput(txt.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              placeholder="km"
              placeholderTextColor="#94A3B8"
              maxLength={3}
              style={styles.customKmInput}
            />
            <Pressable
              onPress={() => {
                const n = Number(customKmInput);
                if (Number.isFinite(n) && n >= 1) void handleExpandRadius(n);
              }}
              style={styles.customKmBtn}
            >
              <Text style={styles.customKmBtnText}>Go</Text>
            </Pressable>
          </View>
        </ScrollView>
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
            createdAt={activeRequest.createdAt}
            matchFound={visiblePeers.length > 0}
            nearbyCount={visiblePeers.length + visibleOnlinePeers.length}
            onFindCandidates={() => navigation.navigate('CreateRequest')}
            onExpandRadius={handleExpandRadius}
            onCancel={handleCancelActive}
          />
        </View>
      )}

      {err || gpsError ? <Text style={styles.errText}>{err || gpsError}</Text> : null}

      <View style={styles.mapWrap}>
        {!myCoords ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 }}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={{ fontSize: 13, fontWeight: '800', color: Colors.navy }}>
              {locating ? 'Locking your current GPS location...' : 'Enable GPS to load your live area map'}
            </Text>
            <Pressable
              onPress={() => void recenterGps()}
              style={{ backgroundColor: Colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 }}
            >
              <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '800' }}>Detect GPS Location</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            <NativeMapCanvas
              centerLat={myCoords.lat}
              centerLng={myCoords.lng}
              radiusKm={radiusKm}
              mode={mapMode}
              mapboxToken={mapboxToken}
              peers={isOnline ? visiblePeers : []}
              onlinePeers={isOnline ? visibleOnlinePeers : []}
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
              interactive={isFocused}
              scanning={isOnline && Boolean(activeRequest)}
              showRadarSweep={isOnline}
              offlinePaused={!isOnline}
              matchFound={isOnline && visiblePeers.length > 0}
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
                onPress={() => setMapMode('radar')}
                style={[styles.floatPill, (mapMode === 'radar' || mapMode === 'streets') && styles.floatPillActive]}
              >
                <Text
                  style={[
                    styles.floatPillText,
                    (mapMode === 'radar' || mapMode === 'streets') && { color: '#FFF' },
                  ]}
                >
                  Tactical Radar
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

      {myCoords && (selected || selectedOnline) ? (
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
                    myCoords?.lat ?? p.approximateLocation?.[1] ?? 0,
                    myCoords?.lng ?? p.approximateLocation?.[0] ?? 0,
                    p.approximateLocation?.[1] ?? myCoords?.lat ?? 0,
                    p.approximateLocation?.[0] ?? myCoords?.lng ?? 0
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
  customKmWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: 99,
    backgroundColor: '#F8FAFC',
    paddingLeft: 8,
    paddingRight: 2,
    paddingVertical: 2,
    gap: 4,
  },
  customKmInput: {
    width: 36,
    fontSize: 11,
    fontWeight: '800',
    color: Colors.navy,
    textAlign: 'center',
    paddingVertical: 2,
  },
  customKmBtn: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
  },
  customKmBtnText: { fontSize: 10, fontWeight: '900', color: Colors.primaryDark },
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
