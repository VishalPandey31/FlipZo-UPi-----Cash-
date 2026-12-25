import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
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
import { SERVER_ORIGIN } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR } from '../theme/colors';
import { CandidateMatch } from '../types';

type CallPurpose =
  | 'GENERAL_SUPPORT'
  | 'NO_MATCH_FOUND'
  | 'ACTIVE_MATCH_OTP'
  | 'VERIFICATION_HELP'
  | 'EXCHANGE_DISPUTE';

interface ComplaintCard {
  id: string;
  complaintCode: string;
  pdfUrl: string;
  cyberPortalUrl: string;
  helpline: string;
  accusedName?: string;
  disputedAmount?: number;
  resolutionDecision?: string;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timeText?: string;
  candidates?: CandidateMatch[];
  activeRequestId?: string;
  complaint?: ComplaintCard;
}

interface CallHistoryRow {
  _id: string;
  phone: string;
  purpose: string;
  status: string;
  provider: string;
  aiResolutionSummary?: string;
}

const PURPOSES: Array<{
  id: CallPurpose;
  label: string;
  sub: string;
  accent: string;
  tint: string;
  icon: keyof typeof Ionicons.glyphMap;
  autoPrompt: string;
}> = [
  {
    id: 'NO_MATCH_FOUND',
    label: 'Find Peer',
    sub: 'Wide-radius live scan',
    accent: '#6D28D9',
    tint: '#F3EEFF',
    icon: 'locate',
    autoPrompt: 'Please check nearby compatible matches for me across a wider radius.',
  },
  {
    id: 'ACTIVE_MATCH_OTP',
    label: 'Match & OTP',
    sub: '4-digit meetup PIN help',
    accent: '#059669',
    tint: '#ECFDF5',
    icon: 'key',
    autoPrompt: 'I need help with my active match, coordination, and 4-digit Meetup OTP.',
  },
  {
    id: 'VERIFICATION_HELP',
    label: 'KYC Speedup',
    sub: 'Aadhaar, PAN & selfie',
    accent: '#2563EB',
    tint: '#EFF6FF',
    icon: 'shield-checkmark',
    autoPrompt: 'Please check my verification status and tell me what is pending.',
  },
  {
    id: 'EXCHANGE_DISPUTE',
    label: 'Dispute & Fraud',
    sub: 'Priority cyber-cell guard',
    accent: '#DC2626',
    tint: '#FEF2F2',
    icon: 'alert-circle',
    autoPrompt: 'I have a payment or cash exchange dispute and need urgent help.',
  },
  {
    id: 'GENERAL_SUPPORT',
    label: 'General Support & Limits',
    sub: 'Trust caps, fees & safety rules',
    accent: '#475569',
    tint: '#F1F5F9',
    icon: 'help-buoy',
    autoPrompt: 'Hello FlipZo AI, explain how FlipZo safe meetup and limits work.',
  },
];

const QUICK_CARDS: Array<{
  title: string;
  sub: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bg: string;
  prompt: string;
}> = [
  {
    title: 'Nearby Peers',
    sub: 'Scan within 10km',
    icon: 'radio',
    color: '#6D28D9',
    bg: '#F3EEFF',
    prompt: 'Find nearby users within 10km',
  },
  {
    title: 'Match & OTP',
    sub: 'Active meetup status',
    icon: 'key-outline',
    color: '#059669',
    bg: '#ECFDF5',
    prompt: 'Check my active match & OTP status',
  },
  {
    title: 'KYC Speedup',
    sub: 'Aadhaar & PAN guide',
    icon: 'shield-checkmark-outline',
    color: '#2563EB',
    bg: '#EFF6FF',
    prompt: 'How do I complete KYC approval faster?',
  },
  {
    title: 'Fraud / Dispute',
    sub: 'Urgent payment help',
    icon: 'warning-outline',
    color: '#DC2626',
    bg: '#FEF2F2',
    prompt: 'Counterparty paid less / UPI dispute',
  },
];

