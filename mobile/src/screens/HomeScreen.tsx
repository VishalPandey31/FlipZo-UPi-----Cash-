import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { ExchangeDirection, RapidoBroadcastItem } from '../types';

export function HomeScreen({ navigation }: { navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void } }) {
  const { user, refreshUser } = useAuth();
  const { socket, connected } = useSocket();

  const [direction, setDirection] = useState<ExchangeDirection>('CASH_TO_UPI');
  const [amount, setAmount] = useState('1000');
  const [radiusKm, setRadiusKm] = useState(3);
  const [areaLabel, setAreaLabel] = useState(user?.currentAreaLabel || 'Nearby');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  const [broadcasts, setBroadcasts] = useState<RapidoBroadcastItem[]>([]);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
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
      const activeMatches = dashRes.data?.data?.activeMatches || [];
      setActiveMatchId(activeMatches[0]?.id || null);
      setActiveRequest(reqRes.data?.data?.request || null);
      setBroadcasts(bcRes.data?.data?.broadcasts || []);
    } catch {
      // Ignore transient refresh failure
    }
  }, []);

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
      setMsg('Live request broadcasted to nearby verified peers!');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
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

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.hi}>Hi, {user?.name?.split(' ')[0] || 'FlipZo Peer'}</Text>
            <Text style={styles.socketStatus}>
              {connected ? '● Live Radar Connected' : '○ Connecting live radar...'}
            </Text>
          </View>
          <View style={styles.availWrap}>
            <Pressable
              onPress={() => navigation.navigate('AiConcierge')}
              style={styles.iconBtn}
            >
              <Ionicons name="chatbubble-ellipses" size={18} color={Colors.primary} />
            </Pressable>
            <Pressable
              onPress={() => navigation.navigate('Notifications')}
              style={styles.iconBtn}
            >
              <Ionicons name="notifications" size={18} color={Colors.navy} />
            </Pressable>
            <Switch
              value={Boolean(user?.isAvailable)}
              onValueChange={toggleAvailability}
              trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
              thumbColor={user?.isAvailable ? Colors.primary : '#F8FAFC'}
            />
          </View>
        </View>

        {!user?.verificationStatus?.identityVerified && (
          <Pressable
            onPress={() => navigation.navigate('VerificationGate')}
            style={styles.probationBox}
          >
            <Ionicons name="shield-checkmark" size={16} color={Colors.primary} />
            <Text style={styles.probationText}>
              Explore nearby peers freely · Complete Quick Verification once to unlock match acceptance &amp; higher limits →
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

        {/* Broadcast Request Builder */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Need Cash or UPI?</Text>
          <View style={styles.dirRow}>
            {[
              { id: 'CASH_TO_UPI' as const, label: 'Give Cash → Get UPI' },
              { id: 'UPI_TO_CASH' as const, label: 'Pay UPI → Get Cash' },
            ].map((d) => (
              <Pressable
                key={d.id}
                onPress={() => setDirection(d.id)}
                style={[styles.dirPill, direction === d.id && styles.dirPillActive]}
              >
                <Text style={[styles.dirText, direction === d.id && styles.dirTextActive]}>
                  {d.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.inputLabel}>Amount (INR)</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {['500', '1000', '2000', '5000'].map((preset) => (
              <Pressable
                key={preset}
                onPress={() => setAmount(preset)}
                style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, amount === preset && styles.radPillActive]}
              >
                <Text style={[styles.radText, amount === preset && { color: '#FFF' }]}>₹{preset}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
            placeholder="1000"
            style={styles.input}
          />

          <Text style={styles.inputLabel}>Area Label &amp; Search Radius</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={areaLabel}
              onChangeText={setAreaLabel}
              placeholder="e.g. Andheri Metro Gate"
              style={[styles.input, { flex: 1 }]}
            />
            {[2, 5, 10].map((r) => (
              <Pressable
                key={r}
                onPress={() => setRadiusKm(r)}
                style={[styles.radPill, radiusKm === r && styles.radPillActive]}
              >
                <Text style={[styles.radText, radiusKm === r && { color: '#FFF' }]}>{r}km</Text>
              </Pressable>
            ))}
          </View>

          {activeRequest ? (
            <View style={styles.searchingBox}>
              <Text style={styles.searchingText}>
                Searching for {formatINR(activeRequest.amount)} ({activeRequest.direction})...
              </Text>
              <Pressable onPress={handleCancelRequest} style={styles.cancelReqBtn}>
                <Text style={styles.cancelReqText}>Cancel Request</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable onPress={handleCreateRequest} disabled={busy} style={styles.primaryBtn}>
              {busy ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Broadcast Nearby Request</Text>
              )}
            </Pressable>
          )}
        </View>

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
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  scroll: { padding: 16, gap: 12, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
