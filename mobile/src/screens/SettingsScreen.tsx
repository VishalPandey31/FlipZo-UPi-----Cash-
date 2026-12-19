import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors } from '../theme/colors';

export function SettingsScreen({ navigation }: { navigation: { goBack: () => void } }) {
  const { user, refreshUser, logout } = useAuth();
  const [blockedUsers, setBlockedUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [sessions, setSessions] = useState<Array<{ id?: string; _id?: string; userAgent?: string; ipAddress?: string; createdAt?: string }>>([]);
  const [reports, setReports] = useState<Array<{ id: string; reportCode: string; category: string; status: string; createdAt?: string }>>([]);
  const [displayName, setDisplayName] = useState(user?.name || '');
  const [preferredArea, setPreferredArea] = useState(user?.currentAreaLabel || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [prefs, setPrefs] = useState({
    push: user?.notificationPreferences?.push ?? true,
    email: user?.notificationPreferences?.email ?? true,
    nearbyAlerts: user?.notificationPreferences?.nearbyAlerts ?? true,
    chatAlerts: user?.notificationPreferences?.chatAlerts ?? true,
  });

  const loadAccountData = useCallback(async () => {
    try {
      const [blkRes, sesRes, repRes] = await Promise.all([
        api.get('/users/blocked').catch(() => null),
        api.get('/auth/sessions').catch(() => null),
        api.get('/reports/mine').catch(() => null),
      ]);
      setBlockedUsers(blkRes?.data?.data?.blockedUsers || []);
      setSessions(sesRes?.data?.data?.sessions || []);
      setReports(repRes?.data?.data?.reports || []);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadAccountData();
  }, [loadAccountData]);

  const saveProfileInfo = async () => {
    if (!displayName.trim()) {
      setErr('Display name cannot be empty.');
      return;
    }
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await api.patch('/profile', {
        name: displayName.trim(),
        ...(preferredArea.trim() ? { currentAreaLabel: preferredArea.trim() } : {}),
      });
      await refreshUser();
      setMsg('Profile details updated.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const revokeSession = async (sessionId: string) => {
    setErr('');
    try {
      await api.delete(`/auth/sessions/${sessionId}`);
      await loadAccountData();
      setMsg('Device session revoked.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const togglePref = async (key: keyof typeof prefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      await api.patch('/profile', { notificationPreferences: next });
      await refreshUser();
    } catch (e) {
      setPrefs(prefs);
      setErr(getApiErrorMessage(e));
    }
  };

  const handlePasswordChange = async () => {
    if (!currentPassword || !newPassword) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setMsg('Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unblockPeer = async (userId: string) => {
    try {
      await api.delete(`/users/${userId}/block`);
      await loadAccountData();
      setMsg('User unblocked.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const confirmLogoutAll = () => {
    Alert.alert('Sign out all devices?', 'This logs out FlipZo everywhere including this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out everywhere',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.post('/auth/logout-all');
          } finally {
            await logout();
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <Text style={styles.topTitle}>Settings &amp; Security</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {err ? <Text style={styles.errText}>{err}</Text> : null}
        {msg ? <Text style={styles.okText}>{msg}</Text> : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Profile Details</Text>
          <TextInput
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Full Name"
            style={styles.input}
          />
          <TextInput
            value={preferredArea}
            onChangeText={setPreferredArea}
            placeholder="Preferred Meetup Area (e.g. Andheri West)"
            style={styles.input}
          />
          <Pressable onPress={saveProfileInfo} disabled={busy} style={styles.primaryBtn}>
            <Text style={styles.primaryText}>Save Profile Info</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Notification Preferences</Text>
          {(
            [
              { key: 'push', label: 'Instant Match Alerts' },
              { key: 'nearbyAlerts', label: 'Nearby Broadcast Radar' },
              { key: 'chatAlerts', label: 'Meetup Chat Messages' },
              { key: 'email', label: 'Email & Security Receipts' },
            ] as const
          ).map((item) => (
            <View key={item.key} style={styles.prefRow}>
              <Text style={styles.prefLabel}>{item.label}</Text>
              <Switch
                value={prefs[item.key]}
                onValueChange={() => void togglePref(item.key)}
                trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
                thumbColor={prefs[item.key] ? Colors.primary : '#F8FAFC'}
              />
            </View>
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Device &amp; Account Security</Text>
          <Text style={styles.muted}>
            Your FlipZo app stays logged in until you sign out. Use the button below if you ever lose your phone.
          </Text>
          <Pressable onPress={confirmLogoutAll} style={styles.dangerOutlineBtn}>
            <Text style={styles.dangerOutlineText}>Sign Out All Devices</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Change Password (Optional)</Text>
          <TextInput
            value={currentPassword}
            onChangeText={setCurrentPassword}
            secureTextEntry
            placeholder="Current password"
            style={styles.input}
          />
          <TextInput
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
            placeholder="New password (min 8 chars, 1 capital, 1 number)"
            style={styles.input}
          />
          <Pressable onPress={handlePasswordChange} disabled={busy} style={styles.primaryBtn}>
            {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryText}>Update Password</Text>}
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Active Login Sessions ({sessions.length})</Text>
          {sessions.length === 0 ? (
            <Text style={styles.muted}>No active sessions loaded yet.</Text>
          ) : (
            sessions.map((s) => {
              const sid = s.id || s._id || '';
              return (
                <View key={sid || s.createdAt} style={styles.blockRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.prefLabel} numberOfLines={1}>
                      {s.userAgent || 'FlipZo Mobile / Web'}
                    </Text>
                    <Text style={styles.muted}>{s.ipAddress || 'Trusted Device'}</Text>
                  </View>
                  {sid ? (
                    <Pressable onPress={() => void revokeSession(sid)} style={styles.unblockBtn}>
                      <Text style={styles.unblockText}>Revoke</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>My Safety Reports ({reports.length})</Text>
          {reports.length === 0 ? (
            <Text style={styles.muted}>No safety reports filed.</Text>
          ) : (
            reports.map((r) => (
              <View key={r.id} style={styles.blockRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.prefLabel}>{r.reportCode} · {r.category}</Text>
                </View>
                <Text style={styles.unblockText}>{r.status}</Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Blocked Users ({blockedUsers.length})</Text>
          {blockedUsers.length === 0 ? (
            <Text style={styles.muted}>You have not blocked any users.</Text>
          ) : (
            blockedUsers.map((b) => (
              <View key={b.id} style={styles.blockRow}>
                <Text style={styles.prefLabel}>{b.name}</Text>
                <Pressable onPress={() => void unblockPeer(b.id)} style={styles.unblockBtn}>
                  <Text style={styles.unblockText}>Unblock</Text>
                </Pressable>
              </View>
            ))
          )}
        </View>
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
  topTitle: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  okText: { backgroundColor: Colors.successBg, color: Colors.success, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  card: { backgroundColor: '#FFF', borderRadius: 20, padding: 16, gap: 10, borderWidth: 1, borderColor: Colors.border },
  sectionTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  muted: { fontSize: 12, color: Colors.textMuted, lineHeight: 18 },
  prefRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  prefLabel: { fontSize: 13, fontWeight: '700', color: Colors.navy },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: Colors.navy,
  },
  primaryBtn: { backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: '#FFF', fontWeight: '800', fontSize: 13 },
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    backgroundColor: Colors.dangerBg,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  dangerOutlineText: { color: Colors.danger, fontWeight: '800', fontSize: 13 },
  blockRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  unblockBtn: { backgroundColor: Colors.primarySoft, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  unblockText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
});
