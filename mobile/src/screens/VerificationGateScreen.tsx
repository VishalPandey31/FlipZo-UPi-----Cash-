import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CapturedPhoto, NativeCameraModal } from '../components/NativeCameraModal';
import { useAuth } from '../context/AuthContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors } from '../theme/colors';

type CameraTask = 'aadhaar' | 'pan' | 'selfie1' | 'selfie2' | null;

export function VerificationGateScreen({
  navigation,
}: {
  navigation?: { canGoBack?: () => boolean; goBack: () => void };
}) {
  const { user, refreshUser, logout } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submissions, setSubmissions] = useState<
    Array<{ _id: string; type: string; status: string; reviewerNotes?: string }>
  >([]);
  const [statusObj, setStatusObj] = useState({
    phoneVerified: Boolean(user?.verificationStatus?.phoneVerified),
    emailVerified: Boolean(user?.verificationStatus?.emailVerified),
    identityVerified: Boolean(user?.verificationStatus?.identityVerified),
  });

  // Phone OTP
  const [phoneOtp, setPhoneOtp] = useState('');
  const [phoneCooldown, setPhoneCooldown] = useState(0);
  const [phoneSentMsg, setPhoneSentMsg] = useState('');

  // Email OTP
  const [emailInput, setEmailInput] = useState(user?.email || '');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailSentMsg, setEmailSentMsg] = useState('');

  // KYC 3-Capture + 2-Step Liveness
  const [fullName, setFullName] = useState('');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [primaryUpiId, setPrimaryUpiId] = useState(user?.boundUpiId || '');
  const [aadhaarPhoto, setAadhaarPhoto] = useState<CapturedPhoto | null>(null);
  const [panPhoto, setPanPhoto] = useState<CapturedPhoto | null>(null);
  const [selfie1, setSelfie1] = useState<CapturedPhoto | null>(null);
  const [selfie2, setSelfie2] = useState<CapturedPhoto | null>(null);
  const [livenessChallenge, setLivenessChallenge] = useState<'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE'>(
    'SMILE'
  );
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [cameraTask, setCameraTask] = useState<CameraTask>(null);

  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [err, setErr] = useState('');
  const [showHelp, setShowHelp] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.get('/verification/status');
      const d = res.data.data;
      setStatusObj(d.verificationStatus);
      setSubmissions(d.submissions || []);
      if (d.verificationStatus?.identityVerified && !user?.verificationStatus?.identityVerified) {
        await refreshUser();
      }
    } finally {
      setLoading(false);
    }
  }, [refreshUser, user?.verificationStatus?.identityVerified]);

  useEffect(() => {
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 10000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  useEffect(() => {
    if (phoneCooldown <= 0) return;
    const t = setTimeout(() => setPhoneCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [phoneCooldown]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = setTimeout(() => setEmailCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [emailCooldown]);

  const latestKyc = submissions.find((s) => s.type === 'FULL_KYC' || s.type === 'IDENTITY_KYC');
  const pendingKyc = !statusObj.identityVerified && latestKyc?.status === 'PENDING' ? latestKyc : null;
  const rejectedKyc = !statusObj.identityVerified && latestKyc?.status === 'REJECTED' ? latestKyc : null;

  const completedCount =
    (statusObj.phoneVerified ? 1 : 0) +
    (statusObj.emailVerified ? 1 : 0) +
    (statusObj.identityVerified ? 1 : 0);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setErr('');
    try {
      await Promise.all([loadStatus(), refreshUser()]);
      if (latestKyc?.status === 'REJECTED') {
        setErr(latestKyc.reviewerNotes || 'Verification rejected. Please re-submit.');
      } else if (!statusObj.identityVerified) {
        setFeedback(`Status checked (${new Date().toLocaleTimeString()}): still under review.`);
      }
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setRefreshing(false);
    }
  };

  const sendPhoneOtp = async () => {
    if (phoneCooldown > 0) return;
    setErr('');
    try {
      const res = await api.post('/verification/phone/send');
      setPhoneSentMsg(`OTP sent to ${user?.phone || 'your phone'}`);
      setPhoneCooldown(60);
      if (res.data.data.devOtp) setFeedback(`Dev OTP: ${res.data.data.devOtp}`);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const verifyPhone = async () => {
    setErr('');
    try {
      await api.post('/verification/phone/verify', { otp: phoneOtp.trim() });
      setPhoneSentMsg('');
      setPhoneCooldown(0);
      setFeedback('Phone number verified!');
      await Promise.all([loadStatus(), refreshUser()]);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const sendEmailOtp = async () => {
    if (emailCooldown > 0) return;
    setErr('');
    try {
      const target = emailInput.trim();
      const res = await api.post('/verification/email/send', target ? { email: target } : {});
      setEmailSentMsg(`OTP sent to ${res.data.data.email || target}`);
      setEmailCooldown(60);
      if (res.data.data.devEmailOtp) setFeedback(`Dev Email OTP: ${res.data.data.devEmailOtp}`);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const verifyEmail = async () => {
    setErr('');
    try {
      await api.post('/verification/email/verify', { token: emailOtp.trim(), otp: emailOtp.trim() });
      setEmailSentMsg('');
      setEmailCooldown(0);
      setFeedback('Email address verified!');
      await Promise.all([loadStatus(), refreshUser()]);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const pickAadhaarPhotoFromLibrary = async () => {
    setErr('');
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setErr('Gallery permission needed to upload Aadhaar card photo (or use Aadhaar Live camera).');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets[0]?.uri) {
      setAadhaarPhoto({ uri: result.assets[0].uri });
      await Haptics.selectionAsync();
    }
  };

  const pickPanPhotoFromLibrary = async () => {
    setErr('');
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setErr('Gallery permission needed to upload PAN card photo (or use PAN Live camera).');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets[0]?.uri) {
      setPanPhoto({ uri: result.assets[0].uri });
      await Haptics.selectionAsync();
    }
  };

  const startSelfieLiveness = () => {
    const opts: Array<'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE'> = ['TURN_LEFT', 'TURN_RIGHT', 'SMILE'];
    setLivenessChallenge(opts[Math.floor(Math.random() * opts.length)]);
    setSelfie1(null);
    setSelfie2(null);
    setCameraTask('selfie1');
  };

  const handleCameraCapture = (photo: CapturedPhoto) => {
    if (cameraTask === 'aadhaar') {
      setAadhaarPhoto(photo);
      setCameraTask(null);
    } else if (cameraTask === 'pan') {
      setPanPhoto(photo);
      setCameraTask(null);
    } else if (cameraTask === 'selfie1') {
      setSelfie1(photo);
      setCameraTask('selfie2');
    } else if (cameraTask === 'selfie2') {
      setSelfie2(photo);
      setCameraTask(null);
    }
  };

  const submitKyc = async () => {
    setErr('');
    const cleanName = fullName.trim();
    const cleanAadhaar = aadhaarNumber.replace(/\D/g, '');
    const cleanPan = panNumber.trim().toUpperCase();
    const cleanUpi = primaryUpiId.trim().toLowerCase();

    if (!/^[A-Za-z][A-Za-z\s.]{2,99}$/.test(cleanName)) {
      setErr('Name galat hai — Aadhaar card par likha poora naam daalein (letters only).');
      return;
    }
    if (!/^\d{12}$/.test(cleanAadhaar)) {
      setErr('12-digit valid Aadhaar number daalein.');
      return;
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      setErr('Valid 10-character PAN number daalein (e.g. ABCDE1234F).');
      return;
    }
    if (cleanUpi && !/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/.test(cleanUpi)) {
      setErr('UPI ID format sahi nahi hai (e.g. name@oksbi).');
      return;
    }
    if (!consentAccepted) {
      setErr('Aadhaar, PAN & Live Selfie verification ke liye KYC consent checkbox tick karein.');
      return;
    }
    if (!aadhaarPhoto || !panPhoto || !selfie1 || !selfie2) {
      setErr('Upload/capture Aadhaar & PAN photos and complete the 2-step Live Selfie.');
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('fullName', cleanName);
      form.append('aadhaarNumber', cleanAadhaar);
      form.append('panNumber', cleanPan);
      if (cleanUpi) form.append('primaryUpiId', cleanUpi);
      form.append('livenessChallenge', livenessChallenge);
      form.append('consentAccepted', 'true');
      form.append('document', {
        uri: aadhaarPhoto.uri,
        name: `aadhaar-${Date.now()}.jpg`,
        type: 'image/jpeg',
      } as unknown as Blob);
      form.append('panDocument', {
        uri: panPhoto.uri,
        name: `pan-${Date.now()}.jpg`,
        type: 'image/jpeg',
      } as unknown as Blob);
      form.append('selfie', {
        uri: selfie1.uri,
        name: `selfie-${Date.now()}.jpg`,
        type: 'image/jpeg',
      } as unknown as Blob);
      form.append('selfieLiveness', {
        uri: selfie2.uri,
        name: `liveness-${Date.now()}.jpg`,
        type: 'image/jpeg',
      } as unknown as Blob);

      const res = await api.post('/verification/full-kyc', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFeedback(res.data.data.message);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await Promise.all([loadStatus(), refreshUser()]);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={[styles.safe, { justifyContent: 'center', alignItems: 'center' }]} edges={['top', 'bottom']}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <View style={styles.topBrand}>
          {navigation?.canGoBack?.() ? (
            <Pressable onPress={() => navigation.goBack()} style={{ paddingRight: 6 }}>
              <Ionicons name="arrow-back" size={22} color={Colors.navy} />
            </Pressable>
          ) : (
            <View style={styles.topLogo}>
              <Ionicons name="flash" size={16} color="#FFF" />
            </View>
          )}
          <Text style={styles.topTitle}>FlipZo</Text>
        </View>
        <Pressable onPress={logout} style={styles.switchBtn}>
          <Ionicons name="person-outline" size={16} color={Colors.primary} />
          <Text style={styles.switchText}>Switch Account</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Hero Header matching Build your trust on FlipZo */}
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>
                Build your{'\n'}trust on <Text style={{ color: Colors.primary }}>FlipZo</Text>
              </Text>
              <Text style={styles.heroSub}>
                Unlock eligible exchanges, higher limits &amp; skip repeat checks on future matches
              </Text>
            </View>
            <View style={styles.shieldCircle}>
              <Ionicons name="shield-checkmark" size={44} color={Colors.primary} />
            </View>
          </View>

          <View style={styles.progressPill}>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.max(8, Math.round((completedCount / 3) * 100))}%` },
                ]}
              />
            </View>
            <Text style={styles.progressLabel}>{completedCount} of 3 steps complete</Text>
          </View>
        </View>

        {feedback ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{feedback}</Text>
          </View>
        ) : null}
        {err ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{err}</Text>
          </View>
        ) : null}

        {/* Step 1: Phone */}
        <View style={styles.stepCard}>
          <View style={styles.stepRow}>
            <View style={styles.stepIconWrap}>
              <Ionicons name="call" size={20} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>Phone number</Text>
              <Text style={styles.stepSub}>{user?.phone}</Text>
            </View>
            {statusObj.phoneVerified ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark-circle" size={14} color={Colors.success} />
                <Text style={styles.verifiedText}>Verified</Text>
              </View>
            ) : (
              <Pressable onPress={sendPhoneOtp} disabled={phoneCooldown > 0} style={styles.sendBtn}>
                <Text style={styles.sendBtnText}>
                  {phoneCooldown > 0 ? `00:${String(phoneCooldown).padStart(2, '0')}` : 'Send OTP'}
                </Text>
              </Pressable>
            )}
          </View>
          {!statusObj.phoneVerified && (
            <View style={styles.otpRow}>
              <TextInput
                value={phoneOtp}
                onChangeText={setPhoneOtp}
                placeholder="6-digit OTP"
                keyboardType="number-pad"
                maxLength={6}
                style={[styles.input, { flex: 1 }]}
              />
              <Pressable onPress={verifyPhone} style={styles.verifyBtn}>
                <Text style={styles.verifyBtnText}>Verify</Text>
              </Pressable>
            </View>
          )}
          {phoneSentMsg ? <Text style={styles.sentText}>{phoneSentMsg}</Text> : null}
        </View>

        {/* Step 2: Email */}
        <View style={styles.stepCard}>
          <View style={styles.stepRow}>
            <View style={styles.stepIconWrap}>
              <Ionicons name="mail" size={20} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>Email address</Text>
              <Text style={styles.stepSub} numberOfLines={1}>
                {statusObj.emailVerified ? user?.email : 'Verify your Gmail via 6-digit OTP'}
              </Text>
            </View>
            {statusObj.emailVerified ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark-circle" size={14} color={Colors.success} />
                <Text style={styles.verifiedText}>Verified</Text>
              </View>
            ) : (
              <Pressable onPress={sendEmailOtp} disabled={emailCooldown > 0} style={styles.sendBtn}>
                <Text style={styles.sendBtnText}>
                  {emailCooldown > 0 ? `00:${String(emailCooldown).padStart(2, '0')}` : 'Send OTP'}
                </Text>
              </Pressable>
            )}
          </View>
          {!statusObj.emailVerified && (
            <View style={{ marginTop: 12, gap: 8 }}>
              <TextInput
                value={emailInput}
                onChangeText={setEmailInput}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="yourname@gmail.com"
                style={styles.input}
              />
              <View style={styles.otpRow}>
                <TextInput
                  value={emailOtp}
                  onChangeText={setEmailOtp}
                  placeholder="6-digit Gmail OTP"
                  keyboardType="number-pad"
                  maxLength={6}
                  style={[styles.input, { flex: 1 }]}
                />
                <Pressable onPress={verifyEmail} style={styles.verifyBtn}>
                  <Text style={styles.verifyBtnText}>Verify</Text>
                </Pressable>
              </View>
              {emailSentMsg ? <Text style={styles.sentText}>{emailSentMsg}</Text> : null}
            </View>
          )}
        </View>

        {/* Step 3: Identity Verification */}
        <View
          style={[
            styles.stepCard,
            pendingKyc && { backgroundColor: Colors.warningBg, borderColor: Colors.warningBorder },
          ]}
        >
          <View style={styles.stepRow}>
            <View style={styles.stepIconWrap}>
              <Ionicons name="card" size={20} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>Identity verification</Text>
              <Text style={styles.stepSub}>
                {statusObj.identityVerified
                  ? 'Aadhaar, PAN & Live selfie approved'
                  : 'Native live camera Aadhaar, PAN & Liveness'}
              </Text>
            </View>
            {statusObj.identityVerified ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark-circle" size={14} color={Colors.success} />
                <Text style={styles.verifiedText}>Verified</Text>
              </View>
            ) : pendingKyc ? (
              <View style={styles.reviewPill}>
                <Ionicons name="time-outline" size={14} color={Colors.warning} />
                <Text style={styles.reviewPillText}>Under review</Text>
              </View>
            ) : (
              <View style={styles.reqPill}>
                <Text style={styles.reqPillText}>{rejectedKyc ? 'Re-submit' : 'Required'}</Text>
              </View>
            )}
          </View>

          {pendingKyc && (
            <View style={styles.timelineWrap}>
              <View style={styles.tlRow}>
                <View style={styles.tlDoneDot}>
                  <Ionicons name="checkmark" size={12} color="#FFF" />
                </View>
                <Text style={styles.tlText}>Aadhaar &amp; PAN documents submitted</Text>
              </View>
              <View style={styles.tlRow}>
                <View style={styles.tlDoneDot}>
                  <Ionicons name="checkmark" size={12} color="#FFF" />
                </View>
                <Text style={styles.tlText}>2-Step Active Live Selfie submitted</Text>
              </View>
              <View style={styles.tlRow}>
                <View style={styles.tlPendingRing} />
                <Text style={[styles.tlText, { color: Colors.primaryDark, fontWeight: '800' }]}>
                  Review in progress...
                </Text>
              </View>

              <View style={styles.reviewFooter}>
                <Text style={styles.reviewNote}>
                  We&apos;ll notify you once approved. You don&apos;t need to submit again.
                </Text>
                <Pressable onPress={handleManualRefresh} disabled={refreshing} style={styles.refreshBtn}>
                  {refreshing ? (
                    <ActivityIndicator size="small" color={Colors.warning} />
                  ) : (
                    <Ionicons name="refresh" size={14} color={Colors.warning} />
                  )}
                  <Text style={styles.refreshText}>{refreshing ? 'Checking...' : 'Refresh'}</Text>
                </Pressable>
              </View>
            </View>
          )}

          {rejectedKyc && (
            <View style={[styles.errBox, { marginTop: 12 }]}>
              <Text style={styles.errText}>
                Rejected: {rejectedKyc.reviewerNotes || 'Please re-capture clear photos.'}
              </Text>
            </View>
          )}

          {!statusObj.identityVerified && !pendingKyc && (
            <View style={{ marginTop: 14, gap: 10 }}>
              <TextInput
                value={fullName}
                onChangeText={setFullName}
                placeholder="Full Name (Exact as on Aadhaar card)"
                style={styles.input}
              />
              <TextInput
                value={aadhaarNumber}
                onChangeText={setAadhaarNumber}
                keyboardType="number-pad"
                maxLength={12}
                placeholder="12-digit Aadhaar Number"
                style={styles.input}
              />
              <TextInput
                value={panNumber}
                onChangeText={(t) => setPanNumber(t.toUpperCase())}
                autoCapitalize="characters"
                maxLength={10}
                placeholder="PAN (e.g. ABCDE1234F)"
                style={styles.input}
              />
              <TextInput
                value={primaryUpiId}
                onChangeText={(t) => setPrimaryUpiId(t.toLowerCase())}
                autoCapitalize="none"
                placeholder="Optional: Your Primary UPI ID (e.g. name@oksbi)"
                style={styles.input}
              />

              <View style={styles.camGrid}>
                <View style={styles.camBox}>
                  <Ionicons name="id-card" size={20} color={Colors.navy} />
                  <Text style={styles.camLabel}>Aadhaar Card</Text>
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }}>
                    <Pressable onPress={() => setCameraTask('aadhaar')} style={styles.miniActionBtn}>
                      <Text style={styles.miniActionText}>Live</Text>
                    </Pressable>
                    <Pressable onPress={pickAadhaarPhotoFromLibrary} style={styles.miniUploadBtn}>
                      <Text style={styles.miniUploadText}>Upload</Text>
                    </Pressable>
                  </View>
                  {aadhaarPhoto && <Image source={{ uri: aadhaarPhoto.uri }} style={styles.thumb} />}
                </View>
                <View style={styles.camBox}>
                  <Ionicons name="card" size={20} color={Colors.navy} />
                  <Text style={styles.camLabel}>PAN Card</Text>
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }}>
                    <Pressable onPress={() => setCameraTask('pan')} style={styles.miniActionBtn}>
                      <Text style={styles.miniActionText}>Live</Text>
                    </Pressable>
                    <Pressable onPress={pickPanPhotoFromLibrary} style={styles.miniUploadBtn}>
                      <Text style={styles.miniUploadText}>Upload</Text>
                    </Pressable>
                  </View>
                  {panPhoto && <Image source={{ uri: panPhoto.uri }} style={styles.thumb} />}
                </View>
                <Pressable
                  onPress={startSelfieLiveness}
                  style={[styles.camBox, { borderColor: Colors.primary, backgroundColor: Colors.primaryLight }]}
                >
                  <Ionicons name="person-circle" size={20} color={Colors.primary} />
                  <Text style={[styles.camLabel, { color: Colors.primaryDark }]}>2-Step Selfie</Text>
                  <Text style={styles.selfieChallengeTag}>
                    {livenessChallenge === 'TURN_LEFT'
                      ? 'Pose: Left'
                      : livenessChallenge === 'TURN_RIGHT'
                        ? 'Pose: Right'
                        : 'Pose: Smile'}
                  </Text>
                  {(selfie1 || selfie2) ? (
                    <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                      {selfie1 ? <Image source={{ uri: selfie1.uri }} style={styles.dualThumb} /> : null}
                      {selfie2 ? <Image source={{ uri: selfie2.uri }} style={styles.dualThumb} /> : null}
                    </View>
                  ) : null}
                </Pressable>
              </View>

              <Pressable
                onPress={() => setConsentAccepted((v) => !v)}
                style={styles.consentRow}
              >
                <View style={[styles.consentBox, consentAccepted && styles.consentBoxActive]}>
                  {consentAccepted ? <Ionicons name="checkmark" size={13} color="#FFF" /> : null}
                </View>
                <Text style={styles.consentText}>
                  I consent to AES-256 encrypted Aadhaar, PAN &amp; Live Selfie verification strictly for FlipZo peer trust &amp; anti-fraud protection.
                </Text>
              </Pressable>

              <Pressable onPress={submitKyc} disabled={busy} style={styles.submitBtn}>
                {busy ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.submitText}>Submit Encrypted KYC</Text>
                )}
              </Pressable>
            </View>
          )}
        </View>

        {completedCount === 3 ? (
          <Pressable
            onPress={() => (navigation?.canGoBack?.() ? navigation.goBack() : void refreshUser())}
            style={styles.allDoneBanner}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.allDoneTitle}>All 3 verification checks completed!</Text>
              <Text style={styles.allDoneSub}>Your trusted peer badge is active · Tap to enter FlipZo App</Text>
            </View>
            <Ionicons name="arrow-forward-circle" size={26} color="#FFF" />
          </Pressable>
        ) : null}

        <View style={styles.encBanner}>
          <Ionicons name="lock-closed" size={16} color={Colors.primary} />
          <Text style={styles.encText}>
            Your documents are AES-256 encrypted and visible only to authorised verification reviewers.
          </Text>
        </View>

        <Pressable onPress={() => setShowHelp((p) => !p)} style={styles.helpBtn}>
          <Ionicons name="help-circle" size={16} color={Colors.primary} />
          <Text style={styles.helpText}>Need help with verification?</Text>
        </Pressable>
        {showHelp && (
          <View style={styles.helpBox}>
            <Text style={styles.helpLine}>• Enter full name matching your Aadhaar card.</Text>
            <Text style={styles.helpLine}>• All 3 captures use live native camera (no gallery).</Text>
            <Text style={styles.helpLine}>• FlipZo unlocks tabs automatically right after approval.</Text>
          </View>
        )}
      </ScrollView>

      <NativeCameraModal
        visible={cameraTask !== null}
        facing={cameraTask === 'selfie1' || cameraTask === 'selfie2' ? 'front' : 'back'}
        title={
          cameraTask === 'aadhaar'
            ? 'Live Aadhaar Card Photo'
            : cameraTask === 'pan'
              ? 'Live PAN Card Photo'
              : cameraTask === 'selfie1'
                ? 'Active Liveness (1/2)'
                : 'Active Liveness (2/2)'
        }
        instruction={
          cameraTask === 'aadhaar'
            ? 'Hold your physical Aadhaar card clearly inside the frame.'
            : cameraTask === 'pan'
              ? 'Hold your physical PAN card clearly inside the frame.'
              : cameraTask === 'selfie1'
                ? 'Step 1: Look straight into the camera.'
                : livenessChallenge === 'TURN_LEFT'
                  ? 'Step 2: Gently turn your head slightly LEFT and capture.'
                  : livenessChallenge === 'TURN_RIGHT'
                    ? 'Step 2: Gently turn your head slightly RIGHT and capture.'
                    : 'Step 2: Smile clearly at the camera and capture.'
        }
        captureLabel={cameraTask === 'selfie1' ? 'Capture Straight Pose' : 'Capture Photo'}
        onCapture={handleCameraCapture}
        onClose={() => setCameraTask(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  topBrand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topLogo: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { fontSize: 18, fontWeight: '900', color: Colors.navy },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  switchText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
  heroCard: {
    backgroundColor: '#FFF',
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroTitle: { fontSize: 24, fontWeight: '900', color: Colors.navy, lineHeight: 29 },
  heroSub: { fontSize: 12, color: Colors.textMuted, marginTop: 4 },
  shieldCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressPill: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 99,
  },
  progressTrack: {
    flex: 1,
    height: 8,
    backgroundColor: '#DDD6FE',
    borderRadius: 99,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: Colors.primary, borderRadius: 99 },
  progressLabel: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  okBox: { backgroundColor: Colors.successBg, padding: 12, borderRadius: 14 },
  okText: { fontSize: 12, fontWeight: '700', color: Colors.success },
  errBox: {
    backgroundColor: Colors.dangerBg,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
  },
  errText: { fontSize: 12, fontWeight: '700', color: Colors.danger },
  stepCard: {
    backgroundColor: '#FFF',
    borderRadius: 20,
    padding: 15,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: { fontSize: 15, fontWeight: '800', color: Colors.navy },
  stepSub: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.successBg,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  verifiedText: { fontSize: 11, fontWeight: '800', color: Colors.success },
  sendBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  sendBtnText: { fontSize: 11, fontWeight: '800', color: '#FFF' },
  otpRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: Colors.navy,
    backgroundColor: '#FFF',
  },
  verifyBtn: {
    backgroundColor: Colors.navy,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
  },
  verifyBtnText: { color: '#FFF', fontWeight: '800', fontSize: 12 },
  sentText: { marginTop: 6, fontSize: 11, fontWeight: '700', color: Colors.success },
  reviewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF0C7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  reviewPillText: { fontSize: 11, fontWeight: '800', color: Colors.warning },
  reqPill: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  reqPillText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  timelineWrap: { marginTop: 14, gap: 10, paddingLeft: 4 },
  tlRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tlDoneDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tlPendingRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: Colors.primary,
    backgroundColor: '#FFF',
  },
  tlText: { fontSize: 12, fontWeight: '700', color: Colors.navy },
  reviewFooter: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.warningBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewNote: { flex: 1, fontSize: 11, color: '#475569', fontWeight: '600' },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  refreshText: { fontSize: 11, fontWeight: '800', color: Colors.warning },
  camGrid: { flexDirection: 'row', gap: 8 },
  camBox: {
    flex: 1,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 10,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    gap: 4,
  },
  camLabel: { fontSize: 11, fontWeight: '800', color: Colors.navy, textAlign: 'center' },
  miniActionBtn: {
    backgroundColor: Colors.navy,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
  },
  miniActionText: { color: '#FFF', fontSize: 10, fontWeight: '800' },
  miniUploadBtn: {
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: Colors.primary,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
  },
  miniUploadText: { color: Colors.primaryDark, fontSize: 10, fontWeight: '800' },
  thumb: { width: 48, height: 48, borderRadius: 10, marginTop: 4 },
  dualThumb: { width: 28, height: 28, borderRadius: 7 },
  selfieChallengeTag: { fontSize: 9, fontWeight: '800', color: Colors.primaryDark },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  consentBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  consentBoxActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  consentText: { flex: 1, fontSize: 11, color: Colors.textMuted, lineHeight: 16 },
  allDoneBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#059669',
    borderRadius: 18,
    padding: 14,
  },
  allDoneTitle: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  allDoneSub: { color: '#D1FAE5', fontSize: 11, marginTop: 2 },
  submitBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  submitText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  encBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.primaryLight,
    borderRadius: 16,
    padding: 14,
  },
  encText: { flex: 1, fontSize: 12, fontWeight: '600', color: Colors.navy },
  helpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  helpText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark },
  helpBox: {
    backgroundColor: '#FFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    gap: 4,
  },
  helpLine: { fontSize: 12, color: Colors.textMuted },
});
