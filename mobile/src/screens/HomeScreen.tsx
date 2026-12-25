import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  notifyMatchFoundState,
  subscribeMatchFound,
  triggerDispatchPopup,
} from '../components/LiveMatchPopupModal';
import { NativeMapCanvas, NativeMapMode } from '../components/NativeMapCanvas';
import { RapidoSearchingBar } from '../components/RapidoSearchingBar';
import { MAPBOX_PUBLIC_TOKEN, resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { CandidateMatch, ExchangeDirection, NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export function HomeScreen({ navigation }: { navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void } }) {
  const isFocused = useIsFocused();
  const { user, refreshUser } = useAuth();
  const { coords, areaLabel: liveAreaLabel, locating, gpsError, refreshCurrentGps, setManualLocation } =
    useLiveLocation();
  const { socket, connected } = useSocket();

  const [direction, setDirection] = useState<ExchangeDirection>('CASH_TO_UPI');
  const [amount, setAmount] = useState('1000');
  const [radiusKm, setRadiusKm] = useState(3);
  const [customKmInput, setCustomKmInput] = useState('3');
  const [areaLabel, setAreaLabel] = useState(liveAreaLabel || 'Detecting GPS...');
  const manualLabelEditedRef = useRef(false);
  const lastDashboardSyncRef = useRef(0);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [broadcasts, setBroadcasts] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [activeMatches, setActiveMatches] = useState<
    Array<{ id: string; agreedAmount: number; direction: string; status: string; counterparty: { name: string } }>
  >([]);
  const [recentExchanges, setRecentExchanges] = useState<
    Array<{ id: string; exchangeCode: string; agreedAmount: number; completionStatus: string; counterparty?: { name: string } | null }>
  >([]);
  const [incomingCount, setIncomingCount] = useState(0);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [nearbyCount, setNearbyCount] = useState(0);
  const [activeRequest, setActiveRequest] = useState<{
    id: string;
    amount: number;
    direction: string;
    searchRadiusKm?: number;
    areaLabel?: string;
    createdAt?: string;
  } | null>(null);
  const [matchFound, setMatchFound] = useState(false);
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [homeMapMode, setHomeMapMode] = useState<NativeMapMode>('google');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!manualLabelEditedRef.current && liveAreaLabel) {
      setAreaLabel(liveAreaLabel);
    }
  }, [liveAreaLabel]);

  const loadDashboardAndBroadcasts = useCallback(
    async (lat?: number, lng?: number, force = false, radiusOverrideKm?: number) => {
      const now = Date.now();
      if (!force && now - lastDashboardSyncRef.current < 3500) return;
      lastDashboardSyncRef.current = now;
      try {
        const useLat = lat ?? coords?.lat;
        const useLng = lng ?? coords?.lng;
        const effectiveKm = radiusOverrideKm ?? radiusKm;
        const qsParts: string[] = [`radiusKm=${effectiveKm}`];
        if (useLat !== undefined && useLng !== undefined) {
          qsParts.push(`lat=${useLat}`, `lng=${useLng}`);
        }
        const q = `?${qsParts.join('&')}`;
        const [dashRes, reqRes, bcRes] = await Promise.all([
          api.get('/users/dashboard'),
          api.get('/requests/active'),
          api.get(`/requests/nearby-broadcasts${q}`),
        ]);
        const dash = dashRes.data?.data || {};
        setActiveMatches(dash.activeMatches || []);
        setRecentExchanges(dash.recentExchanges || []);
        setIncomingCount(Number(dash.incomingInvitationsCount || 0));
        setUnreadAlerts(Number(dash.unreadNotificationsCount || 0));
        setNearbyCount(Number(dash.nearbyEligibleCount || 0));
        setActiveRequest(reqRes.data?.data?.request || null);
        const actPeers = (reqRes.data?.data?.nearbyPeers || []) as NearbyOnlinePeer[];
        const bcPeers = (bcRes.data?.data?.onlinePeers || []) as NearbyOnlinePeer[];
        setOnlinePeers(actPeers.length > 0 ? actPeers : bcPeers);
        setBroadcasts(bcRes.data?.data?.broadcasts || []);
        setErr('');
      } catch {
        // Ignore transient refresh failure
      }
    },
    [coords?.lat, coords?.lng, radiusKm]
  );

  useEffect(() => {
    const unsub = subscribeMatchFound(setMatchFound);
    return unsub;
  }, []);

  useEffect(() => {
    void loadDashboardAndBroadcasts();
  }, [loadDashboardAndBroadcasts]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboardAndBroadcasts();
    }, [loadDashboardAndBroadcasts])
  );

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

  useEffect(() => {
    if (!socket) return;
    const onAlert = () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      void loadDashboardAndBroadcasts();
    };
    socket.on('rapido:broadcast_request', onAlert);
    socket.on('nearby:compatible_request', onAlert);
    socket.on('peer:location_updated', onAlert);
    socket.on('match:invitation', onAlert);
    socket.on('match:accepted', onAlert);
    socket.on('match:rejected', onAlert);
    socket.on('match:cancelled', onAlert);
    socket.on('request:expired', onAlert);
    return () => {
      socket.off('rapido:broadcast_request', onAlert);
      socket.off('nearby:compatible_request', onAlert);
      socket.off('peer:location_updated', onAlert);
      socket.off('match:invitation', onAlert);
      socket.off('match:accepted', onAlert);
      socket.off('match:rejected', onAlert);
      socket.off('match:cancelled', onAlert);
      socket.off('request:expired', onAlert);
    };
  }, [loadDashboardAndBroadcasts, socket]);

  useEffect(() => {
    if (!isFocused) return;
    const timer = setInterval(() => {
      void loadDashboardAndBroadcasts();
    }, 20000);
    return () => clearInterval(timer);
  }, [isFocused, loadDashboardAndBroadcasts]);

  const toggleAvailability = async (val: boolean) => {
    try {
      await api.patch('/profile', { isAvailable: val });
      await refreshUser();
      await Haptics.selectionAsync();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleCreateRequest = async () => {
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const live = coords || (await refreshCurrentGps(false));
      if (!live) {
        setErr('Enable GPS location permission to broadcast your exchange request.');
        return;
      }
      const res = await api.post('/requests', {
        direction,
        amount: Number(amount),
        latitude: live.lat,
        longitude: live.lng,
        areaLabel: areaLabel.trim() || 'Live GPS Spot',
        searchRadiusKm: radiusKm,
      });
      const createdReq = res.data.data.request as {
        id: string;
        amount: number;
        direction: string;
        searchRadiusKm?: number;
        areaLabel?: string;
        createdAt?: string;
      };
      const candidates = (res.data.data.candidates || []) as CandidateMatch[];
      setActiveRequest(createdReq);
      setNearbyCount(candidates.length);
      if (candidates.length > 0) {
        const best = candidates[0];
        notifyMatchFoundState(true);
        setMatchFound(true);
        triggerDispatchPopup({
          kind: 'COMPATIBLE_MATCH',
          targetRequestId: best.requestId,
          requesterRequestId: createdReq.id,
          peer: best.user,
          direction: best.direction,
          amount: best.agreedAmount,
          distanceKm: best.distanceKm,
          etaMinutes: best.etaMinutes,
          matchScore: best.matchScore,
          areaLabel: best.areaLabel,
        });
        setMsg(`Match Found! ${best.user.name} (${best.distanceKm.toFixed(1)} km away) ready to review.`);
      } else {
        notifyMatchFoundState(false);
        setMatchFound(false);
        setMsg('Live request broadcasted! Pinging nearby verified peers...');
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigation.navigate('LiveMap', { focusActiveSearch: true, preferredMode: 'google', radiusKm });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleExpandRadiusHome = async (nextKm: number) => {
    const clamped = Math.max(1, Math.min(250, Math.round(nextKm)));
    setRadiusKm(clamped);
    setCustomKmInput(String(clamped));
    if (!activeRequest) {
      await loadDashboardAndBroadcasts(coords?.lat, coords?.lng, true, clamped);
      setMsg(`Search radius set to ${clamped} km!`);
      return;
    }
    try {
      await api.patch(`/requests/${activeRequest.id}/radius`, { searchRadiusKm: clamped });
      setActiveRequest({ ...activeRequest, searchRadiusKm: clamped });
      await loadDashboardAndBroadcasts(coords?.lat, coords?.lng, true, clamped);
      setMsg(`Search radius expanded to ${clamped} km!`);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleCancelRequest = async () => {
    if (!activeRequest) return;
    try {
      await api.delete(`/requests/${activeRequest.id}`);
      setActiveRequest(null);
      notifyMatchFoundState(false);
      setMatchFound(false);
      setMsg('Active searching request cancelled.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleAcceptBroadcast = async (requestId: string) => {
    setErr('');
    try {
      const live = coords || (await refreshCurrentGps(false));
      const res = await api.post(`/requests/${requestId}/accept-broadcast`, {
        ...(live ? { latitude: live.lat, longitude: live.lng } : {}),
        areaLabel: areaLabel.trim() || 'Meetup Area',
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const matchId = res.data.data.match.id as string;
      navigation.navigate('MatchRoom', { matchId });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const completedCount = user?.reputation?.completedExchanges ?? 0;
  const probationActive = Boolean(user?.verificationStatus?.identityVerified && completedCount < 3);
  const activeMatchId = activeMatches[0]?.id || null;
  const kycStepCount =
    (user?.verificationStatus?.phoneVerified ? 1 : 0) +
    (user?.verificationStatus?.emailVerified ? 1 : 0) +
    (user?.verificationStatus?.identityVerified ? 1 : 0);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Top Brand Bar matching Screen 2 */}
        <View style={styles.brandTopBar}>
          <Text style={styles.brandWordmark}>
            Flip<Text style={{ color: Colors.primary }}>Zo</Text>
          </Text>
          <View style={styles.availWrap}>
            <Pressable onPress={() => navigation.navigate('AiConcierge')} style={styles.iconBtn}>
              <Ionicons name="chatbubble-ellipses" size={18} color={Colors.primary} />
            </Pressable>
            <Pressable onPress={() => navigation.navigate('Notifications')} style={styles.iconBtn}>
              <Ionicons name="notifications" size={18} color={Colors.navy} />
              {unreadAlerts > 0 ? (
                <View style={styles.badgeDot}>
                  <Text style={styles.badgeDotText}>{unreadAlerts > 9 ? '9+' : unreadAlerts}</Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        </View>

        <View style={styles.headerRow}>
          <View style={styles.avatarWrap}>
            {resolveMediaUrl(user?.profileImage) ? (
              <Image source={{ uri: resolveMediaUrl(user?.profileImage)! }} style={styles.avatarImg} />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarInitial}>{(user?.name?.[0] || 'F').toUpperCase()}</Text>
              </View>
            )}
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.hi} numberOfLines={1}>
                Hi {user?.name?.split(' ')[0] || 'Peer'}! 👋
              </Text>
              <View style={styles.starPill}>
                <Ionicons name="star" size={11} color="#D97706" />
                <Text style={styles.starText}>{user?.reputation?.score?.toFixed(1) || '5.0'}</Text>
              </View>
            </View>
            <Text style={styles.socketStatus}>
              {connected
                ? `● Live Radar Active · ${nearbyCount || broadcasts.length} active nearby`
                : '● Syncing live radar...'}
            </Text>
          </View>
        </View>

        {/* Quick Shortcuts Grid matching Web Dashboard */}
        <View style={styles.quickGrid}>
          {[
            { label: '5-Step Create', icon: 'add-circle' as const, onPress: () => navigation.navigate('CreateRequest', { direction, amount: Number(amount) || 1000 }) },
            { label: `Incoming${incomingCount ? ` (${incomingCount})` : ''}`, icon: 'mail-unread' as const, onPress: () => navigation.navigate('Matches') },
            { label: 'Live Map', icon: 'map' as const, onPress: () => navigation.navigate('LiveMap') },
            { label: 'Safety First', icon: 'shield-checkmark' as const, onPress: () => navigation.navigate('SafetyHelp') },
          ].map((item) => (
            <Pressable key={item.label} onPress={item.onPress} style={styles.quickCell}>
              <Ionicons name={item.icon} size={18} color={Colors.primary} />
              <Text style={styles.quickCellLabel} numberOfLines={1}>{item.label}</Text>
            </Pressable>
          ))}
        </View>

        {kycStepCount < 3 && (
          <Pressable
            onPress={() => navigation.navigate('VerificationGate')}
            style={styles.probationBox}
          >
            <Ionicons name="shield-checkmark" size={16} color={Colors.primary} />
            <Text style={styles.probationText}>
              KYC Verification ({kycStepCount}/3 Done) · Tap to complete Email, Aadhaar/PAN &amp; Live Selfie →
            </Text>
          </Pressable>
        )}

        {probationActive && (
          <View style={styles.probationBox}>
            <Ionicons name="shield" size={16} color={Colors.primary} />
            <Text style={styles.probationText}>
              New Account Safety Cap: First 3 exchanges capped at ₹3,000 ({completedCount}/3 done).
            </Text>
          </View>
        )}

        {activeMatchId && (
          <Pressable
            onPress={() => navigation.navigate('MatchRoom', { matchId: activeMatchId })}
            style={styles.activeMatchBanner}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.activeBannerTitle}>Active Meetup in Progress</Text>
              <Text style={styles.activeBannerSub}>Tap to open Chat, OTP &amp; Face Verification</Text>
            </View>
            <Ionicons name="arrow-forward-circle" size={26} color="#FFF" />
          </Pressable>
        )}

        {err ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{err}</Text>
          </View>
        ) : null}
        {msg ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{msg}</Text>
          </View>
        ) : null}

        {/* Broadcast Request Builder (Quick Swap Studio) */}
        <View style={styles.studioCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.studioTitle}>Quick Swap Studio</Text>
            <Pressable
              onPress={() =>
                navigation.navigate('CreateRequest', {
                  direction,
                  amount: Number(amount) || 1000,
                })
              }
              style={styles.studioFullBtn}
            >
              <Text style={styles.studioFullText}>
                {activeRequest ? 'View Active Request →' : '5-Step Flow →'}
              </Text>
            </Pressable>
          </View>
          <View style={styles.dirRow}>
            {[
              { id: 'CASH_TO_UPI' as const, label: 'Give Cash → Get UPI' },
              { id: 'UPI_TO_CASH' as const, label: 'Pay UPI → Get Cash' },
            ].map((d) => (
              <Pressable
                key={d.id}
                onPress={() => setDirection(d.id)}
                style={[styles.studioDirPill, direction === d.id && styles.studioDirActive]}
              >
                <Text style={[styles.studioDirText, direction === d.id && { color: Colors.primaryDark }]}>
                  {d.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.studioLabel}>Amount (INR)</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {['500', '1000', '2000', '5000'].map((preset) => (
              <Pressable
                key={preset}
                onPress={() => setAmount(preset)}
                style={[
                  styles.studioPreset,
                  amount === preset && styles.studioPresetActive,
                ]}
              >
                <Text style={[styles.studioPresetText, amount === preset && { color: Colors.primaryDark }]}>
                  ₹{preset}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
            placeholder="1000"
            placeholderTextColor="#C4B5FD"
            style={styles.studioInput}
          />

          <Text style={styles.studioLabel}>Area Label &amp; Search Radius ({radiusKm} km · up to 250 km)</Text>
          <TextInput
            value={areaLabel}
            onChangeText={(txt) => {
              manualLabelEditedRef.current = true;
              setAreaLabel(txt);
              if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
              if (txt.trim().length >= 2) {
                searchDebounceRef.current = setTimeout(() => {
                  void api
                    .get(
                      `/maps/search?q=${encodeURIComponent(txt.trim())}${
                        coords ? `&lat=${coords.lat}&lng=${coords.lng}` : ''
                      }`
                    )
                    .then((res) => setPlaceSuggestions((res.data?.data?.places || []).slice(0, 3)))
                    .catch(() => setPlaceSuggestions([]));
                }, 320);
              } else {
                setPlaceSuggestions([]);
              }
            }}
            placeholder="e.g. Nalasopara / Vikhroli / Andheri"
            placeholderTextColor="#C4B5FD"
            style={styles.studioInput}
          />
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {[2, 5, 10, 25, 50, 100].map((r) => (
              <Pressable
                key={r}
                onPress={() => void handleExpandRadiusHome(r)}
                style={[
                  styles.studioRadPill,
                  { paddingVertical: 7 },
                  radiusKm === r && styles.studioPresetActive,
                ]}
              >
                <Text style={[styles.studioPresetText, radiusKm === r && { color: Colors.primaryDark }]}>
                  {r}km
                </Text>
              </Pressable>
            ))}
            <TextInput
              value={customKmInput}
              onChangeText={(txt) => setCustomKmInput(txt.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              placeholder="KM"
              placeholderTextColor="#C4B5FD"
              maxLength={3}
              style={[
                styles.studioInput,
                { width: 58, paddingVertical: 6, paddingHorizontal: 8, textAlign: 'center', fontSize: 12 },
              ]}
            />
            <Pressable
              onPress={() => {
                const n = Number(customKmInput);
                if (Number.isFinite(n) && n >= 1) {
                  void handleExpandRadiusHome(n);
                }
              }}
              style={[styles.studioRadPill, { paddingVertical: 7, backgroundColor: '#FFF' }]}
            >
              <Text style={[styles.studioPresetText, { color: Colors.primaryDark }]}>Set km</Text>
            </Pressable>
          </View>
          {placeSuggestions.length > 0 && (
            <View style={{ backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: 12, overflow: 'hidden' }}>
              {placeSuggestions.map((p) => (
                <Pressable
                  key={`${p.label}-${p.latitude}`}
                  onPress={() => {
                    manualLabelEditedRef.current = true;
                    setAreaLabel(p.label);
                    setPlaceSuggestions([]);
                    void setManualLocation(p.latitude, p.longitude, p.label);
                  }}
                  style={{ paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#EDE9FE' }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.navy }} numberOfLines={1}>
                    {p.label}
                  </Text>
                  <Text style={{ fontSize: 10, color: Colors.textMuted }} numberOfLines={1}>
                    {p.placeName}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {activeRequest ? (
            <RapidoSearchingBar
              amount={activeRequest.amount}
              direction={activeRequest.direction}
              areaLabel={activeRequest.areaLabel || areaLabel}
              radiusKm={activeRequest.searchRadiusKm || radiusKm}
              createdAt={activeRequest.createdAt}
              matchFound={matchFound}
              nearbyCount={nearbyCount}
              onFindCandidates={() => navigation.navigate('LiveMap', { focusActiveSearch: true, preferredMode: 'google', radiusKm: activeRequest.searchRadiusKm || radiusKm })}
              onExpandRadius={handleExpandRadiusHome}
              onCancel={handleCancelRequest}
            />
          ) : (
            <Pressable onPress={handleCreateRequest} disabled={busy} style={styles.studioCtaBtn}>
              {busy ? (
                <ActivityIndicator color={Colors.primaryDark} />
              ) : (
                <Text style={styles.studioCtaText}>Find Nearby Matches (Live Map) →</Text>
              )}
            </Pressable>
          )}
        </View>

        {/* Live Peer Radar Map Card right on HomeScreen (Auto-centers on current GPS location!) */}
        <View style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Live Peer Radar ({broadcasts.length} nearby)</Text>
              <Text style={styles.bcSub} numberOfLines={1}>
                {coords ? `${areaLabel} · within ${radiusKm} km` : 'Detecting your exact live GPS location...'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                manualLabelEditedRef.current = false;
                void refreshCurrentGps(true, true);
              }}
              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 99, backgroundColor: Colors.primarySoft, marginRight: 8 }}
            >
              <Ionicons name={locating ? 'sync' : 'locate'} size={15} color={Colors.primaryDark} />
            </Pressable>
            <Pressable onPress={() => navigation.navigate('LiveMap')}>
              <Text style={styles.mapLink}>Full Map →</Text>
            </Pressable>
          </View>

          {coords ? (
            <NativeMapCanvas
              centerLat={coords.lat}
              centerLng={coords.lng}
              radiusKm={radiusKm}
              mode={homeMapMode}
              mapboxToken={mapboxToken}
              peers={broadcasts}
              onlinePeers={onlinePeers}
              interactive={false}
              scanning={Boolean(activeRequest)}
              matchFound={matchFound}
              onSelectPeer={(p) =>
                triggerDispatchPopup({
                  kind: 'BROADCAST_REQUEST',
                  requestId: p.requestId,
                  peer: p.requester,
                  direction: p.direction,
                  amount: p.amount,
                  distanceKm: p.distanceKm,
                  etaMinutes: p.etaMinutes,
                  areaLabel: p.areaLabel,
                  note: p.note,
                })
              }
              onSelectMapPoint={(lat, lng) => {
                manualLabelEditedRef.current = true;
                void setManualLocation(lat, lng);
              }}
              height={230}
            />
          ) : (
            <View style={{ height: 230, borderRadius: 20, backgroundColor: '#F5F3FF', alignItems: 'center', justifyContent: 'center', padding: 16, gap: 8 }}>
              <ActivityIndicator size="large" color={Colors.primary} />
              <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.navy, textAlign: 'center' }}>
                {gpsError || 'Locking your live GPS location for maps...'}
              </Text>
              <Pressable
                onPress={() => void refreshCurrentGps(true, true)}
                style={{ backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 }}
              >
                <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '800' }}>Detect My Location Now</Text>
              </Pressable>
            </View>
          )}

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable
              onPress={() => setHomeMapMode('google')}
              style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, homeMapMode === 'google' && styles.radPillActive]}
            >
              <Text style={[styles.radText, homeMapMode === 'google' && { color: '#FFF' }]}>Google Maps</Text>
            </Pressable>
            <Pressable
              onPress={() => setHomeMapMode(homeMapMode === 'streets' ? 'radar' : 'streets')}
              style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, (homeMapMode === 'streets' || homeMapMode === 'radar') && styles.radPillActive]}
            >
              <Text style={[styles.radText, (homeMapMode === 'streets' || homeMapMode === 'radar') && { color: '#FFF' }]}>
                {homeMapMode === 'radar' ? 'Radar Dark' : 'Radar'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setHomeMapMode('satellite')}
              style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, homeMapMode === 'satellite' && styles.radPillActive]}
            >
              <Text style={[styles.radText, homeMapMode === 'satellite' && { color: '#FFF' }]}>Satellite</Text>
            </Pressable>
          </View>
        </View>

        {/* Online Toggle Row & Active Matches Summary Card matching Screen 2 */}
        <View style={styles.onlineCardRow}>
          <Text style={styles.onlineTitle}>Online</Text>
          <Switch
            value={Boolean(user?.isAvailable)}
            onValueChange={toggleAvailability}
            trackColor={{ false: '#CBD5E1', true: '#10B981' }}
            thumbColor="#FFFFFF"
          />
        </View>

        <Pressable onPress={() => navigation.navigate('Matches')} style={styles.activeCountCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={styles.onlineTitle}>Active Matches</Text>
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{activeMatches.length}</Text>
            </View>
          </View>
          <Text style={styles.mapLink}>View All ›</Text>
        </Pressable>

        {/* Nearby Live Broadcasts */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Nearby Requests ({broadcasts.length})</Text>
          <Pressable onPress={() => navigation.navigate('LiveMap')}>
            <Text style={styles.mapLink}>Open Live Map →</Text>
          </Pressable>
        </View>

        {broadcasts.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="radio-outline" size={28} color="#94A3B8" />
            <Text style={styles.emptyText}>No nearby peer requests right now — live radar auto-updates every 10s.</Text>
          </View>
        ) : (
          broadcasts.map((b) => (
            <View key={b.requestId} style={styles.bcCard}>
              <View style={styles.bcTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bcName}>
                    {b.requester.verifiedLegalName || b.requester.name} · {formatINR(b.amount)}
                  </Text>
                  <Text style={styles.bcSub}>
                    {b.direction === 'CASH_TO_UPI' ? 'Has Cash -> Wants UPI' : 'Has UPI -> Wants Cash'} ·{' '}
                    {b.distanceKm.toFixed(1)} km (~{b.etaMinutes} min)
                  </Text>
                </View>
                <Pressable
                  onPress={() => handleAcceptBroadcast(b.requestId)}
                  style={styles.acceptBtn}
                >
                  <Text style={styles.acceptText}>Accept</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}

        {/* Recent Exchanges Activity */}
        {recentExchanges.length > 0 && (
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Text style={styles.cardTitle}>Recent Activity</Text>
              <Pressable onPress={() => navigation.navigate('Matches')}>
                <Text style={styles.mapLink}>View All →</Text>
              </Pressable>
            </View>
            {recentExchanges.slice(0, 3).map((rec) => (
              <View key={rec.id} style={styles.recentRow}>
                <Text style={styles.bcName}>
                  {rec.counterparty?.name || 'Verified Peer'} · {formatINR(rec.agreedAmount)}
                </Text>
                <Text style={styles.mapLink}>{rec.completionStatus}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  scroll: { padding: 16, gap: 12, paddingBottom: 32 },
  brandTopBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandWordmark: { fontSize: 22, fontWeight: '900', fontStyle: 'italic', color: Colors.navy },
  onlineCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  onlineTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  activeCountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  countBadge: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
  },
  countBadgeText: { fontSize: 12, fontWeight: '900', color: Colors.primaryDark },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarWrap: { width: 42, height: 42, borderRadius: 21, overflow: 'hidden' },
  avatarImg: { width: 42, height: 42, borderRadius: 21 },
  avatarFallback: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { color: '#FFF', fontSize: 17, fontWeight: '900' },
  starPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  starText: { fontSize: 11, fontWeight: '800', color: '#92400E' },
  badgeDot: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: Colors.danger,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeDotText: { color: '#FFF', fontSize: 9, fontWeight: '900' },
  quickGrid: { flexDirection: 'row', gap: 8 },
  quickCell: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  quickCellLabel: { fontSize: 10, fontWeight: '800', color: Colors.navy },
  studioCard: {
    backgroundColor: '#5B21B6',
    borderRadius: 22,
    padding: 16,
    gap: 10,
  },
  studioTitle: { fontSize: 17, fontWeight: '900', color: '#FFF' },
  studioFullBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  studioFullText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  studioDirPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
  },
  studioDirActive: { backgroundColor: '#FFF' },
  studioDirText: { fontSize: 11, fontWeight: '800', color: '#EDE9FE' },
  studioLabel: { fontSize: 11, fontWeight: '700', color: '#DDD6FE', marginTop: 2 },
  studioPreset: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
  },
  studioPresetActive: { backgroundColor: '#FFF' },
  studioPresetText: { fontSize: 12, fontWeight: '800', color: '#FFF' },
  studioRadPill: {
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  studioInput: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#FFF',
  },
  studioCtaBtn: {
    marginTop: 4,
    backgroundColor: '#FFF',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  studioCtaText: { color: Colors.primaryDark, fontWeight: '900', fontSize: 14 },
  recentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  hi: { fontSize: 22, fontWeight: '900', color: Colors.navy },
  socketStatus: { fontSize: 12, fontWeight: '700', color: Colors.success, marginTop: 2 },
  availWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#EDE9FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  availLabel: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  probationBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryLight,
    borderRadius: 14,
    padding: 11,
  },
  probationText: { flex: 1, fontSize: 11, fontWeight: '700', color: Colors.primaryDark },
  activeMatchBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.primary,
    borderRadius: 18,
    padding: 15,
    gap: 10,
  },
  activeBannerTitle: { color: '#FFF', fontWeight: '900', fontSize: 15 },
  activeBannerSub: { color: '#EDE9FE', fontSize: 12, marginTop: 2 },
  errBox: { backgroundColor: Colors.dangerBg, padding: 11, borderRadius: 12 },
  errText: { color: Colors.danger, fontSize: 12, fontWeight: '700' },
  okBox: { backgroundColor: Colors.successBg, padding: 11, borderRadius: 12 },
  okText: { color: Colors.success, fontSize: 12, fontWeight: '700' },
  card: { backgroundColor: '#FFF', borderRadius: 22, padding: 16, gap: 10, borderWidth: 1, borderColor: '#EDE9FE' },
  cardTitle: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  dirRow: { flexDirection: 'row', gap: 8 },
  dirPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  dirPillActive: { backgroundColor: Colors.primarySoft, borderColor: Colors.primary },
  dirText: { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  dirTextActive: { color: Colors.primaryDark },
  inputLabel: { fontSize: 12, fontWeight: '700', color: Colors.navy, marginTop: 2 },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.navy,
  },
  radPill: {
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  radPillActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  radText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  primaryBtn: {
    marginTop: 6,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  searchingBox: {
    backgroundColor: Colors.primaryLight,
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  searchingText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark },
  cancelReqBtn: { backgroundColor: '#FFF', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  cancelReqText: { fontSize: 11, fontWeight: '800', color: Colors.danger },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  mapLink: { fontSize: 12, fontWeight: '800', color: Colors.primary },
  emptyCard: {
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: { fontSize: 12, color: Colors.textMuted, textAlign: 'center' },
  bcCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 14, borderWidth: 1, borderColor: '#E2E8F0' },
  bcTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bcName: { fontSize: 14, fontWeight: '800', color: Colors.navy },
  bcSub: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  acceptBtn: { backgroundColor: '#10B981', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12 },
  acceptText: { color: '#FFF', fontWeight: '800', fontSize: 12 },
});
