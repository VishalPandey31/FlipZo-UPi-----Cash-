import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../theme/colors';

export function LegalInfoScreen({
  navigation,
}: {
  navigation: { goBack: () => void };
}) {
  const [tab, setTab] = useState<'how' | 'terms' | 'privacy'>('how');

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={navigation.goBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <Text style={styles.topTitle}>How It Works &amp; Legal</Text>
      </View>

      <View style={styles.tabRow}>
        {[
          { id: 'how' as const, label: 'How It Works' },
          { id: 'terms' as const, label: 'Terms & RBI Note' },
          { id: 'privacy' as const, label: 'Privacy Policy' },
        ].map((t) => (
          <Pressable
            key={t.id}
            onPress={() => setTab(t.id)}
            style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {tab === 'how' && (
          <View style={styles.card}>
            <Text style={styles.h1}>How FlipZo Works</Text>
            {[
              {
                t: '1. Choose Direction & Amount',
                d: 'Select "I Have Cash → Need UPI" or "I Have UPI → Need Cash" and enter ₹100 to ₹50,000.',
              },
              {
                t: '2. Privacy-Protected Discovery',
                d: 'Search within 1–25 km radius. FlipZo blurs exact coordinates during discovery to protect your safety.',
              },
              {
                t: '3. Meet in Public & Verify OTP',
                d: 'Use Protected Chat, verify the 4-digit Meetup OTP within the 200m geofence, and pass Mutual Face Check.',
              },
              {
                t: '4. AI Proof Audit & Biometric Confirm',
                d: 'Exchange directly peer-to-peer, complete live cross-photos + biometric thumb confirmation.',
              },
            ].map((s) => (
              <View key={s.t} style={styles.block}>
                <Text style={styles.h2}>{s.t}</Text>
                <Text style={styles.p}>{s.d}</Text>
              </View>
            ))}
          </View>
        )}

        {tab === 'terms' && (
          <View style={styles.card}>
            <Text style={styles.h1}>Terms &amp; Regulatory Disclosure</Text>
            <Text style={styles.p}>
              1. Pure Coordination Platform: FlipZo is strictly a peer discovery and meetup coordination tool. FlipZo does NOT operate as a bank, NBFC, payment aggregator, wallet, or escrow intermediary.
            </Text>
            <Text style={styles.p}>
              2. Direct P2P Settlement: All cash notes and UPI transfers occur directly between participants using their own regulated UPI apps and cash. FlipZo never holds custody of funds.
            </Text>
            <Text style={styles.p}>
              3. Zero Third-Party / Mule Rule: Both parties must settle strictly from bank/UPI accounts matching their KYC-verified legal name. Accounts violating anti-fraud rules face permanent device/identity blacklisting.
            </Text>
          </View>
        )}

        {tab === 'privacy' && (
          <View style={styles.card}>
            <Text style={styles.h1}>Privacy &amp; Data Encryption</Text>
            <Text style={styles.p}>
              1. KYC Vault Encryption: Aadhaar, PAN, and verification selfies are encrypted at rest using AES-256-GCM and stored privately away from public URLs.
            </Text>
            <Text style={styles.p}>
              2. Contact Masking: Protected room chat automatically redacts phone numbers and raw UPI IDs unless needed during verified room handover.
            </Text>
            <Text style={styles.p}>
              3. Approximate GPS Zones: Nearby map pins intentionally apply privacy jitter until a match invitation is accepted.
            </Text>
          </View>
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
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.card,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backBtn: { padding: 6, borderRadius: 10, backgroundColor: Colors.primarySoft },
  topTitle: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  tabRow: {
    flexDirection: 'row',
    padding: 8,
    gap: 6,
    backgroundColor: Colors.card,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: '#F1F5F9' },
  tabBtnActive: { backgroundColor: Colors.primary },
  tabText: { fontSize: 11, fontWeight: '800', color: Colors.textMuted },
  tabTextActive: { color: '#FFF' },
  scroll: { padding: 16, paddingBottom: 32 },
  card: {
    backgroundColor: Colors.card,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 12,
  },
  block: { gap: 3, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', paddingBottom: 10 },
  h1: { fontSize: 18, fontWeight: '900', color: Colors.navy },
  h2: { fontSize: 14, fontWeight: '800', color: Colors.primaryDark },
  p: { fontSize: 13, color: Colors.textMuted, lineHeight: 19 },
});
