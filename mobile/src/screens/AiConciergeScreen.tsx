import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import React, { useEffect, useState } from 'react';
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
import { useAuth } from '../context/AuthContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR } from '../theme/colors';
import { CandidateMatch } from '../types';

interface ComplaintEscalation {
  id: string;
  complaintCode: string;
  pdfUrl: string;
  cyberPortalUrl: string;
  helpline: string;
  accusedName?: string;
  disputedAmount?: number;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  candidates?: CandidateMatch[];
  activeRequestId?: string;
  complaint?: ComplaintEscalation | null;
}

const QUICK_PROMPTS = [
  'Find nearby users',
  'Check match status',
  'Talk to support agent',
  'Report fraud or scam',
];

export function AiConciergeScreen({
  navigation,
}: {
  navigation: { goBack: () => void; navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { user } = useAuth();
  const [language, setLanguage] = useState<'HINGLISH' | 'ENGLISH' | 'MARATHI'>('HINGLISH');
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Namaste! Main FlipZo AI Support hoon. Aap match dhoondhne, KYC verification ya kisi dispute/fraud help ke liye yahin pooch sakte ho — ya neeche se AI Phone Callback request kar sakte ho.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const [phoneInput, setPhoneInput] = useState(user?.phone || '');
  const [purpose, setPurpose] = useState<
    'GENERAL_SUPPORT' | 'NO_MATCH_FOUND' | 'VERIFICATION_HELP' | 'EXCHANGE_DISPUTE'
  >('GENERAL_SUPPORT');
  const [calling, setCalling] = useState(false);
  const [callNotice, setCallNotice] = useState('');
  const [inAppCallActive, setInAppCallActive] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [invitedIds, setInvitedIds] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState('');

  useEffect(() => {
    if (user?.phone && !phoneInput) setPhoneInput(user.phone);
  }, [user?.phone, phoneInput]);

  useEffect(() => {
    return () => {
      void Speech.stop();
    };
  }, []);

  const speakText = (text: string) => {
    if (voiceMuted) return;
    void Speech.stop();
    setSpeaking(true);
    Speech.speak(text, {
      language: language === 'HINGLISH' ? 'hi-IN' : 'en-IN',
      rate: 0.98,
      onDone: () => setSpeaking(false),
      onStopped: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const toggleInAppVoiceCall = () => {
    if (inAppCallActive) {
      void Speech.stop();
      setInAppCallActive(false);
      setSpeaking(false);
      return;
    }
    setErr('');
    setInAppCallActive(true);
    const greet =
      language === 'HINGLISH'
        ? 'Namaste! FlipZo AI Voice Assistant live hai. Neeche apna sawal type karke bhejein, main turant bolkar jawab dunga.'
        : 'Hello! FlipZo AI Voice Assistant is live. Send your message below and I will respond aloud.';
    setTurns((prev) => [...prev, { id: `${Date.now()}-va`, role: 'assistant', content: greet }]);
    speakText(greet);
  };

  const sendMessage = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || sending) return;
    setErr('');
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
        channel: inAppCallActive ? 'VOICE_CALL' : 'CHAT',
        purpose,
        language,
        message: text,
        history: updated
          .filter((t) => t.id !== 'welcome')
          .slice(-8)
          .map((t) => ({ role: t.role, content: t.content })),
        ...coords,
      });
      const data = res.data?.data || {};
      const reply =
        (data.reply as string) || 'Samajh gaya! FlipZo team aapki madad ke liye ready hai.';
      const candidates = Array.isArray(data.candidates) ? (data.candidates as CandidateMatch[]) : [];
      const activeRequestId = data.activeRequestId as string | undefined;
      const complaint = (data.complaint as ComplaintEscalation | null | undefined) || null;

      setTurns((prev) => [
        ...prev,
        { id: `${Date.now()}-a`, role: 'assistant', content: reply, candidates, activeRequestId, complaint },
      ]);
      if (inAppCallActive && !voiceMuted) {
        speakText(reply);
      }
      await Haptics.selectionAsync().catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const sendMatchInvite = async (requesterRequestId: string | undefined, cand: CandidateMatch) => {
    if (!requesterRequestId) {
      navigation.navigate('CreateRequest', {
        amount: cand.agreedAmount || 1000,
      });
      return;
    }
    setErr('');
    setInvitingId(cand.requestId);
    try {
      await api.post('/matching/invite', {
        requesterRequestId,
        targetRequestId: cand.requestId,
      });
      setInvitedIds((prev) => ({ ...prev, [cand.requestId]: true }));
      setCallNotice(`Match invite sent to ${cand.user.verifiedLegalName || cand.user.name}!`);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setInvitingId(null);
    }
  };

  const requestCallback = async () => {
    if (!phoneInput.trim() || calling) return;
    setErr('');
    setCallNotice('');
    setCalling(true);
    try {
      const res = await api.post('/ai/call/request', {
        phone: phoneInput.trim(),
        purpose,
        language,
        notes: 'Requested from FlipZo native Android/iOS app',
      });
      setCallNotice(res.data?.data?.message || 'AI callback scheduled!');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setCalling(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>FlipZo AI Call &amp; Chat</Text>
          <Text style={styles.topSub}>24×7 Instant Assistant &amp; Fraud Help</Text>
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

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {err ? <Text style={styles.errText}>{err}</Text> : null}
          {callNotice ? <Text style={styles.okText}>{callNotice}</Text> : null}

          {/* Image 10 Hero Bot + Action List + Start Voice Call CTA */}
          <View style={styles.botHeroCard}>
            <View style={styles.botHeadCircle}>
              <Ionicons name="hardware-chip" size={34} color="#FFF" />
            </View>
            <Text style={styles.botHeroTitle}>How can I help you?</Text>
            <View style={styles.promptListBox}>
              {QUICK_PROMPTS.map((q, idx) => (
                <Pressable
                  key={q}
                  onPress={() => void sendMessage(q)}
                  style={[styles.promptRowItem, idx > 0 && styles.promptRowBorder]}
                >
                  <Ionicons name="sparkles-outline" size={16} color={Colors.primary} />
                  <Text style={styles.promptRowText}>{q}</Text>
                  <Ionicons name="chevron-forward" size={15} color="#94A3B8" />
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={toggleInAppVoiceCall}
              style={[styles.voiceHeroBtn, inAppCallActive && { backgroundColor: '#DC2626' }]}
            >
              <Ionicons name={inAppCallActive ? 'call-outline' : 'call'} size={17} color="#FFF" />
              <Text style={styles.voiceHeroText}>
                {inAppCallActive
                  ? speaking
                    ? 'AI Speaking... (Tap to End Voice)'
                    : 'In-App Voice Live · Tap to End'
                  : 'Start In-App AI Voice Call'}
              </Text>
            </Pressable>
            {inAppCallActive ? (
              <Pressable
                onPress={() => {
                  if (!voiceMuted) void Speech.stop();
                  setVoiceMuted((v) => !v);
                }}
                style={styles.muteRowBtn}
              >
                <Ionicons name={voiceMuted ? 'volume-mute' : 'volume-high'} size={15} color={Colors.primaryDark} />
                <Text style={styles.muteRowText}>{voiceMuted ? 'Voice Muted (Tap to Unmute)' : 'Voice Audio On (Tap to Mute)'}</Text>
              </Pressable>
            ) : null}
          </View>

          {/* Request Outbound Phone AI Call Card */}
          <View style={styles.callCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="call" size={18} color="#FFF" />
              <Text style={styles.callTitle}>Get Live AI Support Call</Text>
            </View>
            <View style={styles.purposeRow}>
              {[
                { id: 'GENERAL_SUPPORT' as const, label: 'General' },
                { id: 'NO_MATCH_FOUND' as const, label: 'Find Peer' },
                { id: 'VERIFICATION_HELP' as const, label: 'KYC Help' },
                { id: 'EXCHANGE_DISPUTE' as const, label: 'Dispute' },
              ].map((p) => (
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
                  <Text style={styles.callBtnText}>Call Me</Text>
                )}
              </Pressable>
            </View>
          </View>

          {/* Quick Chips */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 2 }}>
            {QUICK_PROMPTS.map((q) => (
              <Pressable key={q} onPress={() => void sendMessage(q)} style={styles.quickChip}>
                <Text style={styles.quickText}>{q}</Text>
              </Pressable>
            ))}
          </ScrollView>

          {/* Chat Thread */}
          <View style={styles.chatBox}>
            {turns.map((t) => (
              <View key={t.id} style={{ gap: 6 }}>
                <View
                  style={[styles.bubble, t.role === 'user' ? styles.userBubble : styles.aiBubble]}
                >
                  <Text style={[styles.bubbleText, t.role === 'user' && { color: '#FFF' }]}>
                    {t.content}
                  </Text>
                  {t.role === 'assistant' ? (
                    <Pressable
                      onPress={() => speakText(t.content)}
                      style={styles.speakChip}
                    >
                      <Ionicons name="volume-high-outline" size={12} color={Colors.primaryDark} />
                      <Text style={styles.speakChipText}>Listen</Text>
                    </Pressable>
                  ) : null}
                </View>

                {t.candidates && t.candidates.length > 0 ? (
                  <View style={styles.candWrap}>
                    {t.candidates.map((cand) => {
                      const alreadyInvited = Boolean(invitedIds[cand.requestId]);
                      return (
                        <View key={cand.requestId} style={styles.candCard}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.candName}>
                              {cand.user.verifiedLegalName || cand.user.name} · {formatINR(cand.agreedAmount)}
                            </Text>
                            <Text style={styles.candMeta}>
                              {formatDistanceCompact(cand.distanceKm)} · {cand.areaLabel} · ★{' '}
                              {cand.user.reputation?.score?.toFixed(1) || '5.0'}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => void sendMatchInvite(t.activeRequestId, cand)}
                            disabled={alreadyInvited || invitingId === cand.requestId}
                            style={[styles.inviteBtn, alreadyInvited && { backgroundColor: '#10B981' }]}
                          >
                            {invitingId === cand.requestId ? (
                              <ActivityIndicator size="small" color="#FFF" />
                            ) : (
                              <Text style={styles.inviteBtnText}>
                                {alreadyInvited ? 'Invited ✓' : 'Send Invite'}
                              </Text>
                            )}
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {t.complaint ? (
                  <View style={styles.complaintCard}>
                    <Text style={styles.complaintTitle}>
                      Escalation Logged: {t.complaint.complaintCode}
                    </Text>
                    <Text style={styles.complaintSub}>
                      National Cyber Crime Helpline: {t.complaint.helpline}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                      <Pressable
                        onPress={() => void Linking.openURL(`tel:${t.complaint?.helpline || '1930'}`)}
                        style={styles.complaintBtn}
                      >
                        <Text style={styles.complaintBtnText}>Call 1930</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          void Linking.openURL(t.complaint?.cyberPortalUrl || 'https://cybercrime.gov.in')
                        }
                        style={styles.complaintBtn}
                      >
                        <Text style={styles.complaintBtnText}>cybercrime.gov.in</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
            {sending && (
              <View style={[styles.bubble, styles.aiBubble]}>
                <ActivityIndicator size="small" color={Colors.primary} />
              </View>
            )}
          </View>
        </ScrollView>

        <View style={styles.inputBar}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask FlipZo AI anything..."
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
  scroll: { padding: 14, gap: 12, paddingBottom: 20 },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  okText: { backgroundColor: Colors.successBg, color: Colors.success, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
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
  bubble: { maxWidth: '86%', borderRadius: 18, padding: 13 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: Colors.primary },
  aiBubble: { alignSelf: 'flex-start', backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  bubbleText: { fontSize: 13, lineHeight: 19, color: Colors.navy, fontWeight: '500' },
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
  botHeroCard: {
    backgroundColor: '#FFF',
    borderRadius: 22,
    padding: 16,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  botHeadCircle: {
    width: 64,
    height: 64,
    borderRadius: 22,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botHeroTitle: { fontSize: 18, fontWeight: '900', color: Colors.navy },
  promptListBox: {
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    backgroundColor: '#FAFAFF',
    overflow: 'hidden',
  },
  promptRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  promptRowBorder: { borderTopWidth: 1, borderTopColor: '#EDE9FE' },
  promptRowText: { flex: 1, fontSize: 13, fontWeight: '700', color: Colors.navy },
  voiceHeroBtn: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: Colors.primary,
    borderRadius: 99,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceHeroText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  muteRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  muteRowText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  speakChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
  },
  speakChipText: { fontSize: 10, fontWeight: '800', color: Colors.primaryDark },
  candWrap: { gap: 6 },
  candCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFF',
    borderRadius: 14,
    padding: 11,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  candName: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  candMeta: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  inviteBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  inviteBtnText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  complaintCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  complaintTitle: { fontSize: 12, fontWeight: '900', color: '#991B1B' },
  complaintSub: { fontSize: 11, color: '#7F1D1D' },
  complaintBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  complaintBtnText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
});
