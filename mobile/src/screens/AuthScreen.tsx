import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../services/api';
import { Colors } from '../theme/colors';

export function AuthScreen() {
  const { sendPhoneOtp, verifyPhoneOtpLogin, loginWithPassword, signupWithPassword } = useAuth();
  const [tab, setTab] = useState<'otp' | 'password' | 'signup'>('otp');

  // Phone OTP
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpName, setOtpName] = useState('');
  const [isNewOtpUser, setIsNewOtpUser] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [devOtpHint, setDevOtpHint] = useState('');

  // Password Login / Signup
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signupPassword, setSignupPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleSendOtp = async () => {
    if (!phone.trim() || busy || cooldown > 0) return;
    setErr('');
    setNotice('');
    setBusy(true);
    try {
      const res = await sendPhoneOtp(phone.trim());
      setOtpSent(true);
      setIsNewOtpUser(res.isNewUser);
      setCooldown(60);
      setNotice(res.message);
      if (res.devOtp) setDevOtpHint(res.devOtp);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      await verifyPhoneOtpLogin({
        phone: phone.trim(),
        otp: otp.trim(),
        ...(isNewOtpUser && otpName.trim() ? { name: otpName.trim() } : {}),
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async () => {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      await loginWithPassword(identifier.trim(), password);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async () => {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      await signupWithPassword({
        name: signupName.trim(),
        email: signupEmail.trim().toLowerCase(),
        phone: signupPhone.trim(),
        password: signupPassword,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brandRow}>
            <View style={styles.logoBadge}>
              <Ionicons name="flash" size={22} color="#FFF" />
            </View>
            <View>
              <Text style={styles.brandName}>FlipZo</Text>
              <Text style={styles.brandTag}>Cash ho ya UPI, Exchange karo!</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Welcome to FlipZo</Text>
            <Text style={styles.subheading}>
              Hyperlocal peer-to-peer Cash ↔ UPI matchmaking with live safety checks.
            </Text>

            <View style={styles.tabRow}>
              {[
                { id: 'otp' as const, label: 'Phone OTP' },
                { id: 'password' as const, label: 'Email Login' },
                { id: 'signup' as const, label: 'Sign Up' },
              ].map((t) => (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    setTab(t.id);
                    setErr('');
                    setNotice('');
                  }}
                  style={[styles.tabPill, tab === t.id && styles.tabPillActive]}
                >
                  <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {err ? (
              <View style={styles.errBox}>
                <Text style={styles.errText}>{err}</Text>
              </View>
            ) : null}

            {notice ? (
              <View style={styles.noticeBox}>
                <Text style={styles.noticeText}>{notice}</Text>
              </View>
            ) : null}

            {tab === 'otp' && (
              <View style={styles.form}>
                <Text style={styles.label}>Mobile Number (+91)</Text>
                <TextInput
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                  placeholder="Enter 10-digit mobile number"
                  style={styles.input}
                />

                {otpSent && (
                  <>
                    {isNewOtpUser && (
                      <>
                        <Text style={styles.label}>Your Full Name</Text>
                        <TextInput
                          value={otpName}
                          onChangeText={setOtpName}
                          placeholder="Full name as on Aadhaar"
                          style={styles.input}
                        />
                      </>
                    )}
                    <Text style={styles.label}>6-Digit SMS OTP</Text>
                    <TextInput
                      value={otp}
                      onChangeText={setOtp}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="123456"
                      style={styles.input}
                    />
                    {devOtpHint ? (
                      <Text style={styles.hint}>Local Dev OTP: {devOtpHint}</Text>
                    ) : null}
                  </>
                )}

                {!otpSent ? (
                  <Pressable onPress={handleSendOtp} disabled={busy} style={styles.primaryBtn}>
                    {busy ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Get Verification OTP</Text>
                    )}
                  </Pressable>
                ) : (
                  <View style={{ gap: 10 }}>
                    <Pressable onPress={handleVerifyOtp} disabled={busy} style={styles.primaryBtn}>
                      {busy ? (
                        <ActivityIndicator color="#FFF" />
                      ) : (
                        <Text style={styles.primaryBtnText}>Verify &amp; Continue</Text>
                      )}
                    </Pressable>
                    <Pressable
                      onPress={handleSendOtp}
                      disabled={cooldown > 0 || busy}
                      style={[styles.secondaryBtn, cooldown > 0 && { opacity: 0.55 }]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {cooldown > 0
                          ? `Resend OTP in 00:${String(cooldown).padStart(2, '0')}`
                          : 'Resend OTP'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {tab === 'password' && (
              <View style={styles.form}>
                <Text style={styles.label}>Email or Mobile Number</Text>
                <TextInput
                  value={identifier}
                  onChangeText={setIdentifier}
                  autoCapitalize="none"
                  placeholder="you@gmail.com"
                  style={styles.input}
                />
                <Text style={styles.label}>Password</Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  placeholder="Enter your password"
                  style={styles.input}
                />
                <Pressable onPress={handlePasswordLogin} disabled={busy} style={styles.primaryBtn}>
                  {busy ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Sign In</Text>
                  )}
                </Pressable>
              </View>
            )}

            {tab === 'signup' && (
              <View style={styles.form}>
                <Text style={styles.label}>Full Name (as per Aadhaar)</Text>
                <TextInput
                  value={signupName}
                  onChangeText={setSignupName}
                  placeholder="Rahul Sharma"
                  style={styles.input}
                />
                <Text style={styles.label}>Email Address</Text>
                <TextInput
                  value={signupEmail}
                  onChangeText={setSignupEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="rahul@gmail.com"
                  style={styles.input}
                />
                <Text style={styles.label}>Phone Number (+91)</Text>
                <TextInput
                  value={signupPhone}
                  onChangeText={setSignupPhone}
                  keyboardType="phone-pad"
                  placeholder="+919876543210"
                  style={styles.input}
                />
                <Text style={styles.label}>Password (min 8 chars, 1 capital, 1 number)</Text>
                <TextInput
                  value={signupPassword}
                  onChangeText={setSignupPassword}
                  secureTextEntry
                  placeholder="StrongPass1"
                  style={styles.input}
                />
                <Pressable onPress={handleSignup} disabled={busy} style={styles.primaryBtn}>
                  {busy ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Create FlipZo Account</Text>
                  )}
                </Pressable>
              </View>
            )}
          </View>

          <View style={styles.securityNote}>
            <Ionicons name="shield-checkmark" size={16} color={Colors.primary} />
            <Text style={styles.securityText}>
              Pure Matchmaking (Zero Wallet): FlipZo never holds your money. Exchange face-to-face safely.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  scroll: { padding: 20, paddingBottom: 40 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  logoBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: { fontSize: 22, fontWeight: '900', color: Colors.navy },
  brandTag: { fontSize: 12, fontWeight: '600', color: Colors.primary },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    shadowColor: '#5B21B6',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  heading: { fontSize: 22, fontWeight: '900', color: Colors.navy },
  subheading: { fontSize: 13, color: Colors.textMuted, marginTop: 4, lineHeight: 19 },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
    backgroundColor: '#F1F5F9',
    padding: 4,
    borderRadius: 14,
  },
  tabPill: { flex: 1, paddingVertical: 9, borderRadius: 11, alignItems: 'center' },
  tabPillActive: { backgroundColor: '#FFF', elevation: 1 },
  tabText: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
  tabTextActive: { color: Colors.primary },
  form: { marginTop: 16, gap: 10 },
  label: { fontSize: 12, fontWeight: '700', color: Colors.navy },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: Colors.navy,
    backgroundColor: '#FAFAFA',
  },
  primaryBtn: {
    marginTop: 6,
    backgroundColor: Colors.primary,
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: Colors.primaryLight,
  },
  secondaryBtnText: { color: Colors.primaryDark, fontWeight: '700', fontSize: 13 },
  errBox: {
    marginTop: 12,
    backgroundColor: Colors.dangerBg,
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
  },
  errText: { fontSize: 12, fontWeight: '700', color: Colors.danger },
  noticeBox: {
    marginTop: 12,
    backgroundColor: Colors.successBg,
    borderRadius: 12,
    padding: 11,
  },
  noticeText: { fontSize: 12, fontWeight: '700', color: Colors.success },
  hint: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  securityNote: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryLight,
    borderRadius: 16,
    padding: 14,
  },
  securityText: { flex: 1, fontSize: 12, fontWeight: '600', color: Colors.navy, lineHeight: 17 },
});
