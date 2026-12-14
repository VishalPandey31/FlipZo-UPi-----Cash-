import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors, formatINR } from '../theme/colors';
import { ExchangeDirection } from '../types';

interface FraudShieldChecklistProps {
  counterpartyName: string;
  agreedAmount: number;
  direction: ExchangeDirection;
  onReadyChange: (ready: boolean) => void;
  onNameMismatchCancel?: () => void;
}

export function FraudShieldChecklist({
  counterpartyName,
  agreedAmount,
  direction,
  onReadyChange,
  onNameMismatchCancel,
}: FraudShieldChecklistProps) {
  const [checks, setChecks] = useState({
    publicSpot: false,
    bankNameMatched: false,
    bankCreditConfirmed: false,
    notesVerified: false,
  });

  const allChecked =
    checks.publicSpot &&
    checks.bankNameMatched &&
    checks.bankCreditConfirmed &&
    checks.notesVerified;
  const checkedCount = Object.values(checks).filter(Boolean).length;

  useEffect(() => {
    onReadyChange(allChecked);
  }, [allChecked, onReadyChange]);

  const items: Array<{ key: keyof typeof checks; title: string; detail: string }> = [
    {
      key: 'publicSpot',
      title: 'Verified Public Meetup Spot (CCTV)',
      detail: 'Exchanging in a crowded metro gate, mall, or bank ATM lobby.',
    },
    {
      key: 'bankNameMatched',
      title: `UPI / Bank Name Matches "${counterpartyName}"`,
      detail: `Check GPay/PhonePe/Paytm banking name matches ${counterpartyName}. Never pay a 3rd-party or friend QR.`,
    },
    {
      key: 'bankCreditConfirmed',
      title:
        direction === 'CASH_TO_UPI'
          ? 'Own Bank SMS / UPI Credit Verified'
          : 'UPI Paid Directly to Counterparty',
      detail:
        direction === 'CASH_TO_UPI'
          ? `Confirm ${formatINR(agreedAmount)} credited inside YOUR banking app before handing over cash.`
          : `Confirm cash notes first, then pay directly to ${counterpartyName}.`,
    },
    {
      key: 'notesVerified',
      title: 'Physical Cash Count & RBI Thread Checked',
      detail: 'Count every currency note carefully before tapping Confirm Exchange.',
    },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Ionicons name="shield-checkmark" size={16} color={Colors.success} />
          <Text style={styles.headerTitle}>FRAUD-SHIELD CHECKLIST</Text>
        </View>
        <View style={[styles.countPill, allChecked ? styles.countOk : styles.countWarn]}>
          <Text style={[styles.countText, allChecked ? { color: '#FFF' } : { color: Colors.warning }]}>
            {checkedCount}/4 Checked
          </Text>
        </View>
      </View>

      {items.map((item) => {
        const checked = checks[item.key];
        return (
          <Pressable
            key={item.key}
            onPress={() => setChecks((p) => ({ ...p, [item.key]: !p[item.key] }))}
            style={[styles.itemCard, checked && styles.itemChecked]}
          >
            <Ionicons
              name={checked ? 'checkbox' : 'square-outline'}
              size={20}
              color={checked ? Colors.success : '#94A3B8'}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.itemTitle}>{item.title}</Text>
              <Text style={styles.itemDetail}>{item.detail}</Text>
            </View>
          </Pressable>
        );
      })}

      {onNameMismatchCancel && (
        <Pressable onPress={onNameMismatchCancel} style={styles.mismatchBtn}>
          <Ionicons name="close-circle-outline" size={16} color={Colors.danger} />
          <Text style={styles.mismatchText}>Banking Name Match Nahi Hua? Cancel Exchange</Text>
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
