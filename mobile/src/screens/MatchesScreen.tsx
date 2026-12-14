import { Ionicons } from '@expo/vector-icons';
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
import { ActiveMatchDetail } from '../types';

export function MatchesScreen({
  navigation,
}: {
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [mRes, iRes] = await Promise.all([
        api.get('/matches/active'),
        api.get('/matches/invitations'),
      ]);
      setMatches(mRes.data?.data?.matches || []);
      setInvitations(iRes.data?.data?.invitations || []);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <Text style={styles.title}>Matches &amp; Invites</Text>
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
            {invitations.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Incoming Invitations ({invitations.length})</Text>
                {invitations.map((inv) => (
                  <View key={inv.id} style={styles.card}>
                    <Text style={styles.name}>
                      {inv.requester.verifiedLegalName || inv.requester.name} · {formatINR(inv.agreedAmount)}
                    </Text>
                    <Text style={styles.meta}>
                      {inv.direction} · {inv.distanceKm.toFixed(1)} km away
                    </Text>
                    {inv.role === 'RECEIVER' && (
                      <View style={styles.actionRow}>
                        <Pressable
                          onPress={() => respondInvite(inv.id, 'accept')}
                          style={styles.acceptBtn}
                        >
                          <Text style={styles.acceptText}>Accept</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => respondInvite(inv.id, 'reject')}
                          style={styles.rejectBtn}
                        >
                          <Text style={styles.rejectText}>Decline</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))}
              </View>
            )}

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
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  title: { fontSize: 18, fontWeight: '900', color: Colors.navy },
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
