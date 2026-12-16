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

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  readStatus: boolean;
  createdAt: string;
}

interface ExchangeHistoryEntry {
  id: string;
  exchangeCode: string;
  matchId: string;
  agreedAmount: number;
  completionStatus: string;
  direction: string;
  counterparty?: { name: string } | null;
  createdAt?: string;
}

export function NotificationsScreen({
  navigation,
}: {
  navigation: { goBack: () => void; navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const [tab, setTab] = useState<'notifications' | 'history'>('notifications');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [history, setHistory] = useState<ExchangeHistoryEntry[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');

  const loadNotifications = useCallback(async () => {
    try {
      const [nRes, hRes] = await Promise.all([
        api.get('/notifications?limit=40'),
        api.get('/exchanges/history?limit=30').catch(() => null),
      ]);
      setItems(nRes.data?.data?.notifications || []);
      setUnreadCount(Number(nRes.data?.data?.unreadCount || 0));
      setHistory(hRes?.data?.data?.exchanges || []);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadNotifications();
    setRefreshing(false);
  };

  const markAllRead = async () => {
    try {
      await api.patch('/notifications/read-all');
      await loadNotifications();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const openNotification = async (n: NotificationItem) => {
    if (!n.readStatus) {
      void api.patch(`/notifications/${n.id}/read`).catch(() => undefined);
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, readStatus: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    if (n.data?.matchId) {
      navigation.navigate('MatchRoom', { matchId: String(n.data.matchId) });
    } else if (n.type.includes('KYC') || n.type.includes('VERIFICATION')) {
      navigation.navigate('VerificationGate');
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>History &amp; Notifications</Text>
          <Text style={styles.sub}>{unreadCount} unread alerts · {history.length} exchanges</Text>
        </View>
        {unreadCount > 0 && tab === 'notifications' && (
          <Pressable onPress={markAllRead} style={styles.readAllBtn}>
            <Text style={styles.readAllText}>Mark all read</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.segRow}>
        {[
          { id: 'notifications' as const, label: `Notifications (${items.length})` },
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
        ) : tab === 'notifications' ? (
          items.length === 0 ? (
            <View style={styles.emptyCard}>
              <Ionicons name="notifications-off-outline" size={30} color="#94A3B8" />
              <Text style={styles.emptyText}>No alerts yet. Nearby matches and KYC updates appear here.</Text>
            </View>
          ) : (
            items.map((n) => (
              <Pressable
                key={n.id}
                onPress={() => void openNotification(n)}
                style={[styles.card, !n.readStatus && styles.cardUnread]}
              >
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle}>{n.title}</Text>
                  {!n.readStatus && <View style={styles.unreadDot} />}
                </View>
                <Text style={styles.cardBody}>{n.body}</Text>
                <Text style={styles.cardTime}>{new Date(n.createdAt).toLocaleString()}</Text>
              </Pressable>
            ))
          )
        ) : history.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="time-outline" size={30} color="#94A3B8" />
            <Text style={styles.emptyText}>No completed or past exchanges yet.</Text>
          </View>
        ) : (
          history.map((h) => (
            <Pressable
              key={h.id}
              onPress={() => h.matchId && navigation.navigate('MatchRoom', { matchId: h.matchId })}
              style={styles.card}
            >
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>
                  {h.counterparty?.name || 'Verified Peer'} · {formatINR(h.agreedAmount)}
                </Text>
                <Text style={[styles.readAllText, { fontSize: 10 }]}>{h.completionStatus}</Text>
              </View>
              <Text style={styles.cardBody}>
                Code: {h.exchangeCode} · {h.direction === 'CASH_TO_UPI' ? 'Cash ↔ UPI' : 'UPI ↔ Cash'}
              </Text>
            </Pressable>
          ))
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
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  segRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' },
  segBtnActive: { backgroundColor: Colors.primary },
  segText: { fontSize: 11, fontWeight: '800', color: Colors.textMuted },
  segTextActive: { color: '#FFF' },
  title: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  sub: { fontSize: 11, color: Colors.textMuted },
  readAllBtn: { backgroundColor: Colors.primarySoft, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  readAllText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  scroll: { padding: 14, gap: 10, paddingBottom: 30 },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  emptyCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 24, alignItems: 'center', gap: 8 },
  emptyText: { fontSize: 12, color: Colors.textMuted, textAlign: 'center' },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 4,
  },
  cardUnread: { borderColor: Colors.primary, backgroundColor: '#FAF5FF' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { flex: 1, fontSize: 14, fontWeight: '900', color: Colors.navy },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.primary },
  cardBody: { fontSize: 12, color: Colors.navy, lineHeight: 18 },
  cardTime: { fontSize: 10, color: Colors.textMuted, marginTop: 4 },
});
