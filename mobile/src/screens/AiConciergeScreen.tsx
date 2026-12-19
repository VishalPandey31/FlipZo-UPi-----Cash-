import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE_URL, SERVER_ORIGIN } from '../config/env';
import { useAuth } from '../context/AuthContext';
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

const PURPOSES: Array<{ id: CallPurpose; label: string; autoPrompt: string }> = [
  {
    id: 'NO_MATCH_FOUND',
    label: 'Find Peer',
    autoPrompt: 'Please check nearby compatible matches for me across a wider radius.',
  },
  {
    id: 'ACTIVE_MATCH_OTP',
    label: 'Match / OTP',
    autoPrompt: 'I need help with my active match, coordination, and 4-digit Meetup OTP.',
  },
  {
    id: 'VERIFICATION_HELP',
    label: 'KYC Help',
    autoPrompt: 'Please check my verification status and tell me what is pending.',
  },
  {
    id: 'EXCHANGE_DISPUTE',
    label: 'Dispute',
    autoPrompt: 'I have a payment or cash exchange dispute and need urgent help.',
  },
  {
    id: 'GENERAL_SUPPORT',
    label: 'General',
    autoPrompt: 'Hello FlipZo AI, explain how FlipZo safe meetup and limits work.',
  },
];

const QUICK_PROMPTS = [
  'Find nearby users within 10km',
  'Check my active match & OTP status',
  'How do I complete KYC approval faster?',
  'Counterparty paid less / UPI dispute',
];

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
  const [mode, setMode] = useState<'CALL' | 'CHAT'>(route?.params?.initialMode || 'CALL');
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
      content: route?.params?.peerName
        ? `Namaste! Aap ${route.params.peerName} ke meetup coordination ya safety help ke liye yahin FlipZo AI Voice Call ya Chat kar sakte ho.`
        : 'Namaste! Main FlipZo AI Support Agent hoon. Aap match dhoondhne, KYC verification ya kisi dispute/fraud help ke liye live AI Voice Call ya Chat kar sakte ho.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [calling, setCalling] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState('');
  const [err, setErr] = useState('');
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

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

  // Live poll PSTN / Bolna / Twilio call state when ringing
  useEffect(() => {
    if (!activeCallId || callStage !== 'RINGING') return;
    const poll = setInterval(async () => {
      try {
        const res = await api.get(`/ai/call/${activeCallId}`);
        const cr = res.data?.data?.callRequest as {
          provider?: string;
          status?: string;
          aiResolutionSummary?: string;
          failureReason?: string;
        };
        if (cr?.status) setPstnStatus(cr.status);
        if (cr?.provider) setCallProvider(cr.provider);
        if (cr?.status === 'CONNECTED') {
          setCallStage('CONNECTED');
        } else if (cr?.status === 'COMPLETED') {
          if (cr.aiResolutionSummary) {
            setTurns((prev) => [
              ...prev,
              { id: `pstn-${Date.now()}`, role: 'assistant', content: cr.aiResolutionSummary! },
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
      const nextUserTurn: ChatTurn = { id: `${Date.now()}-u`, role: 'user', content: text };
      const updated = [...turns, nextUserTurn];
      setTurns(updated);
      if (!customText) setInput('');
      setSending(true);

      try {
        let coords: { latitude?: number; longitude?: number } = {};
        try {
          const perm = await Location.getForegroundPermissionsAsync();
          if (perm.granted) {
            const pos = await Location.getLastKnownPositionAsync();
            if (pos) coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          }
        } catch {
          // Optional GPS enrichment
        }

        const res = await api.post('/ai/concierge', {
          channel,
          purpose,
          language,
          message: text,
          history: updated
            .filter((t) => t.id !== 'welcome')
            .slice(-8)
            .map((t) => ({ role: t.role, content: t.content })),
          ...coords,
        });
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
    [callStage, input, language, mode, purpose, sending, speakNativeVoice, turns]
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
    setCallNotice(`Call ended (${formatTimer(callSeconds)}). Conversation summary saved below.`);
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
        const res = await api.post(`/requests/${cand.requestId}/accept-broadcast`, {});
        navigation.navigate('MatchRoom', { matchId: res.data.data.match.id });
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

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>FlipZo AI Call &amp; Chat</Text>
          <Text style={styles.topSub}>
            {pstnReady ? 'Phone + In-App Voice Ready' : '24×7 In-App Voice & Fraud Help'}
          </Text>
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

      {/* Mode Tabs */}
      <View style={styles.modeSwitchRow}>
        <Pressable
          onPress={() => setMode('CALL')}
          style={[styles.modeTab, mode === 'CALL' && styles.modeTabActive]}
        >
          <Ionicons name="call" size={14} color={mode === 'CALL' ? '#FFF' : Colors.navy} />
          <Text style={[styles.modeTabText, mode === 'CALL' && { color: '#FFF' }]}>AI Voice Call</Text>
        </Pressable>
        <Pressable
          onPress={() => setMode('CHAT')}
          style={[styles.modeTab, mode === 'CHAT' && styles.modeTabActive]}
        >
          <Ionicons name="chatbubbles" size={14} color={mode === 'CHAT' ? '#FFF' : Colors.navy} />
          <Text style={[styles.modeTabText, mode === 'CHAT' && { color: '#FFF' }]}>AI Live Chat</Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          {err ? <Text style={styles.errText}>{err}</Text> : null}
          {callNotice ? <Text style={styles.okText}>{callNotice}</Text> : null}

          {/* RINGING STATE */}
          {mode === 'CALL' && callStage === 'RINGING' && (
            <View style={styles.activeCallCard}>
              <View style={styles.ringCircle}>
                <Ionicons name="call" size={34} color="#FFF" />
              </View>
              <Text style={styles.activeCallTitle}>
                {callProvider === 'in-app-ai-call'
                  ? 'Incoming FlipZo AI Voice Call'
                  : `Calling ${phoneInput} (${pstnStatus})...`}
              </Text>
              <Text style={styles.activeCallSub}>
                Purpose: {purpose} · Language: {language}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginTop: 6 }}>
                <Pressable onPress={answerInAppCall} style={[styles.answerBtn, { flex: 1 }]}>
                  <Ionicons name="call" size={16} color="#FFF" />
                  <Text style={styles.answerText}>Answer Voice Call</Text>
                </Pressable>
                <Pressable onPress={endInAppCall} style={styles.declineCallBtn}>
                  <Ionicons name="close" size={18} color="#FFF" />
                </Pressable>
              </View>
            </View>
          )}

          {/* CONNECTED LIVE CALL STATE */}
          {mode === 'CALL' && callStage === 'CONNECTED' && (
            <View style={styles.activeCallCard}>
              <View style={[styles.ringCircle, { backgroundColor: Colors.success }]}>
                <Ionicons name={isSpeaking ? 'volume-high' : 'mic'} size={34} color="#FFF" />
              </View>
              <Text style={styles.activeCallTitle}>Connected · {formatTimer(callSeconds)}</Text>
              <Text style={styles.activeCallSub}>
                {isSpeaking
                  ? 'FlipZo AI is speaking...'
                  : 'Ask anything below — AI will reply with live voice'}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginTop: 4 }}>
                <Pressable
                  onPress={() => {
                    const nextMuted = !voiceMuted;
                    setVoiceMuted(nextMuted);
                    if (nextMuted) void Speech.stop().catch(() => undefined);
                  }}
                  style={[styles.ctrlBtn, { flex: 1 }, voiceMuted && { backgroundColor: '#F59E0B' }]}
                >
                  <Ionicons name={voiceMuted ? 'volume-mute' : 'volume-high'} size={16} color="#FFF" />
                  <Text style={styles.answerText}>{voiceMuted ? 'Unmute Voice' : 'Speaker On'}</Text>
                </Pressable>
                <Pressable onPress={endInAppCall} style={[styles.declineCallBtn, { flex: 1, borderRadius: 14 }]}>
                  <Ionicons name="call" size={16} color="#FFF" />
                  <Text style={styles.answerText}>End Call</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* CALL SETUP CARD */}
          {mode === 'CALL' && (callStage === 'SETUP' || callStage === 'ENDED') && (
            <View style={styles.callCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="call" size={18} color="#FFF" />
                <Text style={styles.callTitle}>
                  {callStage === 'ENDED' ? 'Call Again / Choose Topic' : 'Start Live AI Support Call'}
                </Text>
              </View>
              <View style={styles.purposeRow}>
                {PURPOSES.map((p) => (
                  <Pressable
                    key={p.id}
                    onPress={() => setPurpose(p.id)}
                    style={[styles.purposeChip, purpose === p.id && styles.purposeChipActive]}
                  >
                    <Text style={[styles.purposeText, purpose === p.id && { color: Colors.primaryDark }]}>
                      {p.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={phoneInput}
                  onChangeText={setPhoneInput}
                  keyboardType="phone-pad"
                  placeholder="+919876543210"
                  placeholderTextColor="#CBD5E1"
                  style={styles.phoneInput}
                />
                <Pressable onPress={requestCallback} disabled={calling} style={styles.callBtn}>
                  {calling ? (
                    <ActivityIndicator size="small" color={Colors.primaryDark} />
                  ) : (
                    <Text style={styles.callBtnText}>Call Now</Text>
                  )}
                </Pressable>
              </View>
              <Pressable onPress={answerInAppCall} style={styles.instantVoiceLink}>
                <Ionicons name="mic" size={14} color="#EDE9FE" />
                <Text style={styles.instantVoiceText}>Or Answer Instant In-App Voice Call Right Now →</Text>
              </Pressable>
            </View>
          )}

          {/* Quick Prompts */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 2 }}>
            {QUICK_PROMPTS.map((q) => (
              <Pressable key={q} onPress={() => void sendMessage(q)} style={styles.quickChip}>
                <Text style={styles.quickText}>{q}</Text>
              </Pressable>
            ))}
          </ScrollView>

          {/* Chat & Call Transcript Thread + Actionable Match / Complaint Cards */}
          <View style={styles.chatBox}>
            {turns.map((t) => (
              <View key={t.id} style={{ gap: 8 }}>
                <View style={[styles.bubble, t.role === 'user' ? styles.userBubble : styles.aiBubble]}>
                  <Text style={[styles.bubbleText, t.role === 'user' && { color: '#FFF' }]}>
                    {t.content}
                  </Text>
                </View>

                {t.candidates && t.candidates.length > 0 && (
                  <View style={{ gap: 8 }}>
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
                  <View style={styles.complaintCard}>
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
                        onPress={() => void Linking.openURL(t.complaint!.cyberPortalUrl || 'https://cybercrime.gov.in')}
                        style={[styles.complaintBtn, { flex: 1, backgroundColor: '#1E293B' }]}
                      >
                        <Text style={styles.complaintBtnText}>1930 Portal</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            ))}
            {sending && (
              <View style={[styles.bubble, styles.aiBubble]}>
                <ActivityIndicator size="small" color={Colors.primary} />
              </View>
            )}
          </View>

          {callHistory.length > 0 && mode === 'CALL' && callStage === 'SETUP' && (
            <View style={styles.histCard}>
              <Text style={styles.histHead}>Recent Support Calls ({callHistory.length})</Text>
              {callHistory.slice(0, 3).map((ch) => (
                <View key={ch._id} style={styles.histRow}>
                  <Text style={styles.histSub} numberOfLines={1}>
                    {ch.purpose} · {ch.phone}
                  </Text>
                  <Text style={styles.histBadge}>{ch.status}</Text>
                </View>
              ))}
            </View>
          )}
        </ScrollView>

        <View style={styles.inputBar}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={
              callStage === 'CONNECTED'
                ? 'Type during voice call — AI replies aloud...'
                : 'Ask FlipZo AI anything (or type in Hinglish)...'
            }
            style={styles.chatInput}
            onSubmitEditing={() => void sendMessage()}
          />
          <Pressable onPress={() => void sendMessage()} disabled={sending} style={styles.sendBtn}>
            <Ionicons name="send" size={18} color="#FFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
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
  topSub: { fontSize: 11, color: Colors.textMuted },
  langRow: { flexDirection: 'row', gap: 4 },
  langPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: '#F1F5F9' },
  langPillActive: { backgroundColor: Colors.primary },
  langText: { fontSize: 10, fontWeight: '800', color: Colors.navy },
  modeSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
  },
  modeTabActive: { backgroundColor: Colors.primary },
  modeTabText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  scroll: { padding: 14, gap: 12, paddingBottom: 20 },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  okText: { backgroundColor: Colors.successBg, color: Colors.success, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  activeCallCard: {
    backgroundColor: '#3B0764',
    borderRadius: 22,
    padding: 18,
    alignItems: 'center',
    gap: 8,
  },
  ringCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeCallTitle: { color: '#FFF', fontSize: 17, fontWeight: '900', textAlign: 'center' },
  activeCallSub: { color: '#DDD6FE', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  answerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.success,
    paddingVertical: 12,
    borderRadius: 14,
  },
  ctrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingVertical: 11,
    borderRadius: 14,
  },
  declineCallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.danger,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
  },
  answerText: { color: '#FFF', fontSize: 13, fontWeight: '900' },
  callCard: {
    backgroundColor: '#4C1D95',
    borderRadius: 20,
    padding: 15,
    gap: 10,
  },
  callTitle: { color: '#FFF', fontSize: 15, fontWeight: '900' },
  purposeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  purposeChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  purposeChipActive: { backgroundColor: '#FFF' },
  purposeText: { fontSize: 11, fontWeight: '800', color: '#EDE9FE' },
  phoneInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFF',
    fontWeight: '700',
    fontSize: 13,
  },
  callBtn: {
    backgroundColor: '#FFF',
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  callBtnText: { color: Colors.primaryDark, fontWeight: '900', fontSize: 13 },
  instantVoiceLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 2 },
  instantVoiceText: { color: '#EDE9FE', fontSize: 11, fontWeight: '800' },
  quickChip: {
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    marginRight: 8,
  },
  quickText: { fontSize: 11, fontWeight: '700', color: Colors.primaryDark },
  chatBox: { gap: 10 },
  bubble: { maxWidth: '88%', borderRadius: 18, padding: 13 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: Colors.primary },
  aiBubble: { alignSelf: 'flex-start', backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  bubbleText: { fontSize: 13, lineHeight: 19, color: Colors.navy, fontWeight: '500' },
  candCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F5F3FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  candName: { fontSize: 13, fontWeight: '900', color: Colors.navy },
  candMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  inviteBtn: { backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  inviteText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  complaintCard: {
    backgroundColor: Colors.dangerBg,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.dangerBorder,
    gap: 4,
  },
  complaintTitle: { fontSize: 13, fontWeight: '900', color: Colors.danger },
  complaintSub: { fontSize: 11, color: '#7F1D1D', fontWeight: '600' },
  complaintBtn: {
    backgroundColor: Colors.danger,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  complaintBtnText: { color: '#FFF', fontSize: 11, fontWeight: '900' },
  histCard: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 6,
  },
  histHead: { fontSize: 12, fontWeight: '900', color: Colors.navy },
  histRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  histSub: { flex: 1, fontSize: 11, color: Colors.textMuted },
  histBadge: { fontSize: 10, fontWeight: '800', color: Colors.primaryDark },
  inputBar: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFF',
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.navy,
  },
  sendBtn: {
    width: 46,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
