import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../theme/colors';

const SLIDES = [
  {
    badge: 'Step 1 · Hyperlocal Radar',
    title: 'Cash ↔ UPI\nWithin Minutes',
    subtitle:
      'Discover verified people near metros, malls, and bank lobbies who need what you have. FlipZo never holds or pools your money.',
    bullets: [
      'Real-time GPS radar & approximate privacy pins',
      '2-way matching: Cash → UPI and UPI → Cash',
      'Public daylight CCTV meetup spots only',
    ],
    icon: 'location' as const,
    color: Colors.primary,
  },
  {
    badge: 'Step 2 · Real Identity Trust',
    title: 'Verified Peers\nZero Guesswork',
    subtitle:
      'Browse nearby availability freely first, then complete quick Gmail OTP, Phone OTP & Aadhaar/PAN KYC once to unlock exchanges.',
    bullets: [
      'AES-256 encrypted KYC vault (admin/govt verified)',
      '4-digit Meetup OTP locked within 200m live GPS',
      '2-step active selfie liveness & blacklist check',
    ],
    icon: 'shield-checkmark' as const,
    color: '#059669',
  },
  {
    badge: 'Step 3 · Zero-Loophole Safety',
    title: 'AI Proof Guardian\n& Thumb Lock',
    subtitle:
      'Gemini AI audits exact ₹ amount & legal name on live handover proofs, sealed with your phone Fingerprint / FaceID.',
    bullets: [
      'Cross-capture live camera handover photos',
      'Duplicate screenshot & mule-name block',
      '1-tap Partial Fraud Freeze + Cyber-Cell PDF',
    ],
    icon: 'finger-print' as const,
    color: '#4F46E5',
  },
] as const;

export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const slide = SLIDES[step];
  const isLast = step === SLIDES.length - 1;

  const handleNext = async () => {
    await Haptics.selectionAsync().catch(() => undefined);
    if (isLast) {
      onDone();
    } else {
      setStep((s) => s + 1);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topRow}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Ionicons name="flash" size={18} color="#FFF" />
          </View>
          <Text style={styles.brandText}>FlipZo</Text>
        </View>
        {!isLast ? (
          <Pressable onPress={onDone} style={styles.skipBtn}>
            <Text style={styles.skipText}>Skip</Text>
          </Pressable>
        ) : (
          <View style={styles.badgeChip}>
            <Text style={styles.badgeChipText}>Ready</Text>
          </View>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.center}>
        <View style={styles.card}>
          <View style={[styles.iconCircle, { backgroundColor: slide.color }]}>
            <Ionicons name={slide.icon} size={38} color="#FFF" />
          </View>

          <View style={styles.stepPill}>
            <Text style={styles.stepPillText}>{slide.badge}</Text>
          </View>

          <Text style={styles.title}>{slide.title}</Text>
          <Text style={styles.subtitle}>{slide.subtitle}</Text>

          <View style={styles.bulletBox}>
            {slide.bullets.map((b) => (
              <View key={b} style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={17} color="#10B981" />
                <Text style={styles.bulletText}>{b}</Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <View style={styles.dots}>
          {SLIDES.map((s, idx) => (
            <View
              key={s.badge}
              style={[
                styles.dot,
                idx === step ? styles.dotActive : styles.dotIdle,
              ]}
            />
          ))}
        </View>

        <View style={styles.btnRow}>
          {step > 0 && (
            <Pressable
              onPress={() => setStep((s) => Math.max(0, s - 1))}
              style={styles.backBtn}
            >
              <Ionicons name="arrow-back" size={18} color={Colors.navy} />
            </Pressable>
          )}
          <Pressable onPress={handleNext} style={styles.nextBtn}>
            <Text style={styles.nextText}>{isLast ? 'Get Started' : 'Next'}</Text>
            <Ionicons name="arrow-forward" size={18} color="#FFF" />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F6F3FF' },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { fontSize: 20, fontWeight: '900', color: Colors.navy },
  skipBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  skipText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark },
  badgeChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: '#D1FAE5',
  },
  badgeChipText: { fontSize: 11, fontWeight: '800', color: '#065F46' },
  center: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 28,
    padding: 24,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    shadowColor: '#5B21B6',
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
    alignItems: 'center',
  },
  iconCircle: {
    width: 78,
    height: 78,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  stepPill: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    marginBottom: 12,
  },
  stepPillText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  title: {
    fontSize: 26,
    fontWeight: '900',
    color: Colors.navy,
    textAlign: 'center',
    lineHeight: 32,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 10,
  },
  bulletBox: {
    width: '100%',
    marginTop: 18,
    backgroundColor: '#F8FAFC',
    borderRadius: 18,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  bulletRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  bulletText: { flex: 1, fontSize: 12, fontWeight: '700', color: Colors.navy },
  footer: { paddingHorizontal: 20, paddingBottom: 24, gap: 16 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dot: { height: 8, borderRadius: 99 },
  dotActive: { width: 26, backgroundColor: Colors.primary },
  dotIdle: { width: 8, backgroundColor: '#CBD5E1' },
  btnRow: { flexDirection: 'row', gap: 10 },
  backBtn: {
    width: 52,
    borderRadius: 16,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextBtn: {
    flex: 1,
    backgroundColor: Colors.primary,
    borderRadius: 16,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  nextText: { color: '#FFF', fontSize: 16, fontWeight: '900' },
});
