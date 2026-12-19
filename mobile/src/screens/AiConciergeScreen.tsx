import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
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
import { api, getApiErrorMessage } from '../services/api';
import { Colors } from '../theme/colors';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const QUICK_PROMPTS = [
  'Find nearby users',
  'Check match status',
  'Talk to support agent',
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
  const [err, setErr] = useState('');

  useEffect(() => {
    if (user?.phone && !phoneInput) setPhoneInput(user.phone);
  }, [user?.phone, phoneInput]);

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
        channel: 'CHAT',
        purpose,
        language,
        message: text,
        history: updated
          .filter((t) => t.id !== 'welcome')
          .slice(-8)
          .map((t) => ({ role: t.role, content: t.content })),
        ...coords,
      });
      const reply = (res.data?.data?.reply as string) || 'Samajh gaya! FlipZo team aapki madad ke liye ready hai.';
      setTurns((prev) => [...prev, { id: `${Date.now()}-a`, role: 'assistant', content: reply }]);
      await Haptics.selectionAsync().catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setSending(false);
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
            <Pressable onPress={requestCallback} disabled={calling} style={styles.voiceHeroBtn}>
              {calling ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <>
                  <Ionicons name="call" size={17} color="#FFF" />
                  <Text style={styles.voiceHeroText}>Start Voice Call</Text>
                </>
              )}
            </Pressable>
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
              <View
                key={t.id}
                style={[styles.bubble, t.role === 'user' ? styles.userBubble : styles.aiBubble]}
              >
                <Text style={[styles.bubbleText, t.role === 'user' && { color: '#FFF' }]}>
                  {t.content}
                </Text>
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
});
