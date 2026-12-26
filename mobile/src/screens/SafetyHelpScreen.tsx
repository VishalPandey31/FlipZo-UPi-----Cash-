import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { downloadAndOpenComplaintPdf } from '../utils/complaintPdf';

interface MyComplaintRow {
  id: string;
  complaintCode: string;
  reasonCode: string;
  disputedAmount?: number;
  description: string;
  status: string;
  createdAt: string;
  accusedName?: string;
  exchangeCode?: string;
  pdfUrl: string;
}

const RULES = [
  {
    icon: 'sunny-outline' as const,
    title: 'Meet in Daylight at Public Places',
    desc: 'Always meet at metro stations, shopping malls, bank branches, or busy commercial cafes — never isolated lanes or private homes.',
  },
  {
    icon: 'phone-portrait-outline' as const,
    title: 'Verify UPI in Your Official Bank App',
    desc: 'Never trust screenshots or SMS alone. Always check your GPay, PhonePe, Paytm, or bank app balance before handing over cash notes.',
  },
  {
    icon: 'lock-closed-outline' as const,
    title: 'Never Share PINs, Passwords or Login OTP',
    desc: 'Only share the 4-digit Meetup OTP face-to-face. Nobody from FlipZo will ever ask for your UPI PIN or banking OTP.',
  },
  {
    icon: 'camera-outline' as const,
    title: 'Zero-Loophole Cross-Proof & Face Check',
    desc: 'Verify counterparty KYC legal name matches their UPI sender name. Cancel immediately if a 3rd-party/mule QR is presented.',
  },
];