function nowTimeLabel() {
  const d = new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function AiConciergeScreen({
  route,
  navigation,
}: {
  route?: {
    params?: {
      initialMode?: 'CALL' | 'CHAT';
      initialPurpose?: CallPurpose;
      peerName?: string;
    };
  };
  navigation: { goBack: () => void; navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { user } = useAuth();
  const { coords: liveCoords } = useLiveLocation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [mode, setMode] = useState<'CALL' | 'CHAT'>(route?.params?.initialMode || 'CHAT');
  const [language, setLanguage] = useState<'HINGLISH' | 'ENGLISH' | 'MARATHI'>('HINGLISH');
  const [purpose, setPurpose] = useState<CallPurpose>(route?.params?.initialPurpose || 'NO_MATCH_FOUND');
  const [phoneInput, setPhoneInput] = useState(user?.phone || '');
  const [pstnReady, setPstnReady] = useState<boolean | null>(null);

  const [callStage, setCallStage] = useState<'SETUP' | 'RINGING' | 'CONNECTED' | 'ENDED'>('SETUP');
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [callProvider, setCallProvider] = useState<string>('in-app-ai-call');
  const [pstnStatus, setPstnStatus] = useState<string>('RINGING');
  const [callSeconds, setCallSeconds] = useState(0);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [callHistory, setCallHistory] = useState<CallHistoryRow[]>([]);

  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      timeText: nowTimeLabel(),
      content: route?.params?.peerName
        ? `Namaste! Aap ${route.params.peerName} ke meetup coordination ya safety help ke liye yahin FlipZo AI Voice Call ya Chat kar sakte ho.`
        : 'Namaste! Main FlipZo AI Support Agent hoon. Aap match dhoondhne, KYC verification, ya kisi payment dispute ke liye mujhse Hinglish ya English me puch sakte ho!',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [calling, setCalling] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState('');
  const [err, setErr] = useState('');
  const [kbLift, setKbLift] = useState(0);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const orbPulse = useRef(new Animated.Value(0)).current;
  const baseHeightRef = useRef(0);
  const currHeightRef = useRef(0);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvt, (e) => {
      const fromScreenY =
        e.endCoordinates?.screenY > 100 && windowHeight > e.endCoordinates.screenY
          ? windowHeight - e.endCoordinates.screenY
          : 0;
      const rawKb = Math.max(e.endCoordinates?.height || 0, fromScreenY);
      const osShrink =
        baseHeightRef.current > 0 && currHeightRef.current > 0
          ? Math.max(0, baseHeightRef.current - currHeightRef.current)
          : 0;
      const needed = rawKb > 0 ? Math.max(0, rawKb - osShrink) + 12 : 0;
      setKbLift(needed);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 90);
    });
    const subHide = Keyboard.addListener(hideEvt, () => setKbLift(0));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, [windowHeight]);

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(orbPulse, { toValue: 1, duration: 1200, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(orbPulse, { toValue: 0, duration: 1200, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [orbPulse]);

  useEffect(() => {
    if (user?.phone && !phoneInput) setPhoneInput(user.phone);
  }, [phoneInput, user?.phone]);

  useEffect(() => {
    void api
      .get('/ai/capabilities')
      .then((res) => {
        setPstnReady(Boolean(res.data?.data?.capabilities?.pstnTelephony?.configured));
      })
      .catch(() => undefined);
    void api
      .get('/ai/call/history')
      .then((res) => setCallHistory(res.data?.data?.calls || []))
      .catch(() => undefined);
    return () => {
      void Speech.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (callStage !== 'CONNECTED') return;
    const t = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callStage]);

  useEffect(() => {
    if (!activeCallId || callStage !== 'RINGING') return;
    const poll = setInterval(async () => {
      try {
        const res = await api.get(`/ai/call/${activeCallId}`);
        const cr = res.data?.data?.callRequest as {
          provider?: string;
          status?: string;
          aiResolutionSummary?: string;
        };
        if (cr?.status) setPstnStatus(cr.status);
        if (cr?.provider) setCallProvider(cr.provider);
        if (cr?.status === 'CONNECTED') {
          setCallStage('CONNECTED');
        } else if (cr?.status === 'COMPLETED') {
          if (cr.aiResolutionSummary) {
            setTurns((prev) => [
              ...prev,
              {
                id: `pstn-${Date.now()}`,
                role: 'assistant',
                timeText: nowTimeLabel(),
                content: cr.aiResolutionSummary!,
              },
            ]);
          }
          setCallStage('ENDED');
        }
      } catch {
        // Ignore transient poll error
      }
    }, 2500);
    return () => clearInterval(poll);
  }, [activeCallId, callStage]);

  const speakNativeVoice = useCallback(
    (text: string, lang: 'HINGLISH' | 'ENGLISH' | 'MARATHI') => {
      if (voiceMuted) return;
      void Speech.stop().catch(() => undefined);
      setIsSpeaking(true);
      Speech.speak(text, {
        language: lang === 'MARATHI' ? 'mr-IN' : lang === 'HINGLISH' ? 'hi-IN' : 'en-IN',
        rate: 0.98,
        pitch: 1.0,
        onDone: () => setIsSpeaking(false),
        onStopped: () => setIsSpeaking(false),
        onError: () => setIsSpeaking(false),
      });
    },
    [voiceMuted]
  );

  const sendMessage = useCallback(
    async (customText?: string, forceChannel?: 'CHAT' | 'VOICE_CALL') => {
      const text = (customText ?? input).trim();
      if (!text || sending) return;
      setErr('');
      const channel = forceChannel || (callStage === 'CONNECTED' || mode === 'CALL' ? 'VOICE_CALL' : 'CHAT');
      const nextUserTurn: ChatTurn = {
        id: `${Date.now()}-u`,
        role: 'user',
        timeText: nowTimeLabel(),
        content: text,
      };
      const updated = [...turns, nextUserTurn];
      setTurns(updated);
      if (!customText) setInput('');
      setSending(true);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

      try {
        let coords: { latitude?: number; longitude?: number } = liveCoords
          ? { latitude: liveCoords.lat, longitude: liveCoords.lng }
          : {};
        if (!liveCoords) {
          try {
            const perm = await Location.getForegroundPermissionsAsync();
            if (perm.granted) {
              const pos = await Location.getLastKnownPositionAsync();
              if (pos) coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
            }
          } catch {
            // Optional GPS enrichment
          }
        }

        const res = await api.post(
          '/ai/concierge',
          {
            channel,
            purpose,
            language,
            message: text,
            history: updated
              .filter((t) => t.id !== 'welcome')
              .slice(-8)
              .map((t) => ({ role: t.role, content: t.content })),
            ...coords,
          },
          { timeout: 15000 }
        );
        const d = res.data?.data as {
          reply?: string;
          candidates?: CandidateMatch[];
          activeRequestId?: string;
          complaint?: ComplaintCard;
        };
        const reply = d?.reply || 'Samajh gaya! FlipZo AI team aapki madad ke liye ready hai.';
        setTurns((prev) => [
          ...prev,
          {
            id: `${Date.now()}-a`,
            role: 'assistant',
            timeText: nowTimeLabel(),
            content: reply,
            candidates: d?.candidates,
            activeRequestId: d?.activeRequestId,
            complaint: d?.complaint,
          },
        ]);
        if (callStage === 'CONNECTED') {
          speakNativeVoice(reply, language);
        }
        await Haptics.selectionAsync().catch(() => undefined);
      } catch (e) {
        setErr(getApiErrorMessage(e));
      } finally {
        setSending(false);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
      }
    },
    [callStage, input, language, liveCoords, mode, purpose, sending, speakNativeVoice, turns]
  );

  const requestCallback = async () => {
    const cleanPhone = phoneInput.replace(/\s+/g, '').trim() || '+919999999999';
    if (calling) return;
    setErr('');
    setCallNotice('');
    setCalling(true);
    try {
      const res = await api.post('/ai/call/request', {
        phone: cleanPhone,
        purpose,
        language,
        notes: 'Requested from FlipZo native mobile app',
      });
      const cr = res.data?.data?.callRequest as {
        id: string;
        provider: string;
        status: string;
      };
      setActiveCallId(cr?.id || null);
      setCallProvider(cr?.provider || 'in-app-ai-call');
      setPstnStatus(cr?.status || 'RINGING');
      setCallSeconds(0);
      setCallNotice(res.data?.data?.message || 'Connecting FlipZo AI Voice Support...');
      setMode('CALL');
      setCallStage('RINGING');
      void api
        .get('/ai/call/history')
        .then((r) => setCallHistory(r.data?.data?.calls || []))
        .catch(() => undefined);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setCalling(false);
    }
  };

  const answerInAppCall = async () => {
    setCallStage('CONNECTED');
    setCallSeconds(0);
    if (activeCallId) {
      await api.patch(`/ai/call/${activeCallId}`, { status: 'CONNECTED' }).catch(() => undefined);
    }
    const chosen = PURPOSES.find((p) => p.id === purpose) || PURPOSES[0];
    await sendMessage(chosen.autoPrompt, 'VOICE_CALL');
  };

  const endInAppCall = async () => {
    void Speech.stop().catch(() => undefined);
    setIsSpeaking(false);
    if (activeCallId) {
      await api
        .patch(`/ai/call/${activeCallId}`, {
          status: 'COMPLETED',
          summary: `Mobile Voice Call ended after ${callSeconds}s (${purpose})`,
        })
        .catch(() => undefined);
    }
    setCallStage('ENDED');
    setCallNotice(`Call ended (${formatTimer(callSeconds)}). Summary added to chat!`);
  };

  const inviteCandidate = async (cand: CandidateMatch, reqId?: string) => {
    setInvitingId(cand.requestId);
    setErr('');
    try {
      if (reqId) {
        await api.post('/matching/invite', {
          requesterRequestId: reqId,
          targetRequestId: cand.requestId,
        });
        setCallNotice(`Match invitation sent to ${cand.user.name}!`);
      } else {
        const res = await api.post(`/requests/${cand.requestId}/respond-broadcast`, {});
        setCallNotice(
          res.data?.data?.status === 'PENDING_OFFER'
            ? `Offer sent to ${cand.user.name}!`
            : 'Match offer submitted!'
        );
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setInvitingId(null);
    }
  };

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  const keyboardLift = kbLift > 0 ? kbLift : insets.bottom;
  const showComposer = mode === 'CHAT' || callStage === 'CONNECTED';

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
      {/* Modern Header */}
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={styles.aiHeaderAvatar}>
          <Ionicons name="sparkles" size={16} color="#FFF" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>FlipZo AI Concierge</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={styles.onlineDotSmall} />
            <Text style={styles.topSub}>
              {pstnReady ? '24×7 AI Voice & Chat Ready' : 'Online · Instant Hinglish AI'}
            </Text>
          </View>
        </View>
        <View style={styles.langRow}>
          {(['HINGLISH', 'ENGLISH'] as const).map((l) => (
            <Pressable
              key={l}
              onPress={() => setLanguage(l)}
              style={[styles.langPill, language === l && styles.langPillActive]}
            >
              <Text style={[styles.langText, language === l && { color: '#FFF' }]}>
                {l === 'HINGLISH' ? 'HI' : 'EN'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Segmented Modern Pill Switcher */}
      <View style={styles.segmentWrap}>
        <View style={styles.segmentTrack}>
          <Pressable
            onPress={() => {
              Keyboard.dismiss();
              setMode('CALL');
            }}
            style={[styles.segmentBtn, mode === 'CALL' && styles.segmentBtnActive]}
          >
            <Ionicons name="call" size={14} color={mode === 'CALL' ? '#FFF' : Colors.navy} />
            <Text style={[styles.segmentText, mode === 'CALL' && { color: '#FFF' }]}>AI Voice Studio</Text>
          </Pressable>
          <Pressable
            onPress={() => setMode('CHAT')}
            style={[styles.segmentBtn, mode === 'CHAT' && styles.segmentBtnActive]}
          >
            <Ionicons name="chatbubbles" size={14} color={mode === 'CHAT' ? '#FFF' : Colors.navy} />
            <Text style={[styles.segmentText, mode === 'CHAT' && { color: '#FFF' }]}>AI Live Chat</Text>
          </Pressable>
        </View>
      </View>

      <View style={{ flex: 1, paddingBottom: keyboardLift }}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => {
            if (mode === 'CHAT') scrollRef.current?.scrollToEnd({ animated: true });
          }}
        >
          {err ? (
            <View style={styles.errCard}>
              <Ionicons name="alert-circle" size={16} color={Colors.danger} />
              <Text style={styles.errText}>{err}</Text>
            </View>
          ) : null}
          {callNotice ? (
            <View style={styles.okCard}>
              <Ionicons name="checkmark-circle" size={16} color={Colors.success} />
              <Text style={styles.okText}>{callNotice}</Text>
            </View>
          ) : null}

          {/* VOICE CALL STUDIO */}
          {mode === 'CALL' && callStage === 'RINGING' && (
            <View style={styles.voiceHeroCard}>
              <View style={styles.heroStatusBar}>
                <View style={styles.heroLivePill}>
                  <View style={[styles.heroLiveDot, { backgroundColor: '#F59E0B' }]} />
                  <Text style={styles.heroLiveLabel}>DIALING · {pstnStatus}</Text>
                </View>
                <View style={styles.heroLangBadge}>
                  <Text style={styles.heroLangBadgeText}>
                    {PURPOSES.find((p) => p.id === purpose)?.label}
                  </Text>
                </View>
              </View>

              <View style={styles.orbStageWrap}>
                <Animated.View
                  style={[
                    styles.orbHaloOuter,
                    {
                      transform: [{ scale: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1.24] }) }],
                      opacity: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.65, 0.2] }),
                    },
                  ]}
                />
                <Animated.View
                  style={[
                    styles.orbOuterRing,
                    {
                      transform: [{ scale: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] }) }],
                    },
                  ]}
                >
                  <View style={styles.orbInnerCircle}>
                    <Ionicons name="call" size={30} color="#FFF" />
                  </View>
                </Animated.View>
              </View>

              <Text style={styles.voiceHeroTitle}>
                {callProvider === 'in-app-ai-call'
                  ? 'Connecting FlipZo AI Desk...'
                  : `Ringing ${phoneInput}`}
              </Text>
              <Text style={styles.voiceHeroSub}>
                {callProvider === 'in-app-ai-call'
                  ? `Instant ${language === 'ENGLISH' ? 'English' : 'Hinglish'} voice agent ready to assist`
                  : `Phone call triggered via ${callProvider} · Answer on your phone ya neeche In-App join karein`}
              </Text>

              <View style={styles.callHudActions}>
                <Pressable onPress={endInAppCall} style={styles.hudDeclineCircle}>
                  <Ionicons name="close" size={22} color="#FFF" />
                </Pressable>
                <Pressable onPress={answerInAppCall} style={styles.hudAnswerPill}>
                  <Ionicons name="call" size={18} color="#FFF" />
                  <Text style={styles.answerText}>Answer In-App AI</Text>
                </Pressable>
              </View>
            </View>
          )}

          {mode === 'CALL' && callStage === 'CONNECTED' && (
            <View style={[styles.voiceHeroCard, styles.voiceHeroConnected]}>
              <View style={styles.heroStatusBar}>
                <View style={styles.heroLivePill}>
                  <View style={[styles.heroLiveDot, { backgroundColor: '#10B981' }]} />
                  <Text style={styles.heroLiveLabel}>LIVE VOICE · {formatTimer(callSeconds)}</Text>
                </View>
                <View style={styles.heroLangBadge}>
                  <Text style={styles.heroLangBadgeText}>
                    {language === 'ENGLISH' ? 'EN Voice' : 'Hinglish AI'}
                  </Text>
                </View>
              </View>

              <View style={styles.orbStageWrap}>
                <Animated.View
                  style={[
                    styles.orbHaloOuter,
                    {
                      borderColor: 'rgba(16, 185, 129, 0.5)',
                      backgroundColor: 'rgba(16, 185, 129, 0.14)',
                      transform: [{ scale: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.22] }) }],
                    },
                  ]}
                />
                <View style={[styles.orbOuterRing, { borderColor: 'rgba(52, 211, 153, 0.7)' }]}>
                  <View style={[styles.orbInnerCircle, { backgroundColor: '#10B981' }]}>
                    <Ionicons name={isSpeaking ? 'volume-high' : 'mic'} size={30} color="#FFF" />
                  </View>
                </View>
              </View>

              {/* Animated Equalizer Soundwave */}
              <View style={styles.eqRow}>
                {[0.55, 0.95, 0.7, 1.0, 0.65, 0.9, 0.5].map((amp, idx) => (
                  <Animated.View
                    key={idx}
                    style={[
                      styles.eqBar,
                      {
                        backgroundColor: isSpeaking ? '#34D399' : '#A78BFA',
                        transform: [
                          {
                            scaleY: orbPulse.interpolate({
                              inputRange: [0, 0.5, 1],
                              outputRange: idx % 2 === 0 ? [0.45, amp * 1.4, 0.55] : [amp, 0.45, amp * 1.25],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                ))}
              </View>

              <Text style={styles.voiceHeroTitle}>
                {isSpeaking ? 'FlipZo AI Speaking...' : 'Connected & Listening'}
              </Text>
              <Text style={styles.voiceHeroSub}>
                Neeche chat box me message bhejein — AI turant padh kar voice reply karega
              </Text>

              <View style={styles.callHudDock}>
                <Pressable
                  onPress={() => {
                    const nextMuted = !voiceMuted;
                    setVoiceMuted(nextMuted);
                    if (nextMuted) void Speech.stop().catch(() => undefined);
                  }}
                  style={[styles.dockBtn, voiceMuted && styles.dockBtnWarn]}
                >
                  <Ionicons name={voiceMuted ? 'volume-mute' : 'volume-high'} size={18} color="#FFF" />
                  <Text style={styles.dockBtnLabel}>{voiceMuted ? 'Muted' : 'Speaker'}</Text>
                </Pressable>
                <Pressable onPress={() => setMode('CHAT')} style={styles.dockBtn}>
                  <Ionicons name="chatbubble-ellipses" size={18} color="#FFF" />
                  <Text style={styles.dockBtnLabel}>Full Chat</Text>
                </Pressable>
                <Pressable onPress={endInAppCall} style={[styles.dockBtn, styles.dockBtnDanger]}>
                  <Ionicons name="call" size={18} color="#FFF" />
                  <Text style={styles.dockBtnLabel}>End</Text>
                </Pressable>
              </View>
            </View>
          )}

          {mode === 'CALL' && (callStage === 'SETUP' || callStage === 'ENDED') && (
            <View style={{ gap: 12 }}>
              {/* Premium Concierge Voice HUD */}
              <View style={styles.voiceHeroCard}>
                <View style={styles.heroStatusBar}>
                  <View style={styles.heroLivePill}>
                    <View style={styles.heroLiveDot} />
                    <Text style={styles.heroLiveLabel}>CONCIERGE DESK · 24×7</Text>
                  </View>
                  <View style={styles.heroLangBadge}>
                    <Text style={styles.heroLangBadgeText}>
                      {PURPOSES.find((p) => p.id === purpose)?.label}
                    </Text>
                  </View>
                </View>

                <View style={styles.orbStageWrap}>
                  <Animated.View
                    style={[
                      styles.orbHaloOuter,
                      {
                        transform: [{ scale: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.2] }) }],
                        opacity: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0.15] }),
                      },
                    ]}
                  />
                  <Animated.View
                    style={[
                      styles.orbOuterRing,
                      {
                        transform: [{ scale: orbPulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }) }],
                      },
                    ]}
                  >
                    <View style={styles.orbInnerCircle}>
                      <Ionicons name="mic" size={30} color="#FFF" />
                    </View>
                  </Animated.View>
                </View>

                {/* Equalizer Preview */}
                <View style={styles.eqRow}>
                  {[0.5, 0.9, 0.65, 1.0, 0.6, 0.85, 0.5].map((amp, idx) => (
                    <Animated.View
                      key={idx}
                      style={[
                        styles.eqBar,
                        {
                          transform: [
                            {
                              scaleY: orbPulse.interpolate({
                                inputRange: [0, 0.5, 1],
                                outputRange: idx % 2 === 0 ? [0.4, amp, 0.5] : [amp * 0.85, 0.4, amp],
                              }),
                            },
                          ],
                        },
                      ]}
                    />
                  ))}
                </View>

                <Text style={styles.voiceHeroTitle}>
                  {callStage === 'ENDED' ? 'Voice Session Saved' : 'Talk to FlipZo AI Concierge'}
                </Text>
                <Text style={styles.voiceHeroSub}>
                  {callStage === 'ENDED'
                    ? 'Aapki call summary chat history me add ho gayi hai. Dubara start karein!'
                    : 'Zero wait time · Live Hinglish/English voice help ya instant phone callback'}
                </Text>

                <Pressable onPress={answerInAppCall} style={styles.instantCallPrimaryBtn}>
                  <View style={styles.ctaIconBubble}>
                    <Ionicons name="radio" size={16} color="#065F46" />
                  </View>
                  <Text style={styles.instantCallPrimaryText}>Start Instant In-App AI Call</Text>
                  <Ionicons name="arrow-forward-circle" size={20} color="#FFF" />
                </Pressable>

                {/* Micro Trust Strip */}
                <View style={styles.trustStrip}>
                  <View style={styles.trustChip}>
                    <Ionicons name="flash" size={11} color="#34D399" />
                    <Text style={styles.trustChipText}>Instant Reply</Text>
                  </View>
                  <View style={styles.trustChip}>
                    <Ionicons name="shield-checkmark" size={11} color="#A78BFA" />
                    <Text style={styles.trustChipText}>PIN-Safe AI</Text>
                  </View>
                  <View style={styles.trustChip}>
                    <Ionicons name="call" size={11} color="#60A5FA" />
                    <Text style={styles.trustChipText}>HD Callback</Text>
                  </View>
                </View>
              </View>

              {/* Uber/Rapido Style 2x2 Topic Cards */}
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeaderRow}>
                  <View>
                    <Text style={styles.sectionHeading}>What do you need help with?</Text>
                    <Text style={styles.sectionSubHeading}>Tap a card to set your live call priority</Text>
                  </View>
                </View>

                <View style={styles.topicGrid}>
                  {PURPOSES.slice(0, 4).map((p) => {
                    const active = purpose === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => setPurpose(p.id)}
                        style={[styles.topicTile, active && styles.topicTileActive]}
                      >
                        <View style={styles.topicTileTop}>
                          <View style={[styles.topicIconBox, { backgroundColor: p.tint }]}>
                            <Ionicons name={p.icon} size={17} color={p.accent} />
                          </View>
                          {active ? (
                            <View style={styles.topicCheck}>
                              <Ionicons name="checkmark" size={11} color="#FFF" />
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.topicTileTitle}>{p.label}</Text>
                        <Text style={styles.topicTileSub} numberOfLines={1}>
                          {p.sub}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {(() => {
                  const gen = PURPOSES[4];
                  const active = purpose === gen.id;
                  return (
                    <Pressable
                      onPress={() => setPurpose(gen.id)}
                      style={[styles.generalRowCard, active && styles.topicTileActive]}
                    >
                      <View style={[styles.topicIconBox, { backgroundColor: gen.tint }]}>
                        <Ionicons name={gen.icon} size={16} color={gen.accent} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.topicTileTitle}>{gen.label}</Text>
                        <Text style={styles.topicTileSub}>{gen.sub}</Text>
                      </View>
                      {active ? (
                        <View style={styles.topicCheck}>
                          <Ionicons name="checkmark" size={11} color="#FFF" />
                        </View>
                      ) : (
                        <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                      )}
                    </Pressable>
                  );
                })()}
              </View>

              {/* Express Phone Callback Card */}
              <View style={styles.callbackCard}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.callbackBadgeIcon}>
                    <Ionicons name="phone-portrait-outline" size={18} color={Colors.primaryDark} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sectionHeading}>Prefer a Real Phone Call?</Text>
                    <Text style={styles.sectionSubHeading}>
                      {pstnReady
                        ? 'Live AI voice executive will call your number'
                        : 'Instant callback queue · Answer on phone or in-app'}
                    </Text>
                  </View>
                </View>

                <View style={styles.phoneComboRow}>
                  <View style={styles.flagBox}>
                    <Text style={styles.flagText}>IN</Text>
                  </View>
                  <TextInput
                    value={phoneInput}
                    onChangeText={setPhoneInput}
                    keyboardType="phone-pad"
                    placeholder="+919876543210"
                    placeholderTextColor="#94A3B8"
                    style={styles.phoneInputClean}
                  />
                  <Pressable onPress={requestCallback} disabled={calling} style={styles.callbackBtnPill}>
                    {calling ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <>
                        <Ionicons name="call" size={14} color="#FFF" />
                        <Text style={styles.callbackBtnText}>Call Me</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>

              {callHistory.length > 0 && (
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionHeading}>Recent Support Activity</Text>
                    <View style={styles.countPill}>
                      <Text style={styles.countPillText}>{callHistory.length}</Text>
                    </View>
                  </View>
                  {callHistory.slice(0, 4).map((ch) => {
                    const isDone = ch.status === 'COMPLETED';
                    const isFail = ch.status === 'FAILED';
                    return (
                      <View key={ch._id} style={styles.histRow}>
                        <View
                          style={[
                            styles.histIcon,
                            isDone && { backgroundColor: '#ECFDF5' },
                            isFail && { backgroundColor: '#FEF2F2' },
                          ]}
                        >
                          <Ionicons
                            name={isDone ? 'checkmark-done' : isFail ? 'close-circle' : 'call-outline'}
                            size={15}
                            color={isDone ? '#059669' : isFail ? '#DC2626' : Colors.primaryDark}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.histTitle} numberOfLines={1}>
                            {ch.purpose.replace(/_/g, ' ')}
                          </Text>
                          <Text style={styles.histSub} numberOfLines={1}>
                            {ch.phone} · {ch.provider}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.histBadgePill,
                            isDone && { backgroundColor: '#DCFCE7' },
                            isFail && { backgroundColor: '#FEE2E2' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.histBadgeText,
                              isDone && { color: '#065F46' },
                              isFail && { color: '#B91C1C' },
                            ]}
                          >
                            {ch.status}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          {/* LIVE CHAT WORKSPACE */}
          {(mode === 'CHAT' || callStage === 'CONNECTED') && (
            <View style={{ gap: 12 }}>
              {/* Creative 2x2 Quick Prompts Grid on fresh chat */}
              {mode === 'CHAT' && turns.length <= 1 ? (
                <View style={styles.quickGrid}>
                  {QUICK_CARDS.map((card) => (
                    <Pressable
                      key={card.title}
                      onPress={() => void sendMessage(card.prompt)}
                      style={styles.quickGridCard}
                    >
                      <View style={[styles.quickGridIcon, { backgroundColor: card.bg }]}>
                        <Ionicons name={card.icon} size={18} color={card.color} />
                      </View>
                      <Text style={styles.quickGridTitle}>{card.title}</Text>
                      <Text style={styles.quickGridSub}>{card.sub}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingRight: 16 }}
                >
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {QUICK_CARDS.map((card) => (
                      <Pressable
                        key={card.title}
                        onPress={() => void sendMessage(card.prompt)}
                        style={styles.quickChip}
                      >
                        <Ionicons name={card.icon} size={13} color={card.color} />
                        <Text style={styles.quickText}>{card.title}</Text>
                      </Pressable>
                    ))}
                  </View>
                </ScrollView>
              )}

              {/* Message Thread */}
              <View style={styles.chatBox}>
                {turns.map((t) => {
                  const isUser = t.role === 'user';
                  return (
                    <View key={t.id} style={{ gap: 8 }}>
                      <View style={[styles.msgRow, isUser && styles.msgRowUser]}>
                        {!isUser ? (
                          <View style={styles.botAvatarBadge}>
                            <Ionicons name="sparkles" size={13} color="#FFF" />
                          </View>
                        ) : null}
                        <View
                          style={[
                            styles.bubble,
                            isUser ? styles.userBubble : styles.aiBubble,
                          ]}
                        >
                          <Text style={[styles.bubbleText, isUser && { color: '#FFF' }]}>
                            {t.content}
                          </Text>
                          {t.timeText ? (
                            <Text style={[styles.timeText, isUser && { color: '#DDD6FE' }]}>
                              {t.timeText}
                            </Text>
                          ) : null}
                        </View>
                      </View>

                      {t.candidates && t.candidates.length > 0 && (
                        <View style={{ gap: 8, paddingLeft: 36 }}>
                          {t.candidates.slice(0, 3).map((c) => (
                            <View key={c.requestId} style={styles.candCard}>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.candName}>
                                  {c.user.verifiedLegalName || c.user.name} · {formatINR(c.agreedAmount)}
                                </Text>
                                <Text style={styles.candMeta}>
                                  {formatDistanceCompact(c.distanceKm)} away · ★ {c.user.reputation?.score?.toFixed(1) || '5.0'} · {c.areaLabel}
                                </Text>
                              </View>
                              <Pressable
                                onPress={() => void inviteCandidate(c, t.activeRequestId)}
                                disabled={invitingId === c.requestId}
                                style={styles.inviteBtn}
                              >
                                <Text style={styles.inviteText}>
                                  {invitingId === c.requestId ? 'Sending...' : 'Invite'}
                                </Text>
                              </Pressable>
                            </View>
                          ))}
                        </View>
                      )}

                      {t.complaint && (
                        <View style={[styles.complaintCard, { marginLeft: 36 }]}>
                          <Text style={styles.complaintTitle}>
                            Fraud Complaint Raised · {t.complaint.complaintCode}
                          </Text>
                          <Text style={styles.complaintSub}>
                            Helpline: {t.complaint.helpline} · Cyber Portal ready
                          </Text>
                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                            <Pressable
                              onPress={() => {
                                const url = t.complaint!.pdfUrl.startsWith('http')
                                  ? t.complaint!.pdfUrl
                                  : `${SERVER_ORIGIN}${t.complaint!.pdfUrl}`;
                                void Linking.openURL(url);
                              }}
                              style={[styles.complaintBtn, { flex: 1 }]}
                            >
                              <Text style={styles.complaintBtnText}>Download PDF</Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                void Linking.openURL(
                                  t.complaint!.cyberPortalUrl || 'https://cybercrime.gov.in'
                                )
                              }
                              style={[styles.complaintBtn, { flex: 1, backgroundColor: '#1E293B' }]}
                            >
                              <Text style={styles.complaintBtnText}>1930 Portal</Text>
                            </Pressable>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
                {sending && (
                  <View style={styles.msgRow}>
                    <View style={styles.botAvatarBadge}>
                      <Ionicons name="sparkles" size={13} color="#FFF" />
                    </View>
                    <View style={[styles.bubble, styles.aiBubble, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                      <ActivityIndicator size="small" color={Colors.primary} />
                      <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.textMuted }}>
                        FlipZo AI is typing...
                      </Text>
                    </View>
                  </View>
                )}
              </View>
            </View>
          )}
        </ScrollView>

        {/* Floating Composer Always Seated Directly Above Android Keyboard */}
        {showComposer ? (
          <View style={styles.inputBar}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={
                callStage === 'CONNECTED'
                  ? 'Type during voice call — AI replies aloud...'
                  : 'Ask FlipZo AI anything in Hinglish / EN...'
              }
              placeholderTextColor="#94A3B8"
              style={styles.chatInput}
              returnKeyType="send"
              onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 140)}
              onSubmitEditing={() => void sendMessage()}
            />
            <Pressable
              onPress={() => void sendMessage()}
              disabled={sending || !input.trim()}
              style={[
                styles.sendBtn,
                (!input.trim() || sending) && { opacity: 0.55 },
              ]}
            >
              <Ionicons name="send" size={17} color="#FFF" />
            </Pressable>
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F5F3FF' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDE9FE',
  },
  backBtn: { padding: 6 },
  aiHeaderAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDotSmall: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  topTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  topSub: { fontSize: 11, fontWeight: '600', color: '#059669' },
  langRow: { flexDirection: 'row', gap: 4 },
  langPill: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 9, backgroundColor: '#F1F5F9' },
  langPillActive: { backgroundColor: Colors.primary },
  langText: { fontSize: 10, fontWeight: '900', color: Colors.navy },
  segmentWrap: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDE9FE',
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 11,
  },
  segmentBtnActive: { backgroundColor: Colors.primary },
  segmentText: { fontSize: 12, fontWeight: '900', color: Colors.navy },
  scroll: { padding: 14, gap: 12, paddingBottom: 20 },
  errCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.dangerBg,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    borderRadius: 14,
    padding: 10,
  },
  errText: { flex: 1, color: Colors.danger, fontSize: 12, fontWeight: '700' },
  okCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.successBg,
    borderRadius: 14,
    padding: 10,
  },
  okText: { flex: 1, color: Colors.success, fontSize: 12, fontWeight: '700' },
  voiceHeroCard: {
    backgroundColor: '#0F0726',
    borderRadius: 26,
    padding: 18,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#3B1E7A',
    elevation: 8,
  },
  voiceHeroConnected: {
    borderColor: '#065F46',
    backgroundColor: '#091B18',
  },
  heroStatusBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  heroLivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  heroLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  heroLiveLabel: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  heroLangBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.25)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.4)',
  },
  heroLangBadgeText: {
    color: '#DDD6FE',
    fontSize: 10,
    fontWeight: '800',
  },
  orbStageWrap: {
    width: 104,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  orbHaloOuter: {
    position: 'absolute',
    width: 102,
    height: 102,
    borderRadius: 51,
    backgroundColor: 'rgba(139, 92, 246, 0.16)',
    borderWidth: 1.5,
    borderColor: 'rgba(167, 139, 250, 0.45)',
  },
  orbOuterRing: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: 'rgba(139, 92, 246, 0.25)',
    borderWidth: 2,
    borderColor: 'rgba(196, 181, 253, 0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbInnerCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 20,
    marginVertical: 2,
  },
  eqBar: {
    width: 4,
    height: 16,
    borderRadius: 2,
    backgroundColor: '#A78BFA',
  },
  voiceHeroTitle: { color: '#FFF', fontSize: 18, fontWeight: '900', textAlign: 'center' },
  voiceHeroSub: { color: '#CBD5E1', fontSize: 12, textAlign: 'center', lineHeight: 17, paddingHorizontal: 6 },
  instantCallPrimaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#10B981',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 4,
  },
  ctaIconBubble: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  instantCallPrimaryText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  trustStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 2,
    flexWrap: 'wrap',
  },
  trustChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
  },
  trustChipText: {
    color: '#CBD5E1',
    fontSize: 10,
    fontWeight: '700',
  },
  callHudActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    marginTop: 6,
  },
  hudDeclineCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hudAnswerPill: {
    flex: 1,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  callHudDock: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
    marginTop: 6,
  },
  dockBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 14,
    paddingVertical: 11,
  },
  dockBtnWarn: {
    backgroundColor: '#D97706',
  },
  dockBtnDanger: {
    backgroundColor: Colors.danger,
  },
  dockBtnLabel: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '800',
  },
  answerText: { color: '#FFF', fontSize: 13, fontWeight: '900' },
  sectionCard: {
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 15,
    gap: 11,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    elevation: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionHeading: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  sectionSubHeading: { fontSize: 11, color: Colors.textMuted, fontWeight: '600', marginTop: 1 },
  topicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  topicTile: {
    width: '48.3%',
    backgroundColor: '#FAF9FF',
    borderRadius: 16,
    padding: 12,
    gap: 4,
    borderWidth: 1.5,
    borderColor: '#EDE9FE',
  },
  topicTileActive: {
    backgroundColor: '#F5F3FF',
    borderColor: Colors.primary,
  },
  topicTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  topicIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicCheck: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicTileTitle: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  topicTileSub: { fontSize: 11, color: Colors.textMuted, fontWeight: '600' },
  generalRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FAF9FF',
    borderRadius: 16,
    padding: 11,
    borderWidth: 1.5,
    borderColor: '#EDE9FE',
  },
  callbackCard: {
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 15,
    gap: 12,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    elevation: 2,
  },
  callbackBadgeIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phoneComboRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 16,
    padding: 5,
    gap: 8,
  },
  flagBox: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 11,
    marginLeft: 2,
  },
  flagText: { fontSize: 11, fontWeight: '900', color: Colors.navy },
  phoneInputClean: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    color: Colors.navy,
    paddingVertical: 6,
  },
  callbackBtnPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.navy,
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 12,
    justifyContent: 'center',
  },
  callbackBtnText: { color: '#FFF', fontSize: 12, fontWeight: '900' },
  countPill: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
  },
  countPillText: { fontSize: 11, fontWeight: '900', color: Colors.primaryDark },
  histRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  histIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  histTitle: { fontSize: 12, fontWeight: '900', color: Colors.navy },
  histSub: { fontSize: 11, color: Colors.textMuted, marginTop: 1 },
  histBadgePill: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
  },
  histBadgeText: { fontSize: 10, fontWeight: '900', color: Colors.primaryDark },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickGridCard: {
    width: '48.3%',
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 13,
    gap: 5,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    elevation: 2,
  },
  quickGridIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickGridTitle: { fontSize: 13, fontWeight: '900', color: Colors.navy, marginTop: 2 },
  quickGridSub: { fontSize: 11, color: Colors.textMuted, fontWeight: '600' },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: 99,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  quickText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  chatBox: { gap: 12 },
  msgRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  botAvatarBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, maxWidth: '82%', gap: 3 },
  aiBubble: {
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#EDE9FE',
    borderBottomLeftRadius: 5,
    elevation: 1,
  },
  userBubble: {
    backgroundColor: Colors.primary,
    borderBottomRightRadius: 5,
  },
  bubbleText: { fontSize: 13, lineHeight: 19, color: Colors.navy },
  timeText: { fontSize: 9, fontWeight: '700', color: '#94A3B8', alignSelf: 'flex-end' },
  candCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  candName: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  candMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  inviteBtn: { backgroundColor: Colors.primary, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  inviteText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  complaintCard: {
    backgroundColor: Colors.dangerBg,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    gap: 4,
  },
  complaintTitle: { fontSize: 13, fontWeight: '900', color: Colors.danger },
  complaintSub: { fontSize: 11, color: Colors.navy },
  complaintBtn: {
    backgroundColor: Colors.danger,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  complaintBtnText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderTopWidth: 1,
    borderTopColor: '#EDE9FE',
  },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: 22,
    paddingHorizontal: 15,
    paddingVertical: 10,
    fontSize: 13,
    color: Colors.navy,
    backgroundColor: '#F8FAFC',
  },
  sendBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 22,
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
