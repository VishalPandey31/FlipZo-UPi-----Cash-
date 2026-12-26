import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CapturedPhoto, NativeCameraModal } from '../components/NativeCameraModal';
import { NativeMapCanvas } from '../components/NativeMapCanvas';
import { MAPBOX_PUBLIC_TOKEN, resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, haversineKm } from '../theme/colors';
import { downloadAndOpenComplaintPdf } from '../utils/complaintPdf';
import {
  ActiveMatchDetail,
  ChatMessage,
  ExchangeRecordItem,
} from '../types';

export function MatchRoomScreen({
  route,
  navigation,
}: {
  route: { params: { matchId: string; initialTab?: 'details' | 'chat' } };
  navigation: { goBack: () => void; navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { matchId } = route.params;
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [kbLift, setKbLift] = useState(0);
  const baseHeightRef = React.useRef(0);
  const currHeightRef = React.useRef(0);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEvt, (e) => {
      const fromScreenY =
        e.endCoordinates?.screenY > 100 && windowHeight > e.endCoordinates.screenY
          ? windowHeight - e.endCoordinates.screenY
          : 0;
      const rawKb = Math.max(e.endCoordinates?.height || 0, fromScreenY);
      const osShrink =
        baseHeightRef.current > 0 && currHeightRef.current > 0
          ? Math.max(0, baseHeightRef.current - currHeightRef.current)
          : 0;
      setKbLift(rawKb > 0 ? Math.max(0, rawKb - osShrink) + 12 : 0);
    });
    const s2 = Keyboard.addListener(hideEvt, () => setKbLift(0));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, [windowHeight]);
  const { coords: globalLiveCoords } = useLiveLocation();
  const { socket } = useSocket();

  const [match, setMatch] = useState<ActiveMatchDetail | null>(null);
  const [record, setRecord] = useState<ExchangeRecordItem | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [upiRefInput, setUpiRefInput] = useState('');
  const [peerRating, setPeerRating] = useState<number>(5);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [fraudOpen, setFraudOpen] = useState(false);
  const [fraudReasonCode, setFraudReasonCode] = useState<
    'PARTIAL_CASH' | 'PARTIAL_UPI' | 'MULE_ACCOUNT' | 'COUNTERFEIT_NOTES' | 'NO_SHOW_OR_FLED' | 'HARASSMENT_SPAM'
  >('PARTIAL_CASH');
  const [fraudReceivedAmt, setFraudReceivedAmt] = useState('');
  const [fraudDesc, setFraudDesc] = useState('');
  const [fraudEvidenceDataUrl, setFraudEvidenceDataUrl] = useState('');
  const [fraudCameraOpen, setFraudCameraOpen] = useState(false);
  const [fraudBusy, setFraudBusy] = useState(false);
  const [verifyCamMode, setVerifyCamMode] = useState<'face' | 'handover' | null>(null);
  const [faceChecking, setFaceChecking] = useState(false);
  const [handoverUploading, setHandoverUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState<'details' | 'chat'>(route.params?.initialTab || 'details');
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [safeSpots, setSafeSpots] = useState<
    Array<{ label: string; category: string; latitude: number; longitude: number }>
  >([]);
  const [meetupInput, setMeetupInput] = useState('');
  const [myLiveCoords, setMyLiveCoords] = useState<{ lat: number; lng: number } | null>(() => {
    if (globalLiveCoords) return globalLiveCoords;
    const c = user?.currentLocation?.coordinates;
    if (c && c.length === 2 && (c[0] !== 0 || c[1] !== 0)) return { lat: c[1], lng: c[0] };
    return null;
  });

  useEffect(() => {
    if (globalLiveCoords) {
      setMyLiveCoords(globalLiveCoords);
    }
  }, [globalLiveCoords]);
  const [peerLiveLoc, setPeerLiveLoc] = useState<{ lat: number; lng: number; areaLabel?: string } | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [savingUtr, setSavingUtr] = useState(false);

  const loadRoom = useCallback(async () => {
    try {
      const [mRes, cRes] = await Promise.all([
        api.get(`/matches/${matchId}`),
        api.get(`/chat/${matchId}/messages`),
      ]);
      const loadedMatch = mRes.data.data.match as ActiveMatchDetail;
      setMatch(loadedMatch);
      setRecord(mRes.data.data.exchangeRecord);
      setMessages(cRes.data.data.messages || []);
      if (loadedMatch.peerLocation?.length === 2) {
        setPeerLiveLoc((prev) =>
          prev || {
            lat: loadedMatch.peerLocation![1],
            lng: loadedMatch.peerLocation![0],
            areaLabel: loadedMatch.peerAreaLabel,
          }
        );
      }
      if (loadedMatch.myLocation?.length === 2) {
        setMyLiveCoords((prev) =>
          prev || {
            lat: loadedMatch.myLocation![1],
            lng: loadedMatch.myLocation![0],
          }
        );
      }
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void loadRoom();
    void api
      .get(`/matches/${matchId}/safe-spots`)
      .then((res) => setSafeSpots(res.data?.data?.spots || []))
      .catch(() => undefined);
  }, [loadRoom, matchId]);

  useEffect(() => {
    if (!socket) return;
    socket.emit('match:join', matchId);
    const refresh = () => void loadRoom();
    const onTyping = (payload: { matchId: string; userId: string; isTyping: boolean }) => {
      if (payload.matchId === matchId && payload.userId !== user?.id) {
        setPeerTyping(Boolean(payload.isTyping));
      }
    };
    const onPeerLoc = (payload: {
      matchId: string;
      userId: string;
      latitude: number;
      longitude: number;
      areaLabel?: string;
    }) => {
      if (payload.matchId === matchId && payload.userId !== user?.id) {
        setPeerLiveLoc({ lat: payload.latitude, lng: payload.longitude, areaLabel: payload.areaLabel });
      }
    };
    socket.on('chat:message', refresh);
    socket.on('chat:typing', onTyping);
    socket.on('match:peer_location', onPeerLoc);
    socket.on('match:meetup_updated', refresh);
    socket.on('match:otp_verified', refresh);
    socket.on('exchange:completion_updated', refresh);
    socket.on('exchange:stage_updated', refresh);
    socket.on('exchange:completed', refresh);
    socket.on('exchange:disputed', refresh);
    socket.on('match:cancelled', refresh);
    return () => {
      socket.emit('match:leave', matchId);
      socket.off('chat:message', refresh);
      socket.off('chat:typing', onTyping);
      socket.off('match:peer_location', onPeerLoc);
      socket.off('match:meetup_updated', refresh);
      socket.off('match:otp_verified', refresh);
      socket.off('exchange:completion_updated', refresh);
      socket.off('exchange:stage_updated', refresh);
      socket.off('exchange:completed', refresh);
      socket.off('exchange:disputed', refresh);
      socket.off('match:cancelled', refresh);
    };
  }, [loadRoom, matchId, socket, user?.id]);

  // Live 10s GPS sync so counterparty sees our moving location on their FlipZo Google Map
  useEffect(() => {
    let active = true;
    const tick = async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted) return;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!active) return;
        setMyLiveCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        socket?.emit('location:update', {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      } catch {
        // Ignore transient GPS read failure
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [socket]);

  const sendChat = async (customText?: string) => {
    const bodyText = (customText ?? chatInput).trim();
    if (!bodyText) return;
    setErr('');
    try {
      const res = await api.post(`/chat/${matchId}/messages`, { message: bodyText });
      if (res.data?.data?.moderationWarnings?.length) {
        setNotice(res.data.data.moderationWarnings.join(' '));
      }
      if (!customText) setChatInput('');
      socket?.emit('chat:typing', { matchId, isTyping: false });
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleSetMeetupSpot = async (label: string, lat?: number, lng?: number) => {
    if (!label.trim()) return;
    setErr('');
    try {
      await api.patch(`/matches/${matchId}/meetup`, {
        label: label.trim(),
        ...(lat !== undefined && lng !== undefined ? { latitude: lat, longitude: lng } : {}),
      });
      setMeetupInput('');
      setNotice('Safe meetup spot updated & synced!');
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleMarkArrived = async () => {
    setErr('');
    try {
      await api.patch(`/exchanges/${matchId}/stage`, { stage: 'EXCHANGE_IN_PROGRESS' });
      await api.post(`/chat/${matchId}/messages`, {
        message: 'I have arrived near our agreed public meetup spot!',
      });
      setNotice('Peer notified that you have reached the meetup spot!');
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleSaveUtr = async () => {
    if (!upiRefInput.trim()) return;
    setSavingUtr(true);
    setErr('');
    try {
      const res = await api.patch(`/exchanges/${matchId}/utr`, {
        upiReference: upiRefInput.trim(),
      });
      setNotice(res.data?.data?.message || 'UPI UTR saved to official receipt!');
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setSavingUtr(false);
    }
  };

  const getFreshGps = async (): Promise<{ latitude?: number; longitude?: number }> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return {};
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    } catch {
      return {};
    }
  };

  const verifyOtp = async () => {
    setErr('');
    setNotice('');
    try {
      const gps = await getFreshGps();
      const res = await api.post(`/matches/${matchId}/verify-meetup-otp`, {
        otp: otpInput.trim(),
        ...gps,
      });
      const warn = res.data?.data?.distanceWarning as string | undefined;
      setNotice(
        warn
          ? `OTP Verified! (${warn})`
          : res.data?.data?.message || '4-digit Meetup OTP verified!'
      );
      setOtpInput('');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const confirmExchange = async () => {
    if (!match) return;
    if (faceMismatchAlert) {
      const warnMsg =
        'Face did NOT match your peer’s locked Profile Photo! Do NOT complete — cancel or freeze the exchange immediately.';
      setErr(warnMsg);
      Alert.alert('Face Mismatch 🚨', warnMsg);
      return;
    }
    if (!bothFacesVerified) {
      const photoMsg = `First complete Step 2A: both of you must capture and match each other's face with your Profile Photo.`;
      setErr(photoMsg);
      Alert.alert('Verify Face First 📸', photoMsg);
      return;
    }
    if (!bothHandoverDone) {
      const handMsg = `Now complete Step 2B: take 1 photo of ${firstPeerName} + ${
        isCashGiver ? 'UPI transfer' : 'cash notes'
      }, and let ${firstPeerName} upload yours before completing.`;
      setErr(handMsg);
      Alert.alert('Handover Photo Needed 📸', handMsg);
      return;
    }
    if (!match.meetupOtpVerified) {
      const msgText = 'Verify the 4-digit Meetup Code in Step 2C first, then tap Complete Exchange.';
      setErr(msgText);
      Alert.alert('Enter Meetup Code First', msgText);
      return;
    }
    setErr('');
    setBiometricBusy(true);
    try {
      const challengeRes = await api.post(`/exchanges/${matchId}/biometric-challenge`);
      const { challenge } = challengeRes.data.data as { challenge: string };

      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();

      let biometricMethod: 'MOBILE_BIOMETRIC' | 'LAN_HOLD_ATTESTATION' = 'LAN_HOLD_ATTESTATION';
      let biometricAttestationToken = '';

      if (hasHardware && isEnrolled) {
        const bioRes = await LocalAuthentication.authenticateAsync({
          promptMessage: `Confirm ${formatINR(match.agreedAmount)} Exchange`,
          cancelLabel: 'Cancel',
          disableDeviceFallback: false,
        });
        if (!bioRes.success) {
          throw new Error('Authentication cancelled. Tap Complete Exchange to try again.');
        }
        biometricMethod = 'MOBILE_BIOMETRIC';
        biometricAttestationToken = `native-bio-${Date.now()}-${challenge.slice(-10)}`;
      }

      await api.post(`/exchanges/${matchId}/accept-risk`);
      await api.post(`/exchanges/${matchId}/confirm`, {
        statement: `Confirmed ${formatINR(match.agreedAmount)} peer-to-peer exchange.`,
        rating: peerRating,
        riskDisclaimerAccepted: true,
        biometricChallenge: challenge,
        biometricMethod,
        ...(biometricAttestationToken ? { biometricAttestationToken } : {}),
        ...(upiRefInput.trim() ? { upiReference: upiRefInput.trim() } : {}),
      });
      setNotice('Exchange confirmed! Waiting for peer or receipt completion.');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await loadRoom();
    } catch (e) {
      setErr(e instanceof Error && !(e as { response?: unknown }).response ? e.message : getApiErrorMessage(e));
    } finally {
      setBiometricBusy(false);
    }
  };

  const submitFraudFreeze = async () => {
    if (!match || fraudDesc.trim().length < 10) {
      setErr('Describe what happened (at least 10 characters).');
      return;
    }
    setFraudBusy(true);
    setErr('');
    try {
      const res = await api.post(`/exchanges/${matchId}/fraud-freeze`, {
        reasonCode: fraudReasonCode,
        ...(fraudReceivedAmt.trim() ? { receivedAmount: Number(fraudReceivedAmt) } : {}),
        description: fraudDesc.trim(),
        ...(fraudEvidenceDataUrl ? { evidencePhotoDataUrl: fraudEvidenceDataUrl } : {}),
        ...(upiRefInput.trim() ? { utrProvided: upiRefInput.trim() } : {}),
      });
      setNotice(res.data.data.message);
      setFraudOpen(false);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      await loadRoom();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setFraudBusy(false);
    }
  };

  const cancelMatch = async (reason?: string) => {
    try {
      await api.post(`/matches/${matchId}/cancel`, {
        reason: reason || 'Cancelled from mobile match room',
      });
      navigation.goBack();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleVerifyCameraCapture = async (photo: CapturedPhoto) => {
    const mode = verifyCamMode;
    setVerifyCamMode(null);
    if (!match || !mode) return;
    const imageDataUrl = photo.base64
      ? `data:image/jpeg;base64,${photo.base64}`
      : photo.uri;

    if (mode === 'face') {
      setFaceChecking(true);
      setErr('');
      setNotice('');
      try {
        const gps = await getFreshGps();
        const res = await api.post(`/exchanges/${matchId}/face-check`, {
          imageDataUrl,
          captureContext: 'FACE_IDENTITY',
          ...gps,
        });
        const msg =
          res.data?.data?.message ||
          `Face Matched! ${firstPeerName} matches their locked Profile Photo ✅`;
        setNotice(msg);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert('Face Matched ✅', msg);
        await loadRoom();
      } catch (e) {
        const errMsg = getApiErrorMessage(e);
        setErr(errMsg);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
        Alert.alert('Face Check Alert 🚨', errMsg);
        await loadRoom();
      } finally {
        setFaceChecking(false);
      }
      return;
    }

    // Stage 2B: Mutual Face Matched -> Upload Cash/UPI Transfer + Face Handover Proof
    setHandoverUploading(true);
    setErr('');
    setNotice('');
    try {
      const gps = await getFreshGps();
      const proofType = isCashGiver ? 'UPI_SCREEN_PHOTO' : 'CASH_RECEIVED_LIVE_PHOTO';
      await api.post(`/exchanges/${matchId}/proofs`, {
        proofType,
        captureMode: 'LIVE_CAMERA',
        imageDataUrl,
        ...(upiRefInput.trim() ? { claimedUtr: upiRefInput.trim() } : {}),
        ...gps,
      });
      const okMsg = isCashGiver
        ? `${firstPeerName} + UPI Transfer photo verified ✅`
        : `${firstPeerName} + ${formatINR(match.agreedAmount)} Cash photo verified ✅`;
      setNotice(okMsg);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('Handover Photo Saved ✅', okMsg);
      await loadRoom();
    } catch (e) {
      const errMsg = getApiErrorMessage(e);
      setErr(errMsg);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      Alert.alert('Handover Photo Alert', errMsg);
      await loadRoom();
    } finally {
      setHandoverUploading(false);
    }
  };

  const blockPeer = () => {
    if (!match) return;
    Alert.alert(
      `Block ${match.counterparty.name}?`,
      'Blocking permanently disables this room and cancels the active exchange.',
      [
        { text: 'Keep Open', style: 'cancel' },
        {
          text: 'Block User',
          style: 'destructive',
          onPress: async () => {
            await api.post(`/users/${match.counterparty.id}/block`);
            await loadRoom();
          },
        },
      ]
    );
  };

  if (loading || !match) {
    return (
      <SafeAreaView style={[styles.safe, { justifyContent: 'center', alignItems: 'center' }]} edges={['top', 'bottom']}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </SafeAreaView>
    );
  }

  const legalName = match.counterparty.verifiedLegalName || match.counterparty.name;
  const isTerminal = ['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(
    record?.completionStatus || match.status
  );
  const myConf = record?.participantConfirmations?.find((c) => c.userId === user?.id);
  const isCashGiver =
    match.myExchangeRole === 'CASH_GIVER_UPI_RECEIVER' ||
    (!match.myExchangeRole &&
      ((match.myRole === 'REQUESTER' && match.direction === 'CASH_TO_UPI') ||
        (match.myRole === 'RECEIVER' && match.direction === 'UPI_TO_CASH')));
  const myFaceCheckOfPeer = record?.faceChecks?.find((fc) => fc.capturedByUserId === user?.id);
  const peerFaceCheckOfMe = record?.faceChecks?.find((fc) => fc.subjectUserId === user?.id);
  const myPeerFaceVerified = myFaceCheckOfPeer?.status === 'CLEAR';
  const peerVerifiedMyFace = peerFaceCheckOfMe?.status === 'CLEAR';
  const faceMismatchAlert =
    myFaceCheckOfPeer?.status === 'PROFILE_MISMATCH' ||
    myFaceCheckOfPeer?.status === 'BLACKLIST_MATCH' ||
    peerFaceCheckOfMe?.status === 'PROFILE_MISMATCH' ||
    peerFaceCheckOfMe?.status === 'BLACKLIST_MATCH';
  const bothFacesVerified = Boolean(
    record?.mutualFaceVerified || (myPeerFaceVerified && peerVerifiedMyFace)
  );
  const myHandoverDone = Boolean(
    record?.exchangeProofs?.some(
      (p) =>
        p.uploadedByUserId === user?.id &&
        (p.proofType === 'UPI_SCREEN_PHOTO' || p.proofType === 'CASH_RECEIVED_LIVE_PHOTO') &&
        p.aiAudit?.passed
    )
  );
  const peerHandoverDone = Boolean(
    record?.exchangeProofs?.some(
      (p) =>
        p.uploadedByUserId !== user?.id &&
        (p.proofType === 'UPI_SCREEN_PHOTO' || p.proofType === 'CASH_RECEIVED_LIVE_PHOTO') &&
        p.aiAudit?.passed
    )
  );
  const bothHandoverDone = Boolean(myHandoverDone && peerHandoverDone);
  const stepIndex = isTerminal
    ? 3
    : match.meetupOtpVerified && bothFacesVerified && bothHandoverDone
      ? 2
      : 1;
  const meetupCoords = match.meetupPoint?.coordinates;
  const resolvedMyCoords =
    myLiveCoords ||
    (match.myLocation?.length === 2
      ? { lat: match.myLocation[1], lng: match.myLocation[0] }
      : null);
  const resolvedPeerCoords =
    peerLiveLoc ||
    (match.peerLocation?.length === 2
      ? { lat: match.peerLocation[1], lng: match.peerLocation[0], areaLabel: match.peerAreaLabel }
      : null);
  const directDistKm =
    resolvedMyCoords && resolvedPeerCoords
      ? haversineKm(resolvedMyCoords.lat, resolvedMyCoords.lng, resolvedPeerCoords.lat, resolvedPeerCoords.lng)
      : match.livePeerDistanceKm ?? match.distanceKm;
  const myToMeetupKm =
    resolvedMyCoords && meetupCoords?.length === 2
      ? haversineKm(resolvedMyCoords.lat, resolvedMyCoords.lng, meetupCoords[1], meetupCoords[0])
      : match.meetupPoint?.myDistanceToMeetupKm;
  const peerToMeetupKm =
    resolvedPeerCoords && meetupCoords?.length === 2
      ? haversineKm(resolvedPeerCoords.lat, resolvedPeerCoords.lng, meetupCoords[1], meetupCoords[0])
      : match.meetupPoint?.peerDistanceToMeetupKm;
  const approxEta = (km?: number) => {
    if (km === undefined) return undefined;
    if (km <= 0.15) return 2;
    if (km <= 0.8) return Math.max(2, Math.round(km * 12));
    return Math.max(4, Math.round((km / 18) * 60 + 2));
  };
  const firstPeerName = legalName.split(' ')[0] || 'Peer';

  return (
    <SafeAreaView
      style={styles.safe}
      edges={['top']}
      onLayout={(ev) => {
        const h = ev.nativeEvent.layout.height;
        currHeightRef.current = h;
        if (kbLift === 0 && h > baseHeightRef.current) {
          baseHeightRef.current = h;
        }
      }}
    >
      <View style={styles.topBar}>
        <Pressable onPress={navigation.goBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>{legalName}</Text>
          <Text style={styles.topSub}>
            {formatINR(match.agreedAmount)} · {formatDistanceCompact(directDistKm)} away ·{' '}
            {record?.completionStatus || match.status}
          </Text>
        </View>
        <Pressable
          onPress={() =>
            navigation.navigate('AiConcierge', {
              initialMode: 'CALL',
              initialPurpose: 'ACTIVE_MATCH_OTP',
              peerName: legalName,
            })
          }
          style={[styles.blockBtn, { backgroundColor: Colors.primarySoft }]}
        >
          <Ionicons name="call" size={16} color={Colors.primaryDark} />
        </Pressable>
        <Pressable onPress={blockPeer} style={styles.blockBtn}>
          <Ionicons name="ban" size={16} color={Colors.danger} />
        </Pressable>
      </View>

      <View style={{ flex: 1, paddingBottom: kbLift > 0 ? kbLift : insets.bottom }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {err ? <Text style={styles.errBox}>{err}</Text> : null}
          {notice ? <Text style={styles.okBox}>{notice}</Text> : null}

          {/* 3-Step Simple Match Progress Tracker + Side-by-Side Breakdown */}
          <View style={styles.card}>
            <View style={styles.stepRow}>
              {[
                { n: 1, label: 'Meet' },
                { n: 2, label: 'Photo + Code' },
                { n: 3, label: 'Done ✅' },
              ].map((s) => (
                <View key={s.n} style={styles.stepCol}>
                  <View style={[styles.stepBadge, stepIndex >= s.n && styles.stepBadgeDone]}>
                    <Text style={[styles.stepNum, stepIndex >= s.n && { color: '#FFF' }]}>{s.n}</Text>
                  </View>
                  <Text style={styles.stepLbl}>{s.label}</Text>
                </View>
              ))}
            </View>

            <View style={styles.splitRow}>
              <View style={[styles.splitCard, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                <Text style={styles.splitTag}>YOU {isCashGiver ? 'GIVE CASH' : 'SEND UPI'}</Text>
                <Text style={styles.splitAmt}>{formatINR(match.agreedAmount)}</Text>
                <Text style={styles.splitSub}>{isCashGiver ? 'Hand over physical cash' : 'Pay to verified peer UPI'}</Text>
              </View>
              <View style={[styles.splitCard, { backgroundColor: '#F5F3FF', borderColor: '#DDD6FE' }]}>
                <Text style={styles.splitTag}>YOU {isCashGiver ? 'GET UPI' : 'COLLECT CASH'}</Text>
                <Text style={styles.splitAmt}>{formatINR(match.agreedAmount)}</Text>
                <Text style={styles.splitSub}>{isCashGiver ? 'Receive into your UPI' : 'Count notes face-to-face'}</Text>
              </View>
            </View>

            <View style={styles.meetupRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.meta}>
                  You ↔ {firstPeerName}: {formatDistanceCompact(directDistKm)} (~{approxEta(directDistKm) ?? match.livePeerEtaMinutes ?? 5} min)
                </Text>
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {match.meetupPoint?.label || 'Tap map or pick a spot below to set Meetup Point'}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  const q = meetupCoords?.length === 2
                    ? `${meetupCoords[1]},${meetupCoords[0]}`
                    : encodeURIComponent(match.meetupPoint?.label || 'Nearest Metro Station');
                  void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${q}`);
                }}
                style={styles.dirMapBtn}
              >
                <Ionicons name="navigate" size={14} color="#FFF" />
                <Text style={styles.dirMapText}>Turn-by-Turn</Text>
              </Pressable>
            </View>

            {/* Two-Way Distance Board: Direct You <-> Peer + Each User's Place -> Meetup Location */}
            <View style={styles.distBoardRow}>
              <View style={styles.distPillSlate}>
                <Text style={styles.distLabel}>YOU ↔ {firstPeerName.toUpperCase()}</Text>
                <Text style={styles.distValue}>{formatDistanceCompact(directDistKm)}</Text>
                <Text style={styles.distEta}>~{approxEta(directDistKm)} min apart</Text>
              </View>
              <View style={styles.distPillViolet}>
                <Text style={styles.distLabel}>YOUR PLACE → SPOT</Text>
                <Text style={[styles.distValue, { color: Colors.primaryDark }]}>
                  {myToMeetupKm !== undefined ? formatDistanceCompact(myToMeetupKm) : 'Set Spot'}
                </Text>
                <Text style={styles.distEta}>
                  {myToMeetupKm !== undefined ? `~${approxEta(myToMeetupKm)} min` : 'Tap map/chip'}
                </Text>
              </View>
              <View style={styles.distPillEmerald}>
                <Text style={styles.distLabel}>{firstPeerName.toUpperCase()} → SPOT</Text>
                <Text style={[styles.distValue, { color: '#047857' }]}>
                  {peerToMeetupKm !== undefined ? formatDistanceCompact(peerToMeetupKm) : 'Set Spot'}
                </Text>
                <Text style={styles.distEta}>
                  {peerToMeetupKm !== undefined ? `~${approxEta(peerToMeetupKm)} min` : 'Auto-synced'}
                </Text>
              </View>
            </View>

            {/* In-App Live Meetup & Peer Google Map right inside MatchRoom */}
            {(resolvedMyCoords || meetupCoords || resolvedPeerCoords) && (
              <View style={{ gap: 4 }}>
                <NativeMapCanvas
                  centerLat={resolvedMyCoords?.lat || meetupCoords?.[1] || resolvedPeerCoords?.lat || 19.076}
                  centerLng={resolvedMyCoords?.lng || meetupCoords?.[0] || resolvedPeerCoords?.lng || 72.8777}
                  radiusKm={Math.max(2, Math.ceil(directDistKm || match.distanceKm || 2))}
                  mode="google"
                  mapboxToken={MAPBOX_PUBLIC_TOKEN}
                  peers={[]}
                  fitParticipants
                  onSelectMapPoint={(lat, lng) => {
                    if (!isTerminal) {
                      void handleSetMeetupSpot('Selected Map Point', lat, lng);
                    }
                  }}
                  meetupSpot={
                    meetupCoords?.length === 2
                      ? {
                          lat: meetupCoords[1],
                          lng: meetupCoords[0],
                          label: match.meetupPoint?.label || 'Meetup Spot',
                          distFromYouText:
                            myToMeetupKm !== undefined ? formatDistanceCompact(myToMeetupKm) : undefined,
                          distFromPeerText:
                            peerToMeetupKm !== undefined ? formatDistanceCompact(peerToMeetupKm) : undefined,
                        }
                      : null
                  }
                  peerLiveSpot={
                    resolvedPeerCoords
                      ? {
                          lat: resolvedPeerCoords.lat,
                          lng: resolvedPeerCoords.lng,
                          label: `${firstPeerName} · ${formatDistanceCompact(directDistKm)}`,
                          distText: formatDistanceCompact(directDistKm),
                        }
                      : null
                  }
                  height={240}
                  interactive
                />
                {!isTerminal ? (
                  <Text style={styles.meta}>
                    Tip: Tap anywhere on the map or pick a safe spot below to update Meetup Spot &amp; see live distances for both users.
                  </Text>
                ) : null}
              </View>
            )}

            {!isTerminal && (
              <View style={{ gap: 8 }}>
                {record?.completionStatus !== 'EXCHANGE_IN_PROGRESS' && (
                  <Pressable onPress={handleMarkArrived} style={styles.faceBtn}>
                    <Ionicons name="checkmark-circle" size={16} color={Colors.primaryDark} />
                    <Text style={styles.faceBtnText}>I&apos;ve Reached Meetup Spot</Text>
                  </Pressable>
                )}
                {safeSpots.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {safeSpots.slice(0, 4).map((sp) => (
                        <Pressable
                          key={sp.label}
                          onPress={() => void handleSetMeetupSpot(sp.label, sp.latitude, sp.longitude)}
                          style={styles.quickReplyPill}
                        >
                          <Text style={styles.quickReplyText}>{sp.label}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </ScrollView>
                )}
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TextInput
                    value={meetupInput}
                    onChangeText={setMeetupInput}
                    placeholder="Or type public bank / mall / metro landmark..."
                    style={[styles.input, { flex: 1 }]}
                  />
                  <Pressable
                    onPress={() => void handleSetMeetupSpot(meetupInput)}
                    style={[styles.otpBtn, { flex: 0, paddingHorizontal: 14 }]}
                  >
                    <Text style={styles.otpBtnText}>Set Spot</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>

          {record?.completionStatus === 'COMPLETED' && (
            <View style={styles.receiptCard}>
              <View style={styles.successCircle}>
                <Ionicons name="checkmark" size={32} color="#FFF" />
              </View>
              <Text style={styles.receiptTitle}>Exchange Successful!</Text>
              <Text style={styles.receiptSub}>
                Both parties confirmed {formatINR(match.agreedAmount)} ✅
              </Text>
              <View style={styles.receiptBox}>
                <Text style={styles.receiptCode}>Receipt Code: {record.exchangeCode}</Text>
                {record.upiReference || upiRefInput.trim() ? (
                  <Text style={styles.receiptMeta}>UPI UTR: {record.upiReference || upiRefInput.trim()}</Text>
                ) : null}
              </View>
              {!record.upiReference && (
                <View style={{ flexDirection: 'row', gap: 6, width: '100%' }}>
                  <TextInput
                    value={upiRefInput}
                    onChangeText={setUpiRefInput}
                    placeholder="Save 12-digit UPI UTR ID"
                    style={[styles.input, { flex: 1 }]}
                  />
                  <Pressable
                    onPress={handleSaveUtr}
                    disabled={savingUtr}
                    style={[styles.otpBtn, { flex: 0, paddingHorizontal: 12 }]}
                  >
                    <Text style={styles.otpBtnText}>{savingUtr ? '...' : 'Save UTR'}</Text>
                  </Pressable>
                </View>
              )}
              <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginTop: 4 }}>
                <Pressable onPress={() => navigation.goBack()} style={[styles.confirmBtn, { flex: 1, paddingVertical: 11 }]}>
                  <Text style={styles.confirmText}>Done</Text>
                </Pressable>
                <Pressable onPress={() => setReceiptOpen(true)} style={[styles.faceBtn, { flex: 1 }]}>
                  <Text style={styles.faceBtnText}>View Receipt</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Step 2: Two-Stage Mutual Meetup Security -> 2A Face Match -> unlocks 2B Handover Photo -> unlocks 2C Code */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Step 2 · Photo Verification &amp; Meetup Code</Text>

            {/* STAGE 2A: Starting Meetup — Mutual Face Match vs Locked Profile Photo */}
            <View
              style={[
                styles.easyPhotoBox,
                faceMismatchAlert
                  ? { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' }
                  : bothFacesVerified
                    ? { backgroundColor: '#ECFDF5', borderColor: '#86EFAC' }
                    : null,
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {resolveMediaUrl(match.counterparty.profileImage) ? (
                  <Image
                    source={{ uri: resolveMediaUrl(match.counterparty.profileImage)! }}
                    style={styles.peerRefThumb}
                  />
                ) : (
                  <View style={styles.peerRefFallback}>
                    <Text style={{ fontWeight: '900', color: Colors.primaryDark, fontSize: 16 }}>
                      {firstPeerName[0]?.toUpperCase() || 'P'}
                    </Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.easyPhotoTitle}>
                    Step 2A · Match {firstPeerName}&apos;s Face First
                  </Text>
                  <Text style={styles.easyPhotoSub}>
                    Starting meetup: Both users take 1 photo of each other&apos;s face to match against Profile Photo. Then Cash/Transfer unlocks!
                  </Text>
                </View>
              </View>

              {!isTerminal && (
                <Pressable
                  onPress={() => setVerifyCamMode('face')}
                  disabled={faceChecking}
                  style={[
                    styles.easyCameraBtn,
                    myPeerFaceVerified && { backgroundColor: '#059669' },
                    faceMismatchAlert && { backgroundColor: Colors.danger },
                  ]}
                >
                  {faceChecking ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <>
                      <Ionicons name="person-circle" size={20} color="#FFF" />
                      <Text style={styles.easyCameraBtnText}>
                        {faceMismatchAlert
                          ? `Retake ${firstPeerName}'s Face (Mismatch!)`
                          : myPeerFaceVerified
                            ? `Face Matched ✓ (Retake)`
                            : `Verify ${firstPeerName}'s Face Photo`}
                      </Text>
                    </>
                  )}
                </Pressable>
              )}

              <View style={{ gap: 6 }}>
                <View
                  style={[
                    styles.faceStatusPill,
                    myPeerFaceVerified
                      ? styles.facePillGreen
                      : myFaceCheckOfPeer?.status === 'PROFILE_MISMATCH' ||
                          myFaceCheckOfPeer?.status === 'BLACKLIST_MATCH'
                        ? styles.facePillRed
                        : styles.facePillAmber,
                  ]}
                >
                  <Text style={styles.facePillText}>
                    {myPeerFaceVerified
                      ? `✅ You matched ${firstPeerName}'s face with Profile Photo!`
                      : myFaceCheckOfPeer?.status === 'PROFILE_MISMATCH' ||
                          myFaceCheckOfPeer?.status === 'BLACKLIST_MATCH'
                        ? `🚨 MISMATCH: Does NOT match ${firstPeerName}'s Profile!`
                        : `📸 Tap above to match ${firstPeerName}'s face`}
                  </Text>
                </View>

                <View
                  style={[
                    styles.faceStatusPill,
                    peerVerifiedMyFace
                      ? styles.facePillGreen
                      : peerFaceCheckOfMe?.status === 'PROFILE_MISMATCH' ||
                          peerFaceCheckOfMe?.status === 'BLACKLIST_MATCH'
                        ? styles.facePillRed
                        : styles.facePillAmber,
                  ]}
                >
                  <Text style={styles.facePillText}>
                    {peerVerifiedMyFace
                      ? `✅ ${firstPeerName} matched YOUR face with Profile Photo!`
                      : peerFaceCheckOfMe?.status === 'PROFILE_MISMATCH' ||
                          peerFaceCheckOfMe?.status === 'BLACKLIST_MATCH'
                        ? `🚨 ${firstPeerName} flagged a face mismatch on you!`
                        : `⏳ Waiting for ${firstPeerName} to verify your face`}
                  </Text>
                </View>
              </View>
            </View>

            {/* STAGE 2B: Unlocks ONLY after BOTH faces match! -> Peer + Transfer / Peer + Cash */}
            {!bothFacesVerified ? (
              <View style={styles.lockedStageBox}>
                <Ionicons name="lock-closed" size={20} color="#92400E" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.lockedStageTitle}>
                    Step 2B · {isCashGiver ? 'Peer + Transfer Photo' : 'Peer + Cash Photo'} (Locked)
                  </Text>
                  <Text style={styles.lockedStageSub}>
                    Unlocks automatically once BOTH users match each other&apos;s face in Step 2A above.
                  </Text>
                </View>
              </View>
            ) : (
              <View
                style={[
                  styles.easyPhotoBox,
                  bothHandoverDone
                    ? { backgroundColor: '#ECFDF5', borderColor: '#86EFAC' }
                    : { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' },
                ]}
              >
                <Text style={styles.easyPhotoTitle}>
                  🔓 Step 2B ·{' '}
                  {isCashGiver
                    ? `Take Photo: ${firstPeerName} + Transfer`
                    : `Take Photo: ${firstPeerName} + ${formatINR(match.agreedAmount)} Cash`}
                </Text>
                <Text style={styles.easyPhotoSub}>
                  {isCashGiver
                    ? `Faces matched! Now take 1 live photo showing ${firstPeerName}'s face + their UPI transfer screen.`
                    : `Faces matched! Now take 1 live photo showing ${firstPeerName}'s face + ₹${match.agreedAmount} cash notes together.`}
                </Text>

                {!isTerminal && (
                  <Pressable
                    onPress={() => setVerifyCamMode('handover')}
                    disabled={handoverUploading}
                    style={[
                      styles.easyCameraBtn,
                      { backgroundColor: myHandoverDone ? '#059669' : '#2563EB' },
                    ]}
                  >
                    {handoverUploading ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <>
                        <Ionicons name="camera" size={20} color="#FFF" />
                        <Text style={styles.easyCameraBtnText}>
                          {myHandoverDone
                            ? `Handover Uploaded ✓ (Retake)`
                            : isCashGiver
                              ? `Take Photo: ${firstPeerName} + Transfer`
                              : `Take Photo: ${firstPeerName} + Cash`}
                        </Text>
                      </>
                    )}
                  </Pressable>
                )}

                <View style={{ gap: 6 }}>
                  <View
                    style={[
                      styles.faceStatusPill,
                      myHandoverDone ? styles.facePillGreen : styles.facePillAmber,
                    ]}
                  >
                    <Text style={styles.facePillText}>
                      {myHandoverDone
                        ? `✅ Your photo (${firstPeerName} + ${isCashGiver ? 'Transfer' : 'Cash'}) saved!`
                        : `📸 Tap above to upload ${firstPeerName} + ${isCashGiver ? 'Transfer' : 'Cash'}`}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.faceStatusPill,
                      peerHandoverDone ? styles.facePillGreen : styles.facePillAmber,
                    ]}
                  >
                    <Text style={styles.facePillText}>
                      {peerHandoverDone
                        ? `✅ ${firstPeerName} uploaded your handover photo!`
                        : `⏳ Waiting for ${firstPeerName} to upload your photo`}
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* STAGE 2C: 4-Digit Meetup Code (Unlocks after Step 2B handover photos) */}
            <View style={{ borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10, gap: 8 }}>
              <Text style={{ fontSize: 13, fontWeight: '800', color: Colors.navy }}>
                Step 2C · 4-Digit Meetup Code
              </Text>
              {!bothHandoverDone ? (
                <View style={styles.lockedStageBox}>
                  <Ionicons name="lock-closed" size={18} color="#92400E" />
                  <Text style={[styles.lockedStageSub, { flex: 1 }]}>
                    Unlocks after both Step 2A (Face Match) &amp; Step 2B (Cash/Transfer Photo) complete.
                  </Text>
                </View>
              ) : match.meetupOtpVerified ? (
                <Text style={styles.verifiedOtp}>✓ 4-digit Meetup Code verified</Text>
              ) : match.myRole === 'REQUESTER' ? (
                <View style={styles.otpShowBox}>
                  <Text style={styles.meta}>
                    Show this 4-digit code to {firstPeerName} to finish exchange:
                  </Text>
                  <View style={styles.otpDigitsRow}>
                    {(match.meetupOtpCode || '••••').split('').slice(0, 4).map((ch, idx) => (
                      <View key={idx} style={styles.otpDigitTile}>
                        <Text style={styles.otpDigitText}>{ch}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : (
                <View style={styles.otpFormRow}>
                  <TextInput
                    value={otpInput}
                    onChangeText={setOtpInput}
                    maxLength={4}
                    keyboardType="number-pad"
                    placeholder="4-digit code"
                    style={[styles.input, { width: 130, textAlign: 'center', fontWeight: '800' }]}
                  />
                  <Pressable onPress={verifyOtp} style={styles.otpBtn}>
                    <Text style={styles.otpBtnText}>Verify Code</Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>

          {/* Complete | Chat Switcher */}
          <View style={styles.roomTabs}>
            {[
              { id: 'details' as const, label: 'Complete Exchange' },
              { id: 'chat' as const, label: `Chat (${messages.length})` },
            ].map((t) => (
              <Pressable
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={[styles.roomTabBtn, activeTab === t.id && styles.roomTabActive]}
              >
                <Text style={[styles.roomTabText, activeTab === t.id && styles.roomTabTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {activeTab === 'details' ? (
            <>
              {/* Verified Account Holder Notice */}
              <View style={styles.legalCard}>
                <Text style={styles.legalTitle}>KYC-Verified Name: {legalName}</Text>
                {match.counterparty.boundUpiId ? (
                  <Text style={styles.legalUpi}>Bound UPI: {match.counterparty.boundUpiId}</Text>
                ) : null}
                <Text style={styles.legalWarn}>
                  Only send or receive UPI transfers using {legalName}&apos;s own verified account — never pay or accept via a 3rd-party QR code.
                </Text>
                {!isTerminal && (
                  <Pressable
                    onPress={() =>
                      cancelMatch('UPI/Bank holder name did not match KYC verified legal name')
                    }
                    style={styles.mismatchPill}
                  >
                    <Text style={styles.mismatchText}>Bank Name Mismatch? Cancel Exchange</Text>
                  </Pressable>
                )}
              </View>

          {/* Simple Step 3: Complete Exchange Card */}
          {!isTerminal && myConf?.confirmed ? (
            <View style={styles.card}>
              <Text style={styles.verifiedOtp}>
                ✓ You confirmed! Waiting for {firstPeerName} to tap Complete Exchange.
              </Text>
            </View>
          ) : !isTerminal ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Step 3 · Complete Exchange</Text>
              <Text style={styles.meta}>
                {faceMismatchAlert
                  ? '🚨 Face mismatch found! Cancel or freeze this exchange immediately.'
                  : match.meetupOtpVerified && bothFacesVerified && bothHandoverDone
                    ? `Everything verified ✅ Rate ${firstPeerName} and tap Complete Exchange below!`
                    : !bothFacesVerified
                      ? 'Complete Step 2A (Both match faces) first to unlock.'
                      : !bothHandoverDone
                        ? 'Complete Step 2B (Both upload Peer + Cash/Transfer photo) to unlock.'
                        : 'Verify the 4-digit Meetup Code in Step 2C to unlock completion.'}
              </Text>

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.navy }}>
                  Rate {firstPeerName}:
                </Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Pressable key={star} onPress={() => setPeerRating(star)} hitSlop={6}>
                      <Ionicons
                        name={peerRating >= star ? 'star' : 'star-outline'}
                        size={22}
                        color={peerRating >= star ? '#F59E0B' : '#CBD5E1'}
                      />
                    </Pressable>
                  ))}
                </View>
              </View>

              <TextInput
                value={upiRefInput}
                onChangeText={setUpiRefInput}
                placeholder="Optional 12-digit UPI UTR / Ref ID"
                style={styles.input}
              />

              <Pressable
                onPress={confirmExchange}
                disabled={biometricBusy}
                style={[
                  styles.confirmBtn,
                  (!match.meetupOtpVerified ||
                    !bothFacesVerified ||
                    !bothHandoverDone ||
                    faceMismatchAlert ||
                    biometricBusy) && {
                    opacity: 0.55,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="checkmark-done-circle" size={19} color="#FFF" />
                  <Text style={styles.confirmText}>
                    {biometricBusy ? 'Confirming...' : `Complete Exchange (${formatINR(match.agreedAmount)})`}
                  </Text>
                </View>
              </Pressable>
            </View>
          ) : null}

          {/* Instant Partial-Fraud / Scam Freeze Panel */}
          {record?.fraudFreezeReport ? (
            <View style={styles.fraudFrozenCard}>
              <Text style={styles.fraudFrozenTitle}>
                Fraud Freeze Active · {record.fraudFreezeReport.complaintCode || 'DISPUTED'}
              </Text>
              <Text style={styles.meta}>{record.fraudFreezeReport.description}</Text>
              {record.fraudFreezeReport.complaintId ? (
                <Pressable
                  disabled={downloadingPdf}
                  onPress={() => {
                    setDownloadingPdf(true);
                    void downloadAndOpenComplaintPdf(
                      record.fraudFreezeReport!.complaintId!,
                      record.fraudFreezeReport!.complaintCode
                    )
                      .catch((e) => setErr(getApiErrorMessage(e)))
                      .finally(() => setDownloadingPdf(false));
                  }}
                  style={[styles.fraudActionBtn, downloadingPdf && { opacity: 0.7 }]}
                >
                  <Text style={styles.fraudActionText}>
                    {downloadingPdf ? 'Downloading PDF...' : 'Download Evidence PDF (1930)'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : !isTerminal ? (
            <View style={styles.card}>
              <Pressable
                onPress={() => setFraudOpen(!fraudOpen)}
                style={styles.fraudToggleBtn}
              >
                <Ionicons name="warning-outline" size={16} color={Colors.danger} />
                <Text style={styles.fraudToggleText}>
                  {fraudOpen ? 'Close Fraud Freeze' : 'Partial Cash / UPI Scam? Freeze & Block'}
                </Text>
              </Pressable>

              {fraudOpen && (
                <View style={{ gap: 8, marginTop: 6 }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {(
                      [
                        ['PARTIAL_CASH', 'Short Cash'],
                        ['PARTIAL_UPI', 'Short UPI'],
                        ['MULE_ACCOUNT', 'Mule Account'],
                        ['COUNTERFEIT_NOTES', 'Fake Notes'],
                        ['NO_SHOW_OR_FLED', 'Fled / Refused'],
                        ['HARASSMENT_SPAM', 'Abuse / Spam'],
                      ] as const
                    ).map(([code, label]) => (
                      <Pressable
                        key={code}
                        onPress={() => setFraudReasonCode(code)}
                        style={[
                          styles.chipBtn,
                          fraudReasonCode === code && styles.chipBtnActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipBtnText,
                            fraudReasonCode === code && { color: '#FFF' },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  {(fraudReasonCode === 'PARTIAL_CASH' || fraudReasonCode === 'PARTIAL_UPI') && (
                    <TextInput
                      keyboardType="numeric"
                      value={fraudReceivedAmt}
                      onChangeText={setFraudReceivedAmt}
                      placeholder={`Amount received (Agreed ₹${match.agreedAmount})`}
                      style={styles.input}
                    />
                  )}
                  <TextInput
                    multiline
                    value={fraudDesc}
                    onChangeText={setFraudDesc}
                    placeholder="Describe what happened (min 10 chars)..."
                    style={[styles.input, { minHeight: 58 }]}
                  />
                  <Pressable onPress={() => setFraudCameraOpen(true)} style={styles.faceBtn}>
                    <Ionicons name="camera" size={16} color={Colors.primaryDark} />
                    <Text style={styles.faceBtnText}>
                      {fraudEvidenceDataUrl ? 'Evidence Photo Attached ✓' : 'Snap Live Evidence Photo'}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={fraudBusy}
                    onPress={submitFraudFreeze}
                    style={[styles.fraudSubmitBtn, fraudBusy && { opacity: 0.6 }]}
                  >
                    <Text style={styles.confirmText}>
                      {fraudBusy ? 'Freezing...' : 'Freeze Exchange & Block User'}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : null}
            </>
          ) : (
            <View style={styles.card}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.cardTitle}>Chat with {legalName}</Text>
                <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669' }}>
                  {peerTyping ? 'Typing...' : '● Online'}
                </Text>
              </View>
              {messages.map((m) => {
                const mine = m.senderId === user?.id && m.messageType !== 'SYSTEM';
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.bubble,
                      m.messageType === 'SYSTEM'
                        ? styles.sysBubble
                        : mine
                          ? styles.myBubble
                          : styles.peerBubble,
                    ]}
                  >
                    <Text style={[styles.bubbleText, mine && { color: '#FFF' }]}>{m.message}</Text>
                  </View>
                );
              })}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 4 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {['👍 Done', 'On my way', 'Where?'].map((q) => (
                    <Pressable key={q} onPress={() => void sendChat(q)} style={styles.quickReplyPill}>
                      <Text style={styles.quickReplyText}>{q}</Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
              <View style={styles.chatInputRow}>
                <TextInput
                  value={chatInput}
                  onChangeText={(txt) => {
                    setChatInput(txt);
                    socket?.emit('chat:typing', { matchId, isTyping: txt.trim().length > 0 });
                  }}
                  placeholder="Type a message..."
                  style={[styles.input, { flex: 1, borderRadius: 99 }]}
                />
                <Pressable onPress={() => void sendChat()} style={[styles.sendChatBtn, { borderRadius: 22 }]}>
                  <Ionicons name="send" size={18} color="#FFF" />
                </Pressable>
              </View>
            </View>
          )}
        </ScrollView>
      </View>

      {receiptOpen && record ? (
        <View style={styles.receiptModalBg}>
          <View style={styles.receiptModalCard}>
            <Text style={styles.receiptTitle}>FlipZo Exchange Receipt</Text>
            <Text style={styles.receiptCode}>Code: {record.exchangeCode}</Text>
            <Text style={styles.meta}>Counterparty: {legalName}</Text>
            <Text style={styles.meta}>Amount: {formatINR(match.agreedAmount)}</Text>
            <Text style={styles.meta}>Status: {record.completionStatus}</Text>
            {upiRefInput.trim() ? <Text style={styles.meta}>UPI UTR: {upiRefInput.trim()}</Text> : null}
            <Pressable onPress={() => setReceiptOpen(false)} style={[styles.confirmBtn, { width: '100%', paddingVertical: 11 }]}>
              <Text style={styles.confirmText}>Close Receipt</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <NativeCameraModal
        visible={verifyCamMode !== null}
        facing="back"
        title={
          verifyCamMode === 'face'
            ? `Step 2A · Verify ${firstPeerName}'s Face`
            : isCashGiver
              ? `Step 2B · ${firstPeerName} + UPI Transfer`
              : `Step 2B · ${firstPeerName} + ${formatINR(match.agreedAmount)} Cash`
        }
        instruction={
          verifyCamMode === 'face'
            ? `Take 1 clear photo of ${firstPeerName}'s face to match against their locked Profile Photo.`
            : isCashGiver
              ? `Capture ${firstPeerName}'s face AND their phone showing UPI payment together.`
              : `Capture ${firstPeerName}'s face AND the ${formatINR(match.agreedAmount)} cash notes in hand together.`
        }
        captureLabel={
          verifyCamMode === 'face' ? 'Match Face Now' : 'Upload Handover Photo'
        }
        onCapture={(photo) => {
          void handleVerifyCameraCapture(photo);
        }}
        onClose={() => setVerifyCamMode(null)}
      />

      <NativeCameraModal
        visible={fraudCameraOpen}
        facing="back"
        title="Capture Fraud Evidence (Optional)"
        instruction="Take a quick photo of any issue (e.g. short cash or wrong UPI transfer) for your support report."
        captureLabel="Attach Evidence Photo"
        onCapture={(photo) => {
          setFraudCameraOpen(false);
          setFraudEvidenceDataUrl(
            photo.base64 ? `data:image/jpeg;base64,${photo.base64}` : photo.uri
          );
        }}
        onClose={() => setFraudCameraOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backBtn: { padding: 6 },
  topTitle: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  topSub: { fontSize: 12, fontWeight: '700', color: Colors.primary },
  blockBtn: { padding: 8, backgroundColor: Colors.dangerBg, borderRadius: 10 },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  errBox: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  okBox: { backgroundColor: Colors.successBg, color: Colors.success, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  legalCard: {
    backgroundColor: '#F7F3FF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    gap: 5,
  },
  legalTitle: { fontSize: 14, fontWeight: '900', color: Colors.primaryDark },
  legalUpi: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  legalWarn: { fontSize: 12, color: '#334155', lineHeight: 17 },
  mismatchPill: {
    marginTop: 4,
    alignSelf: 'flex-start',
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  mismatchText: { fontSize: 11, fontWeight: '800', color: Colors.danger },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: Colors.border },
  cardTitle: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  meta: { fontSize: 12, color: Colors.textMuted },
  verifiedOtp: { fontSize: 13, fontWeight: '800', color: Colors.success },
  otpShowBox: { alignItems: 'center', gap: 6, backgroundColor: Colors.primaryLight, padding: 12, borderRadius: 14 },
  bigOtp: { fontSize: 28, fontWeight: '900', letterSpacing: 6, color: Colors.navy },
  otpFormRow: { flexDirection: 'row', gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    backgroundColor: '#FFF',
  },
  otpBtn: { flex: 1, backgroundColor: Colors.primary, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  otpBtnText: { color: '#FFF', fontWeight: '800', fontSize: 12 },
  faceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    paddingVertical: 10,
  },
  faceBtnText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark },
  easyPhotoBox: {
    backgroundColor: '#F5F3FF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    gap: 10,
  },
  peerRefThumb: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: Colors.primary,
    backgroundColor: '#E2E8F0',
  },
  peerRefFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  easyPhotoTitle: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  easyPhotoSub: { fontSize: 11, color: '#475569', lineHeight: 15, marginTop: 2 },
  easyCameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  easyCameraBtnText: { color: '#FFF', fontSize: 13, fontWeight: '900' },
  faceStatusPill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1 },
  facePillGreen: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  facePillRed: { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
  facePillAmber: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  facePillText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  lockedStageBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  lockedStageTitle: { fontSize: 12.5, fontWeight: '900', color: '#92400E' },
  lockedStageSub: { fontSize: 11, color: '#78350F', lineHeight: 15, marginTop: 1 },
  passedBtn: { backgroundColor: '#DCFCE7', borderWidth: 1, borderColor: '#86EFAC' },
  confirmBtn: { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  confirmText: { color: '#FFF', fontWeight: '900', fontSize: 14 },
  fraudToggleBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  fraudToggleText: { color: Colors.danger, fontWeight: '800', fontSize: 12 },
  chipBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: Colors.dangerBorder, backgroundColor: '#FFF' },
  chipBtnActive: { backgroundColor: Colors.danger, borderColor: Colors.danger },
  chipBtnText: { fontSize: 11, fontWeight: '800', color: Colors.danger },
  fraudSubmitBtn: { backgroundColor: Colors.danger, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  fraudFrozenCard: { backgroundColor: Colors.dangerBg, borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: Colors.dangerBorder },
  fraudFrozenTitle: { fontSize: 13, fontWeight: '900', color: Colors.danger },
  fraudActionBtn: { marginTop: 4, backgroundColor: Colors.danger, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  fraudActionText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  bubble: { borderRadius: 14, padding: 10, maxWidth: '86%' },
  sysBubble: { alignSelf: 'center', backgroundColor: '#F1F5F9', maxWidth: '100%' },
  myBubble: { alignSelf: 'flex-end', backgroundColor: Colors.primary },
  peerBubble: { alignSelf: 'flex-start', backgroundColor: '#F1F5F9' },
  bubbleText: { fontSize: 12, color: Colors.navy },
  chatInputRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  sendChatBtn: { backgroundColor: Colors.primary, borderRadius: 12, width: 44, justifyContent: 'center', alignItems: 'center' },
  stepRow: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 4 },
  stepCol: { alignItems: 'center', flex: 1, gap: 3 },
  stepBadge: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  stepBadgeDone: { backgroundColor: Colors.primary },
  stepNum: { fontSize: 11, fontWeight: '900', color: Colors.textMuted },
  stepLbl: { fontSize: 10, fontWeight: '700', color: Colors.navy },
  splitRow: { flexDirection: 'row', gap: 8 },
  splitCard: { flex: 1, borderRadius: 14, padding: 10, borderWidth: 1, gap: 2 },
  splitTag: { fontSize: 10, fontWeight: '900', color: Colors.navy },
  splitAmt: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  splitSub: { fontSize: 10, color: Colors.textMuted },
  meetupRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  distBoardRow: { flexDirection: 'row', gap: 6 },
  distPillSlate: { flex: 1, backgroundColor: '#F8FAFC', borderRadius: 12, padding: 8, borderWidth: 1, borderColor: '#E2E8F0', gap: 1 },
  distPillViolet: { flex: 1, backgroundColor: '#F5F3FF', borderRadius: 12, padding: 8, borderWidth: 1, borderColor: '#DDD6FE', gap: 1 },
  distPillEmerald: { flex: 1, backgroundColor: '#ECFDF5', borderRadius: 12, padding: 8, borderWidth: 1, borderColor: '#A7F3D0', gap: 1 },
  distLabel: { fontSize: 9, fontWeight: '900', color: Colors.textMuted },
  distValue: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  distEta: { fontSize: 10, fontWeight: '700', color: Colors.textMuted },
  dirMapBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: Colors.primary, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10 },
  dirMapText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  receiptCard: { backgroundColor: '#ECFDF5', borderRadius: 18, padding: 16, alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#A7F3D0' },
  receiptTitle: { fontSize: 17, fontWeight: '900', color: '#065F46' },
  receiptSub: { fontSize: 12, color: '#047857', textAlign: 'center' },
  receiptBox: { backgroundColor: '#FFF', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center', marginTop: 2 },
  receiptCode: { fontSize: 12, fontWeight: '900', color: Colors.navy },
  receiptMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  quickReplyPill: { backgroundColor: Colors.primarySoft, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 6 },
  quickReplyText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  otpDigitsRow: { flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 4 },
  otpDigitTile: {
    width: 48,
    height: 54,
    borderRadius: 14,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  otpDigitText: { fontSize: 24, fontWeight: '900', color: Colors.navy },
  roomTabs: {
    flexDirection: 'row',
    backgroundColor: '#FFF',
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  roomTabBtn: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  roomTabActive: { backgroundColor: Colors.primary },
  roomTabText: { fontSize: 12, fontWeight: '800', color: Colors.textMuted },
  roomTabTextActive: { color: '#FFF' },
  successCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptModalBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 10, 40, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  receiptModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 20,
    gap: 8,
    alignItems: 'center',
  },
});
