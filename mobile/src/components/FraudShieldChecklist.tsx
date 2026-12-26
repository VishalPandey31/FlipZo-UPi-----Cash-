import { Ionicons } from '@expo/vector-icons';
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors, formatINR } from '../theme/colors';
import { ExchangeDirection } from '../types';

interface FraudShieldChecklistProps {
  counterpartyName: string;
  agreedAmount: number;
  direction: ExchangeDirection;
  meetupSpotLabel?: string;
  kycVerified?: boolean;
  otpAndFaceReady?: boolean;
  aiProofsReady?: boolean;
  onReadyChange: (ready: boolean) => void;
  onNameMismatchCancel?: () => void;
}

export function FraudShieldChecklist({
  counterpartyName,
  agreedAmount,
  direction,
  meetupSpotLabel,
  kycVerified = true,
  otpAndFaceReady = false,
  aiProofsReady = false,
  onReadyChange,
  onNameMismatchCancel,
}: FraudShieldChecklistProps) {
  useEffect(() => {
    onReadyChange(true);
  }, [onReadyChange]);

  const items = [
    {
      key: 'publicSpot',
      ok: Boolean(meetupSpotLabel),
      title: 'Public Meetup Spot Set',
      detail: meetupSpotLabel
        ? `Agreed spot: ${meetupSpotLabel}`
        : 'Meet in a well-lit public metro, bank, or mall lobby.',
    },
    {
      key: 'kycName',
      ok: kycVerified,
      title: `KYC-Verified Account Holder: ${counterpartyName}`,
      detail: `Only send/accept ${formatINR(agreedAmount)} directly with ${counterpartyName} — never a 3rd-party account.`,
    },
    {
      key: 'otpFace',
      ok: otpAndFaceReady,
      title: 'Meetup OTP & Live Face Check',
      detail: otpAndFaceReady
        ? 'Verified in person by FlipZo Security.'
        : 'Automatically verified after 4-digit Meetup OTP and Face Check.',
    },
    {
      key: 'aiProofs',
      ok: aiProofsReady,
      title:
        direction === 'CASH_TO_UPI'
          ? 'AI Proof Guardian (UPI Credit & Cash Handover)'
          : 'AI Proof Guardian (UPI Receipt & Counted Cash)',
      detail: aiProofsReady
        ? 'All mutual handover proofs audited & approved by AI.'
        : 'Automatically verified once AI Proof Guardian passes above.',
    },
  ];

  const verifiedCount = items.filter((i) => i.ok).length;

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Ionicons name="shield-checkmark" size={16} color={Colors.success} />
          <Text style={styles.headerTitle}>AUTO SAFETY VERIFICATION</Text>
        </View>
        <View style={[styles.countPill, verifiedCount === 4 ? styles.countOk : styles.countWarn]}>
          <Text style={[styles.countText, verifiedCount === 4 ? { color: '#FFF' } : { color: Colors.success }]}>
            {verifiedCount}/4 Auto-Verified
          </Text>
        </View>
      </View>

      {items.map((item) => (
        <View key={item.key} style={[styles.itemCard, item.ok && styles.itemChecked]}>
          <Ionicons
            name={item.ok ? 'checkmark-circle' : 'time-outline'}
            size={19}
            color={item.ok ? Colors.success : '#94A3B8'}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.itemTitle}>{item.title}</Text>
            <Text style={styles.itemDetail}>{item.detail}</Text>
          </View>
        </View>
      ))}

      {onNameMismatchCancel && (
        <Pressable onPress={onNameMismatchCancel} style={styles.mismatchBtn}>
          <Ionicons name="close-circle-outline" size={16} color={Colors.danger} />
          <Text style={styles.mismatchText}>Bank Account Name Mismatch? Cancel Exchange</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    padding: 12,
    gap: 8,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { fontSize: 11, fontWeight: '800', color: '#065F46', letterSpacing: 0.5 },
  countPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
  countOk: { backgroundColor: '#059669' },
  countWarn: { backgroundColor: '#FEF3C7' },
  countText: { fontSize: 10, fontWeight: '800' },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FFF',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#D1FAE5',
  },
  itemChecked: { borderColor: '#34D399' },
  itemTitle: { fontSize: 12, fontWeight: '700', color: Colors.navy },
  itemDetail: { fontSize: 11, color: Colors.textMuted, marginTop: 2, lineHeight: 15 },
  mismatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    backgroundColor: Colors.dangerBg,
    paddingVertical: 9,
    marginTop: 2,
  },
  mismatchText: { fontSize: 12, fontWeight: '700', color: Colors.danger },
});
