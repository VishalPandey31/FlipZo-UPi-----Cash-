import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeInteractiveMap } from '../components/NativeInteractiveMap';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR } from '../theme/colors';
import { ExchangeDirection, NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export function HomeScreen({ navigation }: { navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void } }) {
  const { user, refreshUser } = useAuth();
  const { socket, connected } = useSocket();

  const [direction, setDirection] = useState<ExchangeDirection>('CASH_TO_UPI');
  const [amount, setAmount] = useState('1000');
  const [radiusKm, setRadiusKm] = useState(3);
  const [areaLabel, setAreaLabel] = useState(user?.currentAreaLabel || 'Nearby');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  const [broadcasts, setBroadcasts] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [selectedBroadcast, setSelectedBroadcast] = useState<RapidoBroadcastItem | null>(null);
  const [selectedOnline, setSelectedOnline] = useState<NearbyOnlinePeer | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [routeMeta, setRouteMeta] = useState<{ distanceKm: number; durationMinutes: number } | null>(null);
  const [activeMatches, setActiveMatches] = useState<
    Array<{ id: string; agreedAmount: number; direction: string; status: string; counterparty: { name: string } }>
  >([]);
  const [recentExchanges, setRecentExchanges] = useState<
    Array<{ id: string; exchangeCode: string; agreedAmount: number; completionStatus: string; counterparty?: { name: string } | null }>
  >([]);
  const [incomingCount, setIncomingCount] = useState(0);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [nearbyCount, setNearbyCount] = useState(0);
  const [activeRequest, setActiveRequest] = useState<{ id: string; amount: number; direction: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const syncGps = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return null;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setCoords(next);
      await api.post('/users/location', {
        latitude: next.lat,
        longitude: next.lng,
        areaLabel: areaLabel.trim() || 'Live GPS',
      });
      return next;
    } catch {
      return null;
    }
  }, [areaLabel]);

  const loadDashboardAndBroadcasts = useCallback(async () => {
    try {
      const [dashRes, reqRes, bcRes] = await Promise.all([
        api.get('/users/dashboard'),
        api.get('/requests/active'),
        api.get('/requests/nearby-broadcasts'),
      ]);
      const dash = dashRes.data?.data || {};
      setActiveMatches(dash.activeMatches || []);
      setRecentExchanges(dash.recentExchanges || []);
      setIncomingCount(Number(dash.incomingInvitationsCount || 0));
      setUnreadAlerts(Number(dash.unreadNotificationsCount || 0));
      setNearbyCount(Number(dash.nearbyEligibleCount || 0));
      setActiveRequest(reqRes.data?.data?.request || null);
      const online = reqRes.data?.data?.nearbyPeers || [];
      setOnlinePeers(Array.isArray(online) ? online : []);
      setBroadcasts(bcRes.data?.data?.broadcasts || []);
      if (!mapboxToken) {
        api.get('/maps/tile-config')
          .then((tRes) => {
            const tok = tRes.data?.data?.mapboxToken as string | undefined;
            if (tok) setMapboxToken(tok);
          })
          .catch(() => undefined);
      }
    } catch {
      // Ignore transient refresh failure
    }
  }, [mapboxToken]);

  const loadRouteTo = useCallback(
    async (toLat: number, toLng: number) => {
      if (!coords) return;
      try {
        const res = await api.get(
          `/maps/route?fromLat=${coords.lat}&fromLng=${coords.lng}&toLat=${toLat}&toLng=${toLng}&profile=walking`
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
    },
    [coords]
  );

  const selectBroadcastPin = (item: RapidoBroadcastItem) => {
    setSelectedOnline(null);
    setSelectedBroadcast(item);
    const lat = item.approximateLocation?.[1];
    const lng = item.approximateLocation?.[0];
    if (lat !== undefined && lng !== undefined) void loadRouteTo(lat, lng);
  };

  const selectOnlinePin = (peer: NearbyOnlinePeer) => {
    setSelectedBroadcast(null);
    setSelectedOnline(peer);
    const lat = peer.approximateLocation?.[1];
    const lng = peer.approximateLocation?.[0];
    if (lat !== undefined && lng !== undefined) void loadRouteTo(lat, lng);
  };

  useEffect(() => {
    void (async () => {
      await syncGps();
      await loadDashboardAndBroadcasts();
    })();
  }, [loadDashboardAndBroadcasts, syncGps]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      void loadDashboardAndBroadcasts();
    };
    socket.on('request:nearby_broadcast', onAlert);
    socket.on('match:accepted', onAlert);
    return () => {
      socket.off('request:nearby_broadcast', onAlert);
      socket.off('match:accepted', onAlert);
    };
  }, [loadDashboardAndBroadcasts, socket]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([syncGps(), loadDashboardAndBroadcasts(), refreshUser()]);
    setRefreshing(false);
  };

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
      const live = coords || (await syncGps());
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
      setActiveRequest(res.data.data.request);
      setMsg('Live request broadcasted! Showing nearby verified peers on live radar below.');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await loadDashboardAndBroadcasts();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRequest = async () => {
    if (!activeRequest) return;
    try {
      await api.delete(`/requests/${activeRequest.id}`);
      setActiveRequest(null);
      setMsg('Active searching request cancelled.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleAcceptBroadcast = async (requestId: string) => {
    setErr('');
    try {
      const live = coords || (await syncGps());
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
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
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
            {user?.profileImage ? (
              <Image source={{ uri: user.profileImage }} style={styles.avatarImg} />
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
                ? `Ready to Swap? · ${nearbyCount || broadcasts.length} active nearby`
                : '○ Connecting live radar...'}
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
              <Text style={styles.studioFullText}>5-Step Flow →</Text>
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

          <Text style={styles.studioLabel}>Area Label &amp; Search Radius</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={areaLabel}
              onChangeText={setAreaLabel}
              placeholder="e.g. Andheri Metro Gate"
              placeholderTextColor="#C4B5FD"
              style={[styles.studioInput, { flex: 1 }]}
            />
            {[2, 5, 10].map((r) => (
              <Pressable
                key={r}
                onPress={() => setRadiusKm(r)}
                style={[styles.studioRadPill, radiusKm === r && styles.studioPresetActive]}
              >
                <Text style={[styles.studioPresetText, radiusKm === r && { color: Colors.primaryDark }]}>
                  {r}km
                </Text>
              </Pressable>
            ))}
          </View>

          {activeRequest ? (
            <View style={styles.searchingBox}>
              <View style={{ flex: 1 }}>
                <Text style={styles.searchingText}>
                  Searching for {formatINR(activeRequest.amount)} ({activeRequest.direction})...
                </Text>
                <Pressable
                  onPress={() =>
                    navigation.navigate('CreateRequest', {
                      direction,
                      amount: activeRequest.amount,
                    })
                  }
                >
                  <Text style={styles.viewMatchesSubLink}>Find &amp; Invite Ranked Matches →</Text>
                </Pressable>
              </View>
              <Pressable onPress={handleCancelRequest} style={styles.cancelReqBtn}>
                <Text style={styles.cancelReqText}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
              <Pressable onPress={handleCreateRequest} disabled={busy} style={[styles.studioCtaBtn, { flex: 1, marginTop: 0 }]}>
                {busy ? (
                  <ActivityIndicator color={Colors.primaryDark} />
                ) : (
                  <Text style={styles.studioCtaText}>Find Nearby Matches</Text>
                )}
              </Pressable>
              <Pressable
                onPress={() =>
                  navigation.navigate('CreateRequest', {
                    direction,
                    amount: Number(amount) || 1000,
                  })
                }
                style={styles.studioSecBtn}
              >
                <Ionicons name="navigate" size={16} color="#FFF" />
              </Pressable>
            </View>
          )}
        </View>

        {/* Inline Rapido-Style Live Radar Map inside FlipZo */}
        {(activeRequest || broadcasts.length > 0 || onlinePeers.length > 0) && coords ? (
          <View style={styles.radarCard}>
            <View style={styles.sectionHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Live Peer Radar ({broadcasts.length + onlinePeers.length} nearby)</Text>
                <Text style={styles.radarSub}>
                  Tap any pin to inspect exact km distance &amp; walking route
                </Text>
              </View>
              <Pressable onPress={() => navigation.navigate('LiveMap')}>
                <Text style={styles.mapLink}>Full Map →</Text>
              </Pressable>
            </View>

            <NativeInteractiveMap
              center={coords}
              radiusKm={radiusKm}
              mapboxToken={mapboxToken}
              broadcasts={broadcasts}
              onlinePeers={onlinePeers}
              routeCoordinates={routeCoords}
              selectedId={selectedBroadcast?.requestId || selectedOnline?.user.id || null}
              height={235}
              onRecenterGps={() => void syncGps()}
              onSelectBroadcast={(reqId) => {
                const found = broadcasts.find((b) => b.requestId === reqId);
                if (found) selectBroadcastPin(found);
              }}
              onSelectOnlinePeer={(uid) => {
                const found = onlinePeers.find((p) => p.user.id === uid);
                if (found) selectOnlinePin(found);
              }}
            />

            {selectedBroadcast ? (
              <View style={styles.selectedRadarSheet}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bcName}>
                    {selectedBroadcast.requester.verifiedLegalName || selectedBroadcast.requester.name} ·{' '}
                    {formatINR(selectedBroadcast.amount)}
                  </Text>
                  <Text style={styles.bcSub}>
                    {formatDistanceCompact(routeMeta?.distanceKm ?? selectedBroadcast.distanceKm)} (~
                    {routeMeta?.durationMinutes ?? selectedBroadcast.etaMinutes} min walk) ·{' '}
                    {selectedBroadcast.areaLabel}
                  </Text>
                </View>
                <Pressable onPress={() => handleAcceptBroadcast(selectedBroadcast.requestId)} style={styles.acceptBtn}>
                  <Text style={styles.acceptText}>Accept</Text>
                </Pressable>
              </View>
            ) : selectedOnline ? (
              <View style={styles.selectedRadarSheet}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bcName}>
                    {selectedOnline.user.verifiedLegalName || selectedOnline.user.name} · Online
                  </Text>
                  <Text style={styles.bcSub}>
                    {formatDistanceCompact(routeMeta?.distanceKm ?? selectedOnline.distanceKm)} (~
                    {routeMeta?.durationMinutes ?? selectedOnline.etaMinutes ?? 5} min walk) · ★{' '}
                    {selectedOnline.user.reputation?.score?.toFixed(1) || '5.0'}
                  </Text>
                </View>
                <Pressable
                  onPress={() =>
                    navigation.navigate('CreateRequest', {
                      direction,
                      amount: Number(amount) || 1000,
                    })
                  }
                  style={styles.acceptBtn}
                >
                  <Text style={styles.acceptText}>Invite</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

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
            <Text style={styles.emptyText}>No nearby peer requests right now. Pull down to refresh.</Text>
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
  viewMatchesSubLink: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark, marginTop: 3 },
  studioSecBtn: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 14,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  radarCard: {
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  radarSub: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  selectedRadarSheet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8F7FF',
    borderRadius: 14,
    padding: 11,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
});
