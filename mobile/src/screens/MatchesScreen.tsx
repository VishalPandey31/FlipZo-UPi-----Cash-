import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { ActiveMatchDetail, RapidoBroadcastItem } from '../types';

export function MatchesScreen({
  navigation,
}: {
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const [tab, setTab] = useState<'incoming' | 'active' | 'history'>('incoming');
  const [matches, setMatches] = useState<ActiveMatchDetail[]>([]);
  const [invitations, setInvitations] = useState<
    Array<{
      id: string;
      role: 'REQUESTER' | 'RECEIVER';
      agreedAmount: number;
      distanceKm: number;
      direction: string;
      requester: { name: string; verifiedLegalName?: string };
      receiver: { name: string; verifiedLegalName?: string };
    }>
  >([]);
  const [broadcasts, setBroadcasts] = useState<RapidoBroadcastItem[]>([]);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      exchangeCode: string;
      matchId: string;
      agreedAmount: number;
      completionStatus: string;
      direction: string;
      counterparty?: { name: string } | null;
      createdAt?: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [mRes, iRes, bRes, hRes] = await Promise.all([
        api.get('/matches/active'),
        api.get('/matches/invitations'),
        api.get('/requests/nearby-broadcasts').catch(() => null),
        api.get('/exchanges/history?limit=25').catch(() => null),
      ]);
      const nextMatches = mRes.data?.data?.matches || [];
      const nextInvites = iRes.data?.data?.invitations || [];
      const nextBroadcasts = bRes?.data?.data?.broadcasts || [];
      setMatches(nextMatches);
      setInvitations(nextInvites);
      setBroadcasts(nextBroadcasts);
      setHistory(hRes?.data?.data?.exchanges || []);
      if (nextInvites.length === 0 && nextBroadcasts.length === 0 && nextMatches.length > 0) {
        setTab((prev) => (prev === 'incoming' ? 'active' : prev));
      }
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useFocusEffect(
    useCallback(() => {
      void loadAll();
    }, [loadAll])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  };

  const respondInvite = async (matchId: string, action: 'accept' | 'reject') => {
    setErr('');
    try {
      await api.post(`/matches/${matchId}/${action}`);
      if (action === 'accept') {
        navigation.navigate('MatchRoom', { matchId });
      } else {
        await loadAll();
      }
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const acceptBroadcast = async (requestId: string) => {
    setErr('');
    try {
      let coords: { latitude?: number; longitude?: number } = {};
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.granted) {
          const pos = await Location.getLastKnownPositionAsync();
          if (pos) coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        }
      } catch {
        // Optional GPS
      }
      const res = await api.post(`/requests/${requestId}/accept-broadcast`, coords);
      navigation.navigate('MatchRoom', { matchId: res.data.data.match.id });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <Text style={styles.title}>Incoming &amp; Matches</Text>
        {invitations.length + broadcasts.length > 0 ? (
          <View style={styles.redBadge}>
            <Text style={styles.redBadgeText}>{invitations.length + broadcasts.length}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.segRow}>
        {[
          { id: 'incoming' as const, label: `Incoming (${invitations.length + broadcasts.length})` },
          { id: 'active' as const, label: `Active (${matches.length})` },
          { id: 'history' as const, label: `History (${history.length})` },
        ].map((t) => (
          <Pressable
            key={t.id}
            onPress={() => setTab(t.id)}
            style={[styles.segBtn, tab === t.id && styles.segBtnActive]}
          >
            <Text style={[styles.segText, tab === t.id && styles.segTextActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        {err ? <Text style={styles.errText}>{err}</Text> : null}

        {loading ? (
          <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 40 }} />
        ) : (
          <>
            {tab === 'incoming' && (
              <>
                {invitations.length === 0 && broadcasts.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="mail-open-outline" size={28} color="#94A3B8" />
                    <Text style={styles.emptyText}>No incoming invites or nearby requests yet.</Text>
                  </View>
                ) : null}

                {invitations.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Direct Match Invitations ({invitations.length})</Text>
                    {invitations.map((inv) => (
                      <View key={inv.id} style={styles.reqRowCard}>
                        <View style={styles.peerAvatar}>
                          <Text style={styles.peerAvatarText}>
                            {(inv.requester.verifiedLegalName || inv.requester.name || 'P')[0].toUpperCase()}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.name}>
                            {inv.requester.verifiedLegalName || inv.requester.name} · {formatINR(inv.agreedAmount)}
                          </Text>
                          <Text style={styles.meta}>
                            {inv.direction === 'CASH_TO_UPI' ? 'Has Cash (Needs UPI)' : 'Has UPI (Needs Cash)'} · {inv.distanceKm.toFixed(1)} km
                          </Text>
                        </View>
                        {inv.role === 'RECEIVER' ? (
                          <View style={{ gap: 6, width: 84 }}>
                            <Pressable
                              onPress={() => respondInvite(inv.id, 'accept')}
                              style={styles.pillAccept}
                            >
                              <Text style={styles.pillAcceptText}>Accept</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => respondInvite(inv.id, 'reject')}
                              style={styles.pillDecline}
                            >
                              <Text style={styles.pillDeclineText}>Decline</Text>
                            </Pressable>
                          </View>
                        ) : (
                          <Text style={styles.meta}>Sent</Text>
                        )}
                      </View>
                    ))}
                  </View>
                )}

                {broadcasts.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Nearby Open Broadcasts ({broadcasts.length})</Text>
                    {broadcasts.map((b) => (
                      <View key={b.requestId} style={styles.card}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.name}>
                            {b.requester.verifiedLegalName || b.requester.name} · {formatINR(b.amount)}
                          </Text>
                          <View style={styles.statusPill}>
                            <Text style={styles.statusText}>{b.distanceKm.toFixed(1)} km</Text>
                          </View>
                        </View>
                        <Text style={styles.meta}>
                          {b.direction === 'CASH_TO_UPI' ? 'Has Cash → Wants UPI' : 'Has UPI → Wants Cash'} · {b.areaLabel}
                        </Text>
                        <Pressable onPress={() => acceptBroadcast(b.requestId)} style={styles.acceptBtn}>
                          <Text style={styles.acceptText}>Accept Broadcast &amp; Start Match</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}

            {tab === 'active' && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Active Matches ({matches.length})</Text>
                {matches.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="swap-horizontal" size={28} color="#94A3B8" />
                    <Text style={styles.emptyText}>No active matches right now.</Text>
                  </View>
                ) : (
                  matches.map((m) => (
                    <Pressable
                      key={m.id}
                      onPress={() => navigation.navigate('MatchRoom', { matchId: m.id })}
                      style={styles.card}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.name}>
                          {m.counterparty.verifiedLegalName || m.counterparty.name}
                        </Text>
                        <View style={styles.statusPill}>
                          <Text style={styles.statusText}>{m.status}</Text>
                        </View>
                      </View>
                      <Text style={styles.meta}>
                        {formatINR(m.agreedAmount)} · {m.direction === 'CASH_TO_UPI' ? 'Cash ↔ UPI' : 'UPI ↔ Cash'} ·{' '}
                        {m.meetupOtpVerified ? 'OTP Verified' : 'Meetup Pending'}
                      </Text>
                      <Text style={styles.openLink}>Open Match Room →</Text>
                    </Pressable>
                  ))
                )}
              </View>
            )}

            {tab === 'history' && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Exchange History ({history.length})</Text>
                {history.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="time-outline" size={28} color="#94A3B8" />
                    <Text style={styles.emptyText}>No completed or past exchanges yet.</Text>
                  </View>
                ) : (
                  history.map((h) => (
                    <Pressable
                      key={h.id}
                      onPress={() => h.matchId && navigation.navigate('MatchRoom', { matchId: h.matchId })}
                      style={styles.card}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.name}>
                          {h.counterparty?.name || 'Peer'} · {formatINR(h.agreedAmount)}
                        </Text>
                        <View style={styles.statusPill}>
                          <Text style={styles.statusText}>{h.completionStatus}</Text>
                        </View>
                      </View>
                      <Text style={styles.meta}>
                        Code: {h.exchangeCode} · {h.direction === 'CASH_TO_UPI' ? 'Cash ↔ UPI' : 'UPI ↔ Cash'}
                      </Text>
                    </Pressable>
                  ))
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>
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
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  title: { fontSize: 18, fontWeight: '900', color: Colors.navy },
  redBadge: {
    backgroundColor: '#EF4444',
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  redBadgeText: { color: '#FFF', fontSize: 12, fontWeight: '900' },
  reqRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  peerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peerAvatarText: { fontSize: 16, fontWeight: '900', color: Colors.primaryDark },
  pillAccept: { backgroundColor: '#DCFCE7', paddingVertical: 6, borderRadius: 99, alignItems: 'center' },
  pillAcceptText: { color: '#065F46', fontWeight: '900', fontSize: 12 },
  pillDecline: { backgroundColor: '#FEE2E2', paddingVertical: 6, borderRadius: 99, alignItems: 'center' },
  pillDeclineText: { color: '#991B1B', fontWeight: '900', fontSize: 12 },
  segRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' },
  segBtnActive: { backgroundColor: Colors.primary },
  segText: { fontSize: 11, fontWeight: '800', color: Colors.textMuted },
  segTextActive: { color: '#FFF' },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: Colors.navy },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 15,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    gap: 6,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 15, fontWeight: '800', color: Colors.navy },
  meta: { fontSize: 12, color: Colors.textMuted },
  statusPill: { backgroundColor: Colors.primarySoft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99 },
  statusText: { fontSize: 10, fontWeight: '800', color: Colors.primaryDark },
  openLink: { fontSize: 12, fontWeight: '800', color: Colors.primary, marginTop: 4 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  acceptBtn: { flex: 1, backgroundColor: '#10B981', paddingVertical: 10, borderRadius: 12, alignItems: 'center' },
  acceptText: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  rejectBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    backgroundColor: Colors.dangerBg,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  rejectText: { color: Colors.danger, fontWeight: '800', fontSize: 13 },
  emptyCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 24, alignItems: 'center', gap: 8 },
  emptyText: { fontSize: 12, color: Colors.textMuted },
  errText: { color: Colors.danger, fontSize: 12, fontWeight: '700' },
});