export function SafetyHelpScreen({
  navigation,
}: {
  navigation: { goBack: () => void; navigate: (screen: string) => void };
}) {
  const [myComplaints, setMyComplaints] = useState<MyComplaintRow[]>([]);
  const [loadingReports, setLoadingReports] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadMyComplaints = useCallback(async () => {
    try {
      const res = await api.get('/ai/complaints/my');
      setMyComplaints(res.data?.data?.complaints || []);
    } catch {
      // Keep non-fatal if offline or guest
    } finally {
      setLoadingReports(false);
    }
  }, []);

  useEffect(() => {
    void loadMyComplaints();
  }, [loadMyComplaints]);

  const openPdf = async (row: MyComplaintRow) => {
    setDownloadingId(row.id);
    try {
      await downloadAndOpenComplaintPdf(row.pdfUrl, row.complaintCode);
    } catch (e) {
      Alert.alert('PDF Error', getApiErrorMessage(e));
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={navigation.goBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <Text style={styles.topTitle}>Safety First &amp; Help</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.heroCard}>
          <View style={styles.shieldBox}>
            <Ionicons name="shield-checkmark" size={34} color="#FFF" />
          </View>
          <Text style={styles.heroTitle}>Safety First 🔒</Text>
          <Text style={styles.heroSub}>
            Pure P2P coordination — FlipZo never holds funds or touches your bank account. Stay smart on every meetup.
          </Text>
        </View>

        <View style={styles.warnCard}>
          <Ionicons name="warning" size={20} color="#B45309" />
          <Text style={styles.warnText}>
            Important: FlipZo connects verified peers and enforces OTP + geofence + AI proof checks, but direct handover happens strictly peer-to-peer.
          </Text>
        </View>

        {RULES.map((r) => (
          <View key={r.title} style={styles.ruleCard}>
            <View style={styles.ruleIcon}>
              <Ionicons name={r.icon} size={20} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ruleTitle}>{r.title}</Text>
              <Text style={styles.ruleDesc}>{r.desc}</Text>
            </View>
          </View>
        ))}

        <Pressable onPress={() => navigation.navigate('AiConcierge')} style={styles.primaryBtn}>
          <Ionicons name="chatbubbles" size={18} color="#FFF" />
          <Text style={styles.primaryBtnText}>Contact FlipZo AI Support / Callback</Text>
        </Pressable>

        {/* User's Filed Fraud & Dispute PDF Dossiers */}
        <View style={styles.reportsSection}>
          <View style={styles.reportsHeaderRow}>
            <Text style={styles.reportsHeading}>My Fraud &amp; Dispute PDFs ({myComplaints.length})</Text>
            <Pressable onPress={() => void loadMyComplaints()}>
              <Ionicons name="refresh" size={17} color={Colors.primary} />
            </Pressable>
          </View>
          {loadingReports ? (
            <ActivityIndicator size="small" color={Colors.primary} />
          ) : myComplaints.length === 0 ? (
            <Text style={styles.reportsEmpty}>
              No fraud complaints filed. If any peer cheats you, report in FlipZo AI Support or Match Room to auto-generate an official Cyber-Cell PDF.
            </Text>
          ) : (
            myComplaints.map((c) => (
              <View key={c.id} style={styles.reportCard}>
                <View style={styles.reportsHeaderRow}>
                  <Text style={styles.reportCode}>{c.complaintCode}</Text>
                  <View style={styles.reportStatusPill}>
                    <Text style={styles.reportStatusText}>{c.status}</Text>
                  </View>
                </View>
                <Text style={styles.reportMeta}>
                  {new Date(c.createdAt).toLocaleString()} · {c.reasonCode}
                  {c.disputedAmount ? ` · ${formatINR(c.disputedAmount)}` : ''}
                </Text>
                <Text style={styles.reportMeta}>
                  Counterparty: {c.accusedName || 'Under Investigation'}
                  {c.exchangeCode ? ` · ${c.exchangeCode}` : ''}
                </Text>
                <Text style={styles.reportDesc} numberOfLines={3}>
                  {c.description}
                </Text>
                <Pressable
                  onPress={() => void openPdf(c)}
                  disabled={downloadingId === c.id}
                  style={styles.pdfBtn}
                >
                  <Ionicons name="document-text-outline" size={15} color="#FFF" />
                  <Text style={styles.pdfBtnText}>
                    {downloadingId === c.id ? 'Downloading PDF...' : 'Download Complaint PDF'}
                  </Text>
                </Pressable>
              </View>
            ))
          )}
        </View>

        <Pressable
          onPress={() => void Linking.openURL('https://cybercrime.gov.in')}
          style={styles.emergencyBtn}
        >
          <Ionicons name="call" size={18} color={Colors.danger} />
          <Text style={styles.emergencyText}>National Cyber Crime Helpline (1930 / cybercrime.gov.in)</Text>
        </Pressable>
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
  scroll: { padding: 16, gap: 12, paddingBottom: 32 },
  heroCard: {
    backgroundColor: Colors.card,
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 8,
  },
  shieldBox: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { fontSize: 22, fontWeight: '900', color: Colors.navy },
  heroSub: { fontSize: 13, color: Colors.textMuted, textAlign: 'center', lineHeight: 19 },
  warnCard: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 16,
    padding: 14,
  },
  warnText: { flex: 1, fontSize: 12, color: '#92400E', fontWeight: '600', lineHeight: 17 },
  ruleCard: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: Colors.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  ruleIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleTitle: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  ruleDesc: { fontSize: 12, color: Colors.textMuted, marginTop: 3, lineHeight: 17 },
  primaryBtn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  emergencyBtn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emergencyText: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  reportsSection: {
    backgroundColor: Colors.card,
    borderRadius: 18,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  reportsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reportsHeading: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  reportsEmpty: { fontSize: 12, color: Colors.textMuted, lineHeight: 17 },
  reportCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: 14,
    padding: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  reportCode: { fontSize: 13, fontWeight: '900', color: Colors.danger },
  reportStatusPill: {
    backgroundColor: '#FFF',
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  reportStatusText: { fontSize: 10, fontWeight: '900', color: Colors.navy },
  reportMeta: { fontSize: 11, fontWeight: '700', color: '#475569' },
  reportDesc: { fontSize: 12, color: Colors.navy, marginTop: 2 },
  pdfBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingVertical: 9,
  },
  pdfBtnText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
});
