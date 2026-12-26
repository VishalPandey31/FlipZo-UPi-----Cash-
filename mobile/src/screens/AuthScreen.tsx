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
  const { sendPhoneOtp, verifyPhoneOtpLogin, sendEmailOtp, verifyEmailOtpLogin, loginWithPassword } = useAuth();
  const [tab, setTab] = useState<'choose' | 'email_otp' | 'otp' | 'password'>('choose');

  // Gmail / Email OTP (Signup + Login without password)
  const [emailInput, setEmailInput] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailName, setEmailName] = useState('');
  const [emailPhone, setEmailPhone] = useState('');
  const [isNewEmailUser, setIsNewEmailUser] = useState(false);
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailDevOtpHint, setEmailDevOtpHint] = useState('');

  // Phone OTP (+ Free Dual Phone & Gmail OTP Fallback)
  const [phone, setPhone] = useState('');
  const [phoneEmail, setPhoneEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [phoneGmailOtp, setPhoneGmailOtp] = useState('');
  const [otpName, setOtpName] = useState('');
  const [isNewOtpUser, setIsNewOtpUser] = useState(false);
  const [requiresDualEmailOtp, setRequiresDualEmailOtp] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [devOtpHint, setDevOtpHint] = useState('');
  const [phoneDevEmailOtpHint, setPhoneDevEmailOtpHint] = useState('');

  // Admin / Password Login
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = setTimeout(() => setEmailCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [emailCooldown]);

  const handleSendEmailOtp = async () => {
    const cleanEmail = emailInput.trim().toLowerCase();
    if (busy || emailCooldown > 0) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErr('Enter a valid Gmail / email address (e.g. yourname@gmail.com).');
      return;
    }
    setErr('');
    setNotice('');
    setBusy(true);
    try {
      const res = await sendEmailOtp(cleanEmail);
      setEmailOtpSent(true);
      setIsNewEmailUser(res.isNewUser);
      setEmailCooldown(60);
      setNotice(res.message);
      if (res.devOtp) setEmailDevOtpHint(res.devOtp);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmailOtp = async () => {
    if (busy) return;
    const cleanEmail = emailInput.trim().toLowerCase();
    const cleanOtp = emailOtp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErr('Enter the 6-digit OTP sent to your Gmail.');
      return;
    }
    if (isNewEmailUser) {
      if (emailName.trim().length < 2) {
        setErr('Enter your full name (as on Aadhaar) to create your FlipZo account.');
        return;
      }
      const digits = emailPhone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        setErr('Enter a valid 10-digit mobile number (+91).');
        return;
      }
    }
    setErr('');
    setBusy(true);
    try {
      await verifyEmailOtpLogin({
        email: cleanEmail,
        otp: cleanOtp,
        ...(isNewEmailUser
          ? {
              name: emailName.trim(),
              phone: emailPhone.replace(/[^\d+]/g, ''),
            }
          : {}),
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (forceEmailFallback = false) => {
    if (!phone.trim() || busy || (cooldown > 0 && !forceEmailFallback)) return;
    if (forceEmailFallback && !phoneEmail.trim()) {
      setErr('Enter your Gmail address above so we can send BOTH Your Phone OTP & Your Gmail OTP.');
      return;
    }
    setErr('');
    setNotice('');
    setBusy(true);
    try {
      const res = await sendPhoneOtp(
        phone.trim(),
        phoneEmail.trim() ? phoneEmail.trim() : undefined,
        forceEmailFallback
      );
      setOtpSent(true);
      setIsNewOtpUser(res.isNewUser);
      setRequiresDualEmailOtp(Boolean(res.requiresGmailOtp));
      if (res.email && !phoneEmail.trim()) setPhoneEmail(res.email);
      setCooldown(60);
      setNotice(res.message);
      if (res.devOtp) setDevOtpHint(res.devOtp);
      if (res.devEmailOtp) setPhoneDevEmailOtpHint(res.devEmailOtp);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (busy) return;
    if (requiresDualEmailOtp && phoneGmailOtp.trim().length !== 6) {
      setErr('Enter both the 6-digit Phone OTP and 6-digit Gmail OTP sent to your Gmail.');
      return;
    }
    setErr('');
    setBusy(true);
    try {
      await verifyPhoneOtpLogin({
        phone: phone.trim(),
        otp: otp.trim(),
        ...(phoneEmail.trim() ? { email: phoneEmail.trim() } : {}),
        ...(requiresDualEmailOtp && phoneGmailOtp.trim()
          ? { emailOtp: phoneGmailOtp.trim() }
          : {}),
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

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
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
            {tab !== 'choose' ? (
              <Pressable
                onPress={() => {
                  setTab('choose');
                  setErr('');
                  setNotice('');
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}
              >
                <Ionicons name="chevron-back" size={18} color={Colors.navy} />
                <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.navy }}>Back</Text>
              </Pressable>
            ) : null}

            <Text style={[styles.heading, tab === 'choose' && { textAlign: 'center', fontSize: 24 }]}>
              Welcome to FlipZo 👋
            </Text>
            <Text style={[styles.subheading, tab === 'choose' && { textAlign: 'center' }]}>
              {tab === 'choose'
                ? 'Sign in to continue'
                : 'Passwordless OTP Signup & Login — receive a 6-digit OTP.'}
            </Text>

            {tab === 'choose' ? (
              <View style={{ marginTop: 20, gap: 12 }}>
                <Pressable
                  onPress={() => {
                    setTab('email_otp');
                    setErr('');
                    setNotice('');
                  }}
                  style={[styles.choiceBtn, { backgroundColor: Colors.primary, borderColor: Colors.primary }]}
                >
                  <Ionicons name="mail" size={18} color="#FFF" />
                  <Text style={[styles.choiceBtnText, { color: '#FFF' }]}>Continue with Gmail (OTP)</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setTab('otp');
                    setErr('');
                    setNotice('');
                  }}
                  style={styles.choiceBtn}
                >
                  <Ionicons name="call" size={18} color={Colors.primaryDark} />
                  <Text style={styles.choiceBtnText}>Continue with Phone (OTP)</Text>
                </Pressable>

                <View style={styles.orRow}>
                  <View style={styles.orLine} />
                  <Text style={styles.orText}>or</Text>
                  <View style={styles.orLine} />
                </View>

                <Pressable
                  onPress={() => {
                    setTab('email_otp');
                    setErr('');
                    setNotice('Enter your Gmail below to receive a 6-digit OTP & create your FlipZo account.');
                  }}
                  style={{ alignItems: 'center', paddingVertical: 4 }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: Colors.textMuted }}>
                    New here? <Text style={{ color: Colors.primary, fontWeight: '900' }}>Sign Up with Gmail OTP</Text>
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.tabRow}>
                {[
                  { id: 'email_otp' as const, label: 'Gmail OTP' },
                  { id: 'otp' as const, label: 'Phone OTP' },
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
            )}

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

            {tab === 'email_otp' && (
              <View style={styles.form}>
                <Text style={styles.label}>Gmail / Email Address</Text>
                <TextInput
                  value={emailInput}
                  onChangeText={(txt) => {
                    setEmailInput(txt);
                    if (emailOtpSent) {
                      setEmailOtpSent(false);
                      setEmailOtp('');
                      setEmailDevOtpHint('');
                    }
                    setErr('');
                    setNotice('');
                  }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="yourname@gmail.com"
                  style={styles.input}
                />

                {emailOtpSent && (
                  <>
                    {isNewEmailUser && (
                      <>
                        <Text style={styles.label}>Your Full Name (New Signup)</Text>
                        <TextInput
                          value={emailName}
                          onChangeText={setEmailName}
                          placeholder="Full name as on Aadhaar"
                          style={styles.input}
                        />
                        <Text style={styles.label}>Mobile Number (+91)</Text>
                        <TextInput
                          value={emailPhone}
                          onChangeText={setEmailPhone}
                          keyboardType="phone-pad"
                          placeholder="Enter 10-digit mobile number"
                          style={styles.input}
                        />
                      </>
                    )}
                    <Text style={styles.label}>6-Digit Gmail OTP</Text>
                    <TextInput
                      value={emailOtp}
                      onChangeText={setEmailOtp}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="123456"
                      style={styles.input}
                    />
                    {emailDevOtpHint ? (
                      <Text style={styles.hint}>Local Dev OTP: {emailDevOtpHint}</Text>
                    ) : null}
                  </>
                )}

                {!emailOtpSent ? (
                  <Pressable onPress={handleSendEmailOtp} disabled={busy} style={styles.primaryBtn}>
                    {busy ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Get Gmail OTP</Text>
                    )}
                  </Pressable>
                ) : (
                  <View style={{ gap: 10 }}>
                    <Pressable onPress={handleVerifyEmailOtp} disabled={busy} style={styles.primaryBtn}>
                      {busy ? (
                        <ActivityIndicator color="#FFF" />
                      ) : (
                        <Text style={styles.primaryBtnText}>
                          {isNewEmailUser ? 'Verify & Create Account' : 'Verify & Continue'}
                        </Text>
                      )}
                    </Pressable>
                    <Pressable
                      onPress={handleSendEmailOtp}
                      disabled={emailCooldown > 0 || busy}
                      style={[styles.secondaryBtn, emailCooldown > 0 && { opacity: 0.55 }]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {emailCooldown > 0
                          ? `Resend OTP in 00:${String(emailCooldown).padStart(2, '0')}`
                          : 'Resend OTP'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        setEmailOtpSent(false);
                        setEmailOtp('');
                        setEmailCooldown(0);
                        setNotice('');
                        setErr('');
                      }}
                      style={{ alignItems: 'center', paddingVertical: 4 }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.primary }}>
                        Change Gmail Address
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {tab === 'otp' && (
              <View style={styles.form}>
                <Text style={styles.label}>Mobile Number (+91)</Text>
                <TextInput
                  value={phone}
                  onChangeText={(txt) => {
                    setPhone(txt);
                    if (otpSent) {
                      setOtpSent(false);
                      setRequiresDualEmailOtp(false);
                      setOtp('');
                      setPhoneGmailOtp('');
                      setDevOtpHint('');
                      setPhoneDevEmailOtpHint('');
                    }
                    setErr('');
                    setNotice('');
                  }}
                  keyboardType="phone-pad"
                  placeholder="Enter 10-digit mobile number"
                  style={styles.input}
                />

                <Text style={styles.label}>Gmail Address (Free Backup OTP)</Text>
                <TextInput
                  value={phoneEmail}
                  onChangeText={(txt) => {
                    setPhoneEmail(txt);
                    setErr('');
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="yourname@gmail.com"
                  style={styles.input}
                />
                <Text style={{ fontSize: 11, color: Colors.textMuted, marginTop: -4 }}>
                  Unverified numbers automatically receive BOTH Your Phone OTP &amp; Your Gmail OTP in Gmail for ₹0.
                </Text>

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
                    <Text style={styles.label}>
                      {requiresDualEmailOtp ? 'Your Phone OTP (from Gmail)' : 'Your Phone OTP (SMS)'}
                    </Text>
                    <TextInput
                      value={otp}
                      onChangeText={setOtp}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="Enter 6-digit Phone OTP"
                      style={styles.input}
                    />
                    {requiresDualEmailOtp && (
                      <>
                        <Text style={styles.label}>Your Gmail OTP (from Gmail)</Text>
                        <TextInput
                          value={phoneGmailOtp}
                          onChangeText={setPhoneGmailOtp}
                          keyboardType="number-pad"
                          maxLength={6}
                          placeholder="Enter 6-digit Gmail OTP"
                          style={styles.input}
                        />
                      </>
                    )}
                    {devOtpHint ? (
                      <Text style={styles.hint}>
                        Local Dev Phone OTP: {devOtpHint}
                        {phoneDevEmailOtpHint ? ` · Gmail OTP: ${phoneDevEmailOtpHint}` : ''}
                      </Text>
                    ) : null}
                  </>
                )}

                {!otpSent ? (
                  <View style={{ gap: 10 }}>
                    <Pressable onPress={() => handleSendOtp(false)} disabled={busy} style={styles.primaryBtn}>
                      {busy ? (
                        <ActivityIndicator color="#FFF" />
                      ) : (
                        <Text style={styles.primaryBtnText}>Get Verification OTP</Text>
                      )}
                    </Pressable>
                    {phoneEmail.trim().length > 0 && (
                      <Pressable
                        onPress={() => handleSendOtp(true)}
                        disabled={busy}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>
                          Send Both Phone &amp; Gmail OTP to Gmail (Free)
                        </Text>
                      </Pressable>
                    )}
                  </View>
                ) : (
                  <View style={{ gap: 10 }}>
                    <Pressable onPress={handleVerifyOtp} disabled={busy} style={styles.primaryBtn}>
                      {busy ? (
                        <ActivityIndicator color="#FFF" />
                      ) : (
                        <Text style={styles.primaryBtnText}>Verify &amp; Continue</Text>
                      )}
                    </Pressable>
                    {!requiresDualEmailOtp && (
                      <Pressable
                        onPress={() => handleSendOtp(true)}
                        disabled={busy}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>
                          Didn&apos;t get SMS? Send Phone + Gmail OTPs to Gmail
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => handleSendOtp(requiresDualEmailOtp)}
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
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>
                    Admin-only login. Regular FlipZo users sign up &amp; log in using OTP only.
                  </Text>
                </View>
                <Text style={styles.label}>Admin Email or Mobile</Text>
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

            <Pressable
              onPress={() => {
                setTab(tab === 'password' ? 'email_otp' : 'password');
                setErr('');
                setNotice('');
              }}
              style={{ marginTop: 14, alignItems: 'center' }}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.textMuted }}>
                {tab === 'password' ? '← Back to OTP Login' : 'Admin Console Sign In →'}
              </Text>
            </Pressable>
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
  choiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    shadowColor: '#5B21B6',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  choiceBtnText: { fontSize: 14, fontWeight: '800', color: Colors.navy },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 4 },
  orLine: { flex: 1, height: 1, backgroundColor: '#E2E8F0' },
  orText: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
});
