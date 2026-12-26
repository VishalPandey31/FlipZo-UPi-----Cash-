import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { triggerManualUpdateCheck } from '../components/AppUpdateModal';
import { AvatarStudioModal } from '../components/AvatarStudioModal';
import { DialogTone, FlipZoDialogModal } from '../components/FlipZoDialogModal';
import { CURRENT_APP_VERSION, resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR, formatUserRating } from '../theme/colors';

export function ProfileScreen({
  navigation,
}: {
  navigation?: { navigate: (screen: string) => void };
}) {
  const { user, refreshUser, logout } = useAuth();
  const [history, setHistory] = useState<
    Array<{
      id: string;
      exchangeCode: string;
      agreedAmount: number;
      completionStatus: string;
      direction: string;
    }>
  >([]);
  const [refreshing, setRefreshing] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarStudioOpen, setAvatarStudioOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [editName, setEditName] = useState(user?.name || '');

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.profileImage]);
  const [editArea, setEditArea] = useState(user?.preferredMeetupArea || '');
  const [editUpi, setEditUpi] = useState(user?.boundUpiId || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [dialog, setDialog] = useState<{
    visible: boolean;
    tone: DialogTone;
    icon?: keyof typeof Ionicons.glyphMap;
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel?: string;
    onConfirm?: () => void;
  }>({
    visible: false,
    tone: 'violet',
    title: '',
    message: '',
    confirmLabel: 'OK',
  });

  const saveProfileAndUpi = async () => {
    setSavingProfile(true);
    setProfileNotice('');
    try {
      await api.patch('/profile', {
        name: editName.trim() || user?.name,
        preferredMeetupArea: editArea.trim(),
      });
      if (editUpi.trim() && editUpi.trim().toLowerCase() !== (user?.boundUpiId || '').toLowerCase()) {
        await api.patch('/verification/upi', { primaryUpiId: editUpi.trim().toLowerCase() });
      }
      await refreshUser();
      setProfileNotice('Profile & bound UPI saved!');
    } catch (e) {
      setDialog({
        visible: true,
        tone: 'danger',
        icon: 'alert-circle-outline',
        title: 'Update Failed',
        message: getApiErrorMessage(e),
        confirmLabel: 'OK',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.get('/exchanges/history?limit=10');
      setHistory(res.data?.data?.exchanges || []);
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshUser(), loadHistory()]);
    setRefreshing(false);
  };

  const isPhotoLocked = Boolean(user?.profilePhotoLocked || user?.profileImage);

  const openOneTimeAvatarStudio = () => {
    if (isPhotoLocked) {
      setDialog({
        visible: true,
        tone: 'success',
        icon: 'lock-closed',
        title: 'Profile Photo Locked',
        message:
          'For safety, your FlipZo profile photo can only be added once so peers can match your real face during every meetup.',
        confirmLabel: 'Got It',
      });
      return;
    }
    setAvatarStudioOpen(true);
  };

  const commitAvatarUpload = async (imageDataUrl: string) => {
    setAvatarBusy(true);
    setProfileNotice('');
    try {
      if (imageDataUrl.startsWith('data:image/')) {
        await api.post('/profile/avatar', { imageDataUrl });
      } else {
        const form = new FormData();
        form.append('avatar', {
          uri: imageDataUrl,
          type: 'image/jpeg',
          name: 'avatar.jpg',
        } as unknown as Blob);
        await api.post('/profile/avatar', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }
      setAvatarFailed(false);
      await refreshUser();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setAvatarStudioOpen(false);
      setProfileNotice('Profile photo saved & permanently locked! 🔒');
    } catch (e) {
      setDialog({
        visible: true,
        tone: 'danger',
        icon: 'alert-circle-outline',
        title: 'Upload Failed',
        message: getApiErrorMessage(e),
        confirmLabel: 'OK',
      });
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveStudioAvatar = async (imageDataUrl: string) => {
    if (isPhotoLocked) {
      setDialog({
        visible: true,
        tone: 'success',
        icon: 'lock-closed',
        title: 'Profile Photo Locked',
        message: 'Your profile photo is already locked and cannot be changed.',
        confirmLabel: 'OK',
      });
      setAvatarStudioOpen(false);
      return;
    }
    setDialog({
      visible: true,
      tone: 'violet',
      icon: 'shield-checkmark',
      title: 'Lock Profile Photo Permanently?',
      message:
        'You can set your profile photo ONLY ONCE. Make sure your real face is clearly visible — peers match against this photo at meetups.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Yes, Lock Photo',
      onConfirm: () => {
        void commitAvatarUpload(imageDataUrl);
      },
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        <Text style={styles.pageHeader}>My Profile</Text>
        <View style={styles.profileCard}>
          <Pressable
            onPress={openOneTimeAvatarStudio}
            disabled={avatarBusy}
            style={styles.avatarRingOuter}
          >
            <View style={styles.avatar}>
              {avatarBusy ? (
                <ActivityIndicator color="#FFF" />
              ) : resolveMediaUrl(user?.profileImage) && !avatarFailed ? (
                <Image
                  source={{ uri: resolveMediaUrl(user?.profileImage)! }}
                  style={styles.avatarImg}
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <Text style={styles.avatarText}>{(user?.name?.[0] || 'F').toUpperCase()}</Text>
              )}
              <View style={[styles.camBadge, isPhotoLocked && { backgroundColor: Colors.success }]}>
                <Ionicons name={isPhotoLocked ? 'lock-closed' : 'camera'} size={11} color="#FFF" />
              </View>
            </View>
          </Pressable>
          <Pressable
            onPress={openOneTimeAvatarStudio}
            style={[
              styles.editAvatarPill,
              isPhotoLocked && { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0', borderWidth: 1 },
            ]}
          >
            <Ionicons
              name={isPhotoLocked ? 'lock-closed' : 'camera-outline'}
              size={13}
              color={isPhotoLocked ? '#047857' : Colors.primaryDark}
            />
            <Text style={[styles.editAvatarPillText, isPhotoLocked && { color: '#047857' }]}>
              {isPhotoLocked ? 'Profile Photo Locked (Permanent)' : 'Add Profile Photo (One-Time Only)'}
            </Text>
          </Pressable>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.name}>{user?.verifiedLegalName || user?.name}</Text>
            <Text style={styles.sub}>{user?.email || user?.phone}</Text>
            <View style={styles.badgeRow}>
              <View
                style={[
                  styles.tierBadge,
                  !(
                    user?.verificationStatus?.phoneVerified &&
                    user?.verificationStatus?.emailVerified &&
                    user?.verificationStatus?.identityVerified
                  ) && { backgroundColor: '#FEF3C7' },
                ]}
              >
                <Ionicons
                  name={
                    user?.verificationStatus?.phoneVerified &&
                    user?.verificationStatus?.emailVerified &&
                    user?.verificationStatus?.identityVerified
                      ? 'shield-checkmark'
                      : 'alert-circle'
                  }
                  size={12}
                  color={
                    user?.verificationStatus?.phoneVerified &&
                    user?.verificationStatus?.emailVerified &&
                    user?.verificationStatus?.identityVerified
                      ? Colors.success
                      : '#B45309'
                  }
                />
                <Text
                  style={[
                    styles.tierText,
                    !(
                      user?.verificationStatus?.phoneVerified &&
                      user?.verificationStatus?.emailVerified &&
                      user?.verificationStatus?.identityVerified
                    ) && { color: '#92400E' },
                  ]}
                >
                  {user?.verificationStatus?.phoneVerified &&
                  user?.verificationStatus?.emailVerified &&
                  user?.verificationStatus?.identityVerified
                    ? '3/3 VERIFIED'
                    : `${
                        (user?.verificationStatus?.phoneVerified ? 1 : 0) +
                        (user?.verificationStatus?.emailVerified ? 1 : 0) +
                        (user?.verificationStatus?.identityVerified ? 1 : 0)
                      }/3 KYC PENDING`}
                </Text>
              </View>
              <Text style={styles.repText}>
                ★ {formatUserRating(user?.reputation)} · {user?.reputation?.completedExchanges || 0} completed
              </Text>
            </View>
          </View>
        </View>

        {!user?.verificationStatus?.identityVerified && navigation && (
          <Pressable
            onPress={() => navigation.navigate('VerificationGate')}
            style={styles.verifyBanner}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.verifyTitle}>Build Trust &amp; Unlock Matches</Text>
              <Text style={styles.verifySub}>
                Complete quick Aadhaar + PAN KYC once to unlock eligible exchanges &amp; higher limits.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={Colors.primaryDark} />
          </Pressable>
        )}

        {navigation && (
          <View style={styles.menuCard}>
            {[
              { screen: 'VerificationGate', label: 'Identity Verification & KYC', icon: 'shield-checkmark-outline' as const },
              { screen: 'Notifications', label: 'Notifications & History', icon: 'notifications-outline' as const },
              { screen: 'AiConcierge', label: 'FlipZo AI Call & Chat Help', icon: 'chatbubbles-outline' as const },
              { screen: 'Settings', label: 'Settings & Security', icon: 'settings-outline' as const },
              { screen: 'SafetyHelp', label: 'Safety First & Emergency 1930', icon: 'heart-circle-outline' as const },
              { screen: 'LegalInfo', label: 'How It Works, Terms & Privacy', icon: 'document-text-outline' as const },
              ...(user?.role === 'ADMIN' || user?.role === 'SUPPORT'
                ? [{ screen: 'AdminConsole', label: 'Admin KYC & Fraud Console', icon: 'construct-outline' as const }]
                : []),
            ].map((item, idx) => (
              <Pressable
                key={item.screen}
                onPress={() => navigation.navigate(item.screen)}
                style={[styles.menuRow, idx > 0 && styles.menuRowBorder]}
              >
                <Ionicons name={item.icon} size={18} color={Colors.primary} />
                <Text style={styles.menuLabel}>{item.label}</Text>
                <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Edit Public Profile &amp; UPI</Text>
          {profileNotice ? (
            <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.success }}>{profileNotice}</Text>
          ) : null}
          <TextInput
            value={editName}
            onChangeText={setEditName}
            placeholder="Full Name"
            style={styles.inputField}
          />
          <TextInput
            value={editArea}
            onChangeText={setEditArea}
            placeholder="Preferred Public Meetup Area"
            style={styles.inputField}
          />
          <TextInput
            value={editUpi}
            onChangeText={(t) => setEditUpi(t.toLowerCase())}
            autoCapitalize="none"
            placeholder="Bound Primary UPI ID (e.g. name@oksbi)"
            style={styles.inputField}
          />
          <Pressable
            onPress={saveProfileAndUpi}
            disabled={savingProfile}
            style={styles.saveProfileBtn}
          >
            {savingProfile ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text style={styles.saveProfileText}>Save Profile &amp; Bind UPI</Text>
            )}
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Recent Exchanges ({history.length})</Text>
          {history.length === 0 ? (
            <Text style={styles.muted}>No completed or active exchanges yet.</Text>
          ) : (
            history.map((ex) => (
              <View key={ex.id} style={styles.histRow}>
                <View>
                  <Text style={styles.histCode}>{ex.exchangeCode}</Text>
                  <Text style={styles.muted}>{ex.direction}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.histAmt}>{formatINR(ex.agreedAmount)}</Text>
                  <Text style={styles.histStatus}>{ex.completionStatus}</Text>
                </View>
              </View>
            ))
          )}
        </View>

        <Pressable onPress={() => triggerManualUpdateCheck()} style={styles.updateRow}>
          <Ionicons name="cloud-download-outline" size={18} color={Colors.primary} />
          <Text style={styles.menuLabel}>Check for App Updates (v{CURRENT_APP_VERSION})</Text>
          <Ionicons name="refresh" size={16} color={Colors.primary} />
        </Pressable>

        <Pressable
          onPress={() =>
            setDialog({
              visible: true,
              tone: 'danger',
              icon: 'log-out-outline',
              title: 'Sign Out of FlipZo?',
              message:
                'Are you sure you want to log out? You can sign back in anytime using your mobile or Gmail OTP.',
              cancelLabel: 'Stay Signed In',
              confirmLabel: 'Sign Out',
              onConfirm: () => {
                void logout();
              },
            })
          }
          style={styles.logoutBtn}
        >
          <Ionicons name="log-out-outline" size={18} color={Colors.danger} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </Pressable>
      </ScrollView>

      <AvatarStudioModal
        visible={avatarStudioOpen}
        saving={avatarBusy}
        onClose={() => setAvatarStudioOpen(false)}
        onSaveAvatar={handleSaveStudioAvatar}
      />

      <FlipZoDialogModal
        visible={dialog.visible}
        tone={dialog.tone}
        icon={dialog.icon}
        title={dialog.title}
        message={dialog.message}
        cancelLabel={dialog.cancelLabel}
        confirmLabel={dialog.confirmLabel}
        onConfirm={dialog.onConfirm}
        onClose={() => setDialog((d) => ({ ...d, visible: false }))}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  pageHeader: { fontSize: 19, fontWeight: '900', color: Colors.navy, textAlign: 'center' },
  profileCard: {
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  avatarRingOuter: {
    padding: 4,
    borderRadius: 46,
    backgroundColor: '#EDE9FE',
    borderWidth: 2,
    borderColor: '#C4B5FD',
  },
  avatar: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: { width: 82, height: 82, borderRadius: 41 },
  editAvatarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
  },
  editAvatarPillText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  camBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#1E1B4B',
    borderWidth: 2,
    borderColor: '#FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FFF', fontSize: 22, fontWeight: '900' },
  name: { fontSize: 18, fontWeight: '900', color: Colors.navy },
  sub: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  tierBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.successBg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
  },
  tierText: { fontSize: 10, fontWeight: '800', color: Colors.success },
  repText: { fontSize: 11, fontWeight: '700', color: Colors.navy },
  verifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.primaryLight,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  verifyTitle: { fontSize: 14, fontWeight: '800', color: Colors.primaryDark },
  verifySub: { fontSize: 11, color: Colors.navy, marginTop: 2 },
  menuCard: { backgroundColor: '#FFF', borderRadius: 20, borderWidth: 1, borderColor: Colors.border, overflow: 'hidden' },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  menuRowBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  menuLabel: { flex: 1, fontSize: 13, fontWeight: '800', color: Colors.navy },
  card: { backgroundColor: '#FFF', borderRadius: 20, padding: 16, gap: 10, borderWidth: 1, borderColor: Colors.border },
  sectionTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  inputField: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: Colors.navy,
    backgroundColor: '#F8FAFC',
  },
  saveProfileBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveProfileText: { color: '#FFF', fontSize: 13, fontWeight: '800' },
  muted: { fontSize: 12, color: Colors.textMuted },
  histRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  histCode: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  histAmt: { fontSize: 14, fontWeight: '900', color: Colors.primaryDark },
  histStatus: { fontSize: 10, fontWeight: '700', color: Colors.textMuted },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.dangerBg,
    borderRadius: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
  },
  updateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  logoutText: { fontSize: 14, fontWeight: '800', color: Colors.danger },
});
