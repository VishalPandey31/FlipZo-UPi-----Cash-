import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { dismissActiveDispatchPopup } from './LiveMatchPopupModal';
import { api } from '../services/api';
import { Colors } from '../theme/colors';

export function ProgressiveKycModal({ onOpenVerification }: { onOpenVerification: () => void }) {
  const { user, kycPromptVisible, closeKycPrompt, refreshUser } = useAuth();
  const [pendingReview, setPendingReview] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');

  const phoneDone = Boolean(user?.verificationStatus?.phoneVerified);
  const emailDone = Boolean(user?.verificationStatus?.emailVerified);
  const identityDone = Boolean(user?.verificationStatus?.identityVerified);
  const completedCount = (phoneDone ? 1 : 0) + (emailDone ? 1 : 0) + (identityDone ? 1 : 0);

  const checkLiveStatus = async () => {
    setChecking(true);
    setNotice('');
    try {
      const [res] = await Promise.all([api.get('/verification/status'), refreshUser()]);
      const subs = (res.data?.data?.submissions || []) as Array<{ type: string; status: string }>;
      const latest = subs.find((s) => s.type === 'FULL_KYC' || s.type === 'IDENTITY_KYC');
      setPendingReview(
        Boolean(!res.data?.data?.verificationStatus?.identityVerified && latest?.status === 'PENDING')
      );
      if (res.data?.data?.verificationStatus?.identityVerified) {
        setNotice('Approved! Tap Continue to activate your exchange.');
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (kycPromptVisible) {
      void checkLiveStatus();
    }
  }, [kycPromptVisible]);

  return (
    <Modal visible={kycPromptVisible} transparent animationType="slide" onRequestClose={closeKycPrompt}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.iconBox}>
              <Ionicons
                name={pendingReview ? 'time' : 'shield-checkmark'}
                size={22}
                color="#FFF"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>Verify as You Go · {completedCount} of 3 Complete</Text>
              <Text style={styles.title}>
                {pendingReview ? 'Verification Under Review' : 'Unlock Eligible Exchange Access'}
              </Text>
            </View>
            <Pressable onPress={closeKycPrompt} style={{ padding: 4 }}>
              <Ionicons name="close" size={22} color="#64748B" />
            </Pressable>
          </View>

          <View style={styles.progressBox}>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  { width: `${Math.max(10, Math.round((completedCount / 3) * 100))}%` },
                ]}
              />
            </View>
            <View style={styles.stepLabels}>
              <Text style={[styles.stepTag, phoneDone && { color: Colors.success }]}>
                {phoneDone ? '✓ Phone' : '○ Phone'}
              </Text>
              <Text style={[styles.stepTag, emailDone && { color: Colors.success }]}>
                {emailDone ? '✓ Email' : '○ Email'}
              </Text>
              <Text style={[styles.stepTag, identityDone && { color: Colors.success }]}>
                {identityDone ? '✓ KYC' : pendingReview ? '◔ Review' : '○ Aadhaar/PAN'}
              </Text>
            </View>
          </View>

          {pendingReview ? (
            <View style={styles.pendingCard}>
              <Text style={styles.pendingTitle}>Documents are currently under review</Text>
              <Text style={styles.pendingSub}>
                You don&apos;t need to upload again. Once approved, this verified profile works across all future exchanges.
              </Text>
              {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}
              <Pressable onPress={checkLiveStatus} disabled={checking} style={styles.refreshBtn}>
                {checking ? (
                  <ActivityIndicator size="small" color={Colors.warning} />
                ) : (
                  <Ionicons name="refresh" size={14} color={Colors.warning} />
                )}
                <Text style={styles.refreshText}>{checking ? 'Checking...' : 'Refresh Status'}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.benefitsCard}>
              {[
                'Build your verified trust profile',
                'Unlock eligible Cash ↔ UPI exchange access',
                'Get higher limits where permitted',
                'Verify once — skip repeat document checks later',
              ].map((b) => (
                <View key={b} style={styles.benefitRow}>
                  <Ionicons name="checkmark-circle" size={16} color={Colors.success} />
                  <Text style={styles.benefitText}>{b}</Text>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.mandatoryNote}>
            Identity verification is mandatory before activating a live exchange. Documents stay AES-256 encrypted.
          </Text>

          <View style={styles.btnRow}>
            {!identityDone && !pendingReview && (
              <Pressable
                onPress={() => {
                  dismissActiveDispatchPopup();
                  closeKycPrompt();
                  onOpenVerification();
                }}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryText}>Complete Quick Verification →</Text>
              </Pressable>
            )}
            <Pressable onPress={closeKycPrompt} style={styles.secondaryBtn}>
              <Text style={styles.secondaryText}>{identityDone ? 'Continue' : 'Back to Map'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  sheet: {
    backgroundColor: '#FFF',
    borderRadius: 26,
    padding: 18,
    gap: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kicker: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark, textTransform: 'uppercase' },
  title: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  progressBox: { backgroundColor: Colors.primaryLight, borderRadius: 14, padding: 10, gap: 8 },
  track: { height: 7, backgroundColor: '#DDD6FE', borderRadius: 99, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: Colors.primary, borderRadius: 99 },
  stepLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  stepTag: { fontSize: 11, fontWeight: '800', color: Colors.textMuted },
  pendingCard: {
    backgroundColor: Colors.warningBg,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    gap: 6,
  },
  pendingTitle: { fontSize: 13, fontWeight: '800', color: Colors.warning },
  pendingSub: { fontSize: 12, color: '#78350F', lineHeight: 17 },
  noticeText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  refreshBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  refreshText: { fontSize: 11, fontWeight: '800', color: Colors.warning },
  benefitsCard: { backgroundColor: '#F8FAFC', borderRadius: 16, padding: 12, gap: 8 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  benefitText: { flex: 1, fontSize: 12, fontWeight: '600', color: Colors.navy },
  mandatoryNote: { fontSize: 11, color: Colors.textMuted, lineHeight: 16 },
  btnRow: { gap: 8 },
  primaryBtn: { backgroundColor: Colors.primary, borderRadius: 16, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: '#FFF', fontWeight: '900', fontSize: 14 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryText: { color: Colors.textMuted, fontWeight: '800', fontSize: 13 },
});
