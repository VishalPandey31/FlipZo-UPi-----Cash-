import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bluetooth,
  Bot,
  CheckCircle2,
  Clock,
  Compass,
  FileCheck2,
  Flag,
  KeyRound,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatDirectionShort, formatINR, formatRelativeTime } from '../../lib/format';
import { CandidateMatch, ExchangeDirection } from '../../types';

function stripCountryPrefix(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^\+91/, '')
    .replace(/^91(?=\d{10}$)/, '')
    .replace(/^0(?=\d{10}$)/, '');
}

export type CallPurpose =
  | 'NO_MATCH_FOUND'
  | 'ACTIVE_MATCH_OTP'
  | 'EXCHANGE_DISPUTE'
  | 'VERIFICATION_HELP'
  | 'GENERAL_SUPPORT';

interface PurposeOption {
  id: CallPurpose;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  autoPrompt: string;
}

const HELP_PURPOSES: PurposeOption[] = [
  {
    id: 'NO_MATCH_FOUND',
    title: 'Nearby match nahi mil raha',
    subtitle: 'AI wider area scan karke compatible user dhundega',
    icon: Compass,
    autoPrompt: 'Please check nearby matches for me across a wider radius.',
  },
  {
    id: 'ACTIVE_MATCH_OTP',
    title: 'Active Match / Meetup OTP help',
    subtitle: '4-digit Meetup OTP ya meetup spot coordination help',
    icon: KeyRound,
    autoPrompt: 'I need help with my active match and 4-digit Meetup OTP.',
  },
  {
    id: 'EXCHANGE_DISPUTE',
    title: 'Payment / Exchange dispute',
    subtitle: 'Amount mismatch ya UPI/cash issue report karna hai',
    icon: Flag,
    autoPrompt: 'I have a payment or exchange dispute issue and need help.',
  },
  {
    id: 'VERIFICATION_HELP',
    title: 'Verification & Account help',
    subtitle: 'Mobile, Email ya ID KYC status check karein',
    icon: FileCheck2,
    autoPrompt: 'Please check my verification status and tell me what is pending.',
  },
  {
    id: 'GENERAL_SUPPORT',
    title: 'Other FlipZo question',
    subtitle: 'Safety rules, limits ya general support ke liye baat karein',
    icon: Bot,
    autoPrompt: 'Hello FlipZo AI, I have a general question about using FlipZo.',
  },
];

interface ConciergeComplaintCard {
  id: string;
  complaintCode: string;
  pdfUrl: string;
  cyberPortalUrl: string;
  helpline: string;
  accusedName?: string;
  disputedAmount?: number;
  utrCounterProof?: string;
  resolutionDecision?: string;
  ownerNotifiedEmail: boolean;
  ownerNotifiedPhone: boolean;
  accusedFlaggedForReview: boolean;
}

interface ConciergeMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  candidates?: CandidateMatch[];
  activeRequestId?: string;
  complaint?: ConciergeComplaintCard;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev?: Event & { error?: string }) => void) | null;
  onend: (() => void) | null;
}

export function FlipZoAiConcierge({
  initialMode = 'CALL',
  initialPurpose = 'NO_MATCH_FOUND',
  initialDirection,
  initialAmount,
  latitude,
  longitude,
  activeRequestId,
  onInviteSent,
}: {
  initialMode?: 'CALL' | 'CHAT';
  initialPurpose?: CallPurpose;
  initialDirection?: ExchangeDirection;
  initialAmount?: number;
  latitude?: number;
  longitude?: number;
  activeRequestId?: string;
  onInviteSent?: () => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'CALL' | 'CHAT'>(initialMode);
  const [purpose, setPurpose] = useState<CallPurpose>(initialPurpose);
  const [language, setLanguage] = useState<'HINGLISH' | 'ENGLISH' | 'MARATHI'>('HINGLISH');
  const [phoneInput, setPhoneInput] = useState(() => stripCountryPrefix(user?.phone));
  const [notes, setNotes] = useState('');
  const [callHistory, setCallHistory] = useState<
    Array<{
      _id: string;
      phone: string;
      purpose: string;
      status: string;
      provider: string;
      aiResolutionSummary?: string;
      createdAt: string;
    }>
  >([]);

  // Call Lifecycle: 'SETUP' -> 'RINGING' -> 'CONNECTED' -> 'ENDED'
  const [callStage, setCallStage] = useState<'SETUP' | 'RINGING' | 'CONNECTED' | 'ENDED'>('SETUP');
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [callProvider, setCallProvider] = useState<
    'bolna-pstn' | 'twilio-pstn' | 'vapi-pstn' | 'in-app-ai-call' | null
  >(null);
  const [pstnStatus, setPstnStatus] = useState<
    'QUEUED' | 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'FAILED'
  >('RINGING');
  const [pstnFailureReason, setPstnFailureReason] = useState('');
  const [callProviderNote, setCallProviderNote] = useState('');
  const [callSeconds, setCallSeconds] = useState(0);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [audioRoute, setAudioRoute] = useState<'bluetooth' | 'earpiece' | 'speaker'>('speaker');
  const [autoMic, setAutoMic] = useState(true);
  const [selectedSinkId, setSelectedSinkId] = useState('');
  const [audioRouteNote, setAudioRouteNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState('');
  const [inputText, setInputText] = useState('');
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [inviteStatus, setInviteStatus] = useState('');
  const [pstnConfigured, setPstnConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve(api.get('/ai/capabilities'))
      .then((res) => {
        if (!active || !res?.data?.data?.capabilities?.pstnTelephony) return;
        const p = res.data.data.capabilities.pstnTelephony as {
          configured: boolean;
        };
        setPstnConfigured(p.configured);
      })
      .catch(() => undefined);

    if (isAuthenticated) {
      Promise.resolve(api.get('/ai/call/history'))
        .then((res) => {
          if (!active || !res?.data?.data?.calls) return;
          setCallHistory(res.data.data.calls);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [isAuthenticated, callStage]);

  const [messages, setMessages] = useState<ConciergeMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Namaste! Main FlipZo AI Support Agent hoon. Aap apna topic select karke Call Back request kar sakte hain ya seedhe Chat par pooch sakte hain.',
    },
  ]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobUrlRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const hasPrefilledPhoneRef = useRef(Boolean(user?.phone));
  const autoMicRef = useRef(autoMic);
  const callStageRef = useRef(callStage);
  const selectedSinkIdRef = useRef(selectedSinkId);

  useEffect(() => {
    autoMicRef.current = autoMic;
  }, [autoMic]);

  useEffect(() => {
    callStageRef.current = callStage;
  }, [callStage]);

  useEffect(() => {
    selectedSinkIdRef.current = selectedSinkId;
  }, [selectedSinkId]);

  useEffect(() => {
    if (hasPrefilledPhoneRef.current || !user?.phone) return;
    hasPrefilledPhoneRef.current = true;
    setPhoneInput(stripCountryPrefix(user.phone));
  }, [user?.phone]);

  useEffect(() => {
    if (typeof chatEndRef.current?.scrollIntoView === 'function') {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  useEffect(() => {
    if (
      callStage !== 'CONNECTED' &&
      !(
        callStage === 'RINGING' &&
        (callProvider === 'bolna-pstn' ||
          callProvider === 'twilio-pstn' ||
          callProvider === 'vapi-pstn') &&
        pstnStatus === 'CONNECTED'
      )
    ) {
      return;
    }
    const timer = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [callStage, callProvider, pstnStatus]);

  // Poll real physical phone call status when dialed via Bolna, Twilio, or Vapi
  useEffect(() => {
    if (
      !activeCallId ||
      callStage !== 'RINGING' ||
      (callProvider !== 'bolna-pstn' &&
        callProvider !== 'twilio-pstn' &&
        callProvider !== 'vapi-pstn')
    ) {
      return;
    }

    const poll = setInterval(async () => {
      try {
        const res = await api.get(`/ai/call/${activeCallId}`);
        const cr = res.data.data.callRequest as {
          provider?: 'bolna-pstn' | 'twilio-pstn' | 'vapi-pstn' | 'in-app-ai-call';
          status: 'QUEUED' | 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'FAILED';
          failureReason?: string;
          aiResolutionSummary?: string;
        };
        setPstnStatus(cr.status);
        if (cr.failureReason) setPstnFailureReason(cr.failureReason);
        if (
          cr.provider === 'in-app-ai-call' ||
          (cr.status === 'FAILED' &&
            /verified|trial|unverified|caller\s*id|whitelist/i.test(cr.failureReason || ''))
        ) {
          setCallProvider('in-app-ai-call');
          setCallProviderNote(
            'Unverified number on Bolna — tap Answer Call to speak with FlipZo AI right here!'
          );
          return;
        }
        if (cr.status === 'COMPLETED') {
          if (cr.aiResolutionSummary) {
            setMessages((prev) => [
              ...prev,
              { id: `pstn-${Date.now()}`, role: 'assistant', content: cr.aiResolutionSummary! },
            ]);
          }
          setCallStage('ENDED');
        }
      } catch {
        // Ignore transient poll hiccup
      }
    }, 2500);

    return () => clearInterval(poll);
  }, [activeCallId, callStage, callProvider]);

  const stopAllAudio = () => {
    window.speechSynthesis?.cancel();
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
    }
    if (audioBlobUrlRef.current && typeof URL?.revokeObjectURL === 'function') {
      URL.revokeObjectURL(audioBlobUrlRef.current);
      audioBlobUrlRef.current = null;
    }
    setIsSpeaking(false);
  };

  useEffect(() => {
    return () => {
      stopAllAudio();
      recognitionRef.current?.stop();
    };
  }, []);

  const applySinkIdToAudio = async (sinkId: string) => {
    const el = audioPlayerRef.current as (HTMLAudioElement & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (el && sinkId && typeof el.setSinkId === 'function') {
      try {
        await el.setSinkId(sinkId);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const selectAudioRoute = async (route: 'bluetooth' | 'earpiece' | 'speaker') => {
    setAudioRoute(route);
    setAudioRouteNote('');
    if (audioPlayerRef.current) {
      audioPlayerRef.current.volume = route === 'earpiece' ? 0.72 : 1.0;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setAudioRouteNote('Browser audio selection unavailable; using system default output.');
      return;
    }

    try {
      // Prompt mic access once so browser reveals paired Bluetooth audiooutput & audioinput labels
      if (navigator.mediaDevices.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const btRegex =
        /bluetooth|buds|airpods|earphone|earbuds|headset|headphone|wireless|hands-free|tws|neckband|boat|oneplus|realme|jbl|sony|samsung/i;

      let chosen: MediaDeviceInfo | undefined;
      if (route === 'bluetooth') {
        chosen = outputs.find((d) => btRegex.test(d.label));
        const btMic = inputs.find((d) => btRegex.test(d.label));
        if (btMic && navigator.mediaDevices.getUserMedia) {
          // Briefly engage Bluetooth HFP mic profile so OS locks earbuds for two-way voice
          navigator.mediaDevices
            .getUserMedia({ audio: { deviceId: { exact: btMic.deviceId } } })
            .then((s) => s.getTracks().forEach((t) => t.stop()))
            .catch(() => undefined);
        }
        if (!chosen) {
          const mediaWithSelect = navigator.mediaDevices as MediaDevices & {
            selectAudioOutput?: () => Promise<MediaDeviceInfo>;
          };
          if (typeof mediaWithSelect.selectAudioOutput === 'function') {
            try {
              chosen = await mediaWithSelect.selectAudioOutput();
            } catch {
              // User cancelled picker
            }
          }
        }
        if (!chosen) {
          setAudioRouteNote(
            'No paired Bluetooth earbuds detected by browser. Connect Buds in OS/Phone Bluetooth settings.'
          );
          return;
        }
      } else if (route === 'earpiece') {
        chosen =
          outputs.find((d) => d.deviceId === 'communications') ||
          outputs.find((d) => /earpiece|communications/i.test(d.label)) ||
          outputs.find((d) => d.deviceId === 'default');
      } else {
        chosen =
          outputs.find((d) => !btRegex.test(d.label) && /speaker|realtek|built-in/i.test(d.label)) ||
          outputs.find((d) => d.deviceId === 'default');
      }

      if (chosen?.deviceId) {
        setSelectedSinkId(chosen.deviceId);
        const applied = await applySinkIdToAudio(chosen.deviceId);
        if (applied) {
          setAudioRouteNote(`Routed to: ${chosen.label || route}`);
        } else {
          setAudioRouteNote(
            `Selected ${chosen.label || route} (Browser follows OS Bluetooth output).`
          );
        }
      }
    } catch {
      setAudioRouteNote(
        'Allow Mic permission so browser can detect and switch to your Bluetooth headset.'
      );
    }
  };

  const startBrowserMic = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec || isListening) return false;

    try {
      const rec = new SpeechRec();
      rec.lang = language === 'MARATHI' ? 'mr-IN' : language === 'HINGLISH' ? 'hi-IN' : 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript;
        setIsListening(false);
        if (transcript) {
          void sendTurn(transcript, 'VOICE_CALL');
        }
      };
      rec.onerror = (ev?: Event & { error?: string }) => {
        setIsListening(false);
        if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setInviteStatus(
            'Mic blocked by browser on HTTP LAN — allow Mic (or open on localhost/HTTPS), or type below so AI replies by voice.'
          );
        }
      };
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
      return true;
    } catch {
      setIsListening(false);
      return false;
    }
  };

  const speakWithBrowserFallback = (
    text: string,
    speakLang: 'HINGLISH' | 'ENGLISH' | 'MARATHI'
  ) => {
    if (voiceMuted || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const prefPrefix =
      speakLang === 'MARATHI' ? 'mr' : speakLang === 'HINGLISH' ? 'hi' : 'en-IN';
    utter.lang =
      speakLang === 'MARATHI' ? 'mr-IN' : speakLang === 'HINGLISH' ? 'hi-IN' : 'en-IN';
    const indianVoice =
      voices.find((v) => v.lang.toLowerCase().startsWith(prefPrefix.toLowerCase())) ||
      voices.find((v) => v.lang.includes('en-IN') || v.lang.includes('hi-IN')) ||
      voices[0];
    if (indianVoice) utter.voice = indianVoice;
    utter.rate = 1.0;
    utter.volume = audioRoute === 'earpiece' ? 0.72 : 1.0;
    utter.onstart = () => setIsSpeaking(true);
    utter.onend = () => {
      setIsSpeaking(false);
      if (autoMicRef.current && callStageRef.current === 'CONNECTED') {
        startBrowserMic();
      }
    };
    utter.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  const speakText = async (
    text: string,
    speakLang: 'HINGLISH' | 'ENGLISH' | 'MARATHI' = language
  ) => {
    if (voiceMuted || typeof window === 'undefined') return;
    stopAllAudio();

    try {
      const res = await api.post('/ai/tts', { text }, { responseType: 'blob' });
      const blob = res?.data as Blob | undefined;
      if (blob && blob.size > 100 && audioPlayerRef.current) {
        const url = URL.createObjectURL(blob);
        audioBlobUrlRef.current = url;
        const el = audioPlayerRef.current;
        el.src = url;
        el.volume = audioRoute === 'earpiece' ? 0.72 : 1.0;
        if (selectedSinkIdRef.current) {
          await applySinkIdToAudio(selectedSinkIdRef.current);
        }
        el.onplay = () => setIsSpeaking(true);
        el.onended = () => {
          setIsSpeaking(false);
          if (audioBlobUrlRef.current === url && typeof URL?.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url);
            audioBlobUrlRef.current = null;
          }
          if (autoMicRef.current && callStageRef.current === 'CONNECTED') {
            startBrowserMic();
          }
        };
        el.onerror = () => {
          setIsSpeaking(false);
          speakWithBrowserFallback(text, speakLang);
        };
        setIsSpeaking(true);
        await el.play();
        return;
      }
    } catch {
      // Fall back to Web Speech API cleanly
    }

    speakWithBrowserFallback(text, speakLang);
  };

  const sendTurn = async (
    text: string,
    channel: 'VOICE_CALL' | 'CHAT',
    langOverride?: 'HINGLISH' | 'ENGLISH' | 'MARATHI'
  ) => {
    if (!text.trim() || loading) return;
    const useLang = langOverride || language;
    const userMsg: ConciergeMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text.trim(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    setInviteStatus('');

    try {
      const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
      const res = await api.post('/ai/concierge', {
        channel,
        purpose,
        language: useLang,
        message: text.trim(),
        history,
        latitude,
        longitude,
        direction: initialDirection,
        amount: initialAmount,
      });

      const data = res.data.data as {
        reply: string;
        candidates: CandidateMatch[];
        activeRequestId?: string;
        complaint?: ConciergeComplaintCard;
      };

      const botMsg: ConciergeMsg = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.reply,
        candidates: data.candidates,
        activeRequestId: data.activeRequestId || activeRequestId,
        complaint: data.complaint,
      };
      setMessages((prev) => [...prev, botMsg]);

      if (channel === 'VOICE_CALL') {
        speakText(data.reply, useLang);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: getApiErrorMessage(err, 'Connection hiccup. Please try again.'),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleRequestCallback = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 10) {
      setFormError('Please enter a valid 10-digit mobile number for the AI call back.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/ai/call/request', {
        phone: phoneInput,
        purpose,
        language,
        notes: notes.trim() || undefined,
      });
      const callData = res.data.data.callRequest as {
        id: string;
        phone: string;
        provider: 'bolna-pstn' | 'twilio-pstn' | 'vapi-pstn' | 'in-app-ai-call';
        status?: 'QUEUED' | 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'FAILED';
      };
      setActiveCallId(callData.id);
      setCallProvider(callData.provider);
      setPstnStatus(callData.status || 'RINGING');
      setPstnFailureReason('');
      setCallSeconds(0);
      setCallProviderNote(res.data.data.message);
      setCallStage('RINGING');
    } catch (err) {
      setFormError(getApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const unlockMobileAudio = () => {
    try {
      // Synchronously unlock <audio> element inside user tap so delayed TTS response plays cleanly on mobile
      if (audioPlayerRef.current) {
        const el = audioPlayerRef.current;
        el.src =
          'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        el.muted = true;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            el.pause();
            el.muted = false;
          }).catch(() => {
            el.muted = false;
          });
        } else {
          el.muted = false;
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore audio unlock errors in non-browser tests
    }
  };

  const handleAnswerIncomingCall = async () => {
    unlockMobileAudio();
    setCallStage('CONNECTED');
    setCallSeconds(0);
    if (activeCallId) {
      api.patch(`/ai/call/${activeCallId}`, { status: 'CONNECTED' }).catch(() => undefined);
    }
    const chosen = HELP_PURPOSES.find((p) => p.id === purpose) || HELP_PURPOSES[0];
    const prompt = notes.trim() ? `${chosen.autoPrompt} Details: ${notes.trim()}` : chosen.autoPrompt;
    await sendTurn(prompt, 'VOICE_CALL');
  };

  const handleEndCall = () => {
    if (activeCallId) {
      api
        .patch(`/ai/call/${activeCallId}`, {
          status: 'COMPLETED',
          summary: `Call ended after ${callSeconds}s (${purpose})`,
        })
        .catch(() => undefined);
    }
    setCallStage('ENDED');
    setIsListening(false);
    stopAllAudio();
    recognitionRef.current?.stop();
  };

  const toggleMicListening = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setInviteStatus(
        'Microphone voice input is unavailable in this browser; type your reply below during the call.'
      );
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    startBrowserMic();
  };

  const handleSendForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const txt = inputText;
    setInputText('');
    await sendTurn(txt, mode === 'CALL' ? 'VOICE_CALL' : 'CHAT');
  };

  const handleInviteCandidate = async (cand: CandidateMatch, reqId?: string) => {
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    const useReqId = reqId || activeRequestId;
    if (!useReqId) {
      navigate('/app/create');
      return;
    }
    setInvitingId(cand.requestId);
    try {
      await api.post('/matching/invite', {
        requesterRequestId: useReqId,
        targetRequestId: cand.requestId,
      });
      setInviteStatus(`Match request sent to ${cand.user.name}!`);
      onInviteSent?.();
    } catch (err) {
      setInviteStatus(getApiErrorMessage(err));
    } finally {
      setInvitingId(null);
    }
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="space-y-5">
      {/* Always mounted so Answer Call click can unlock mobile HTMLAudioElement synchronously */}
      <audio ref={audioPlayerRef} playsInline className="hidden" />
      <div className="overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-card">
        {/* Clean Native App Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-electric-100 bg-gradient-to-r from-electric-50/70 via-white to-violet-50/70 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8B5CF6] via-[#6D28D9] to-[#4C1D95] text-white shadow-md shadow-electric-600/25">
              <Bot className="h-6 w-6" />
              <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-fresh-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-navy-900 sm:text-base">
                  FlipZo AI Concierge
                </h2>
                {pstnConfigured !== null && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-electric-700 ring-1 ring-electric-200">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        pstnConfigured ? 'bg-emerald-500' : 'bg-electric-500'
                      }`}
                    />
                    {pstnConfigured ? 'Mobile Callback Ready' : 'In-App Voice Ready'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] font-medium text-slate-600">
                How can I help you? Voice callback &amp; live peer matching support
              </p>
            </div>
          </div>

          <div className="flex rounded-2xl bg-electric-100/70 p-1">
            <button
              type="button"
              onClick={() => setMode('CALL')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                mode === 'CALL'
                  ? 'bg-white text-electric-700 shadow-sm'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              <Phone className="h-3.5 w-3.5" />
              Request AI Call
            </button>
            <button
              type="button"
              onClick={() => {
                if (callStage === 'CONNECTED' || callStage === 'RINGING') handleEndCall();
                setMode('CHAT');
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                mode === 'CHAT'
                  ? 'bg-white text-electric-700 shadow-sm'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              AI Chat
            </button>
          </div>
        </div>

        {/* Linked Account Smart Awareness Banner */}
        {isAuthenticated && user && mode === 'CALL' && callStage === 'SETUP' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5 text-xs sm:px-6">
            <div className="flex items-center gap-2 text-slate-700">
              <Sparkles className="h-3.5 w-3.5 text-electric-600" />
              <span>
                Connected to <strong className="text-navy-900">{user.name}</strong>’s live dashboard
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="rounded-full bg-white px-2.5 py-0.5 text-navy-900 ring-1 ring-slate-200">
                Trust {user.reputation.score.toFixed(1)}★
              </span>
              <span className="rounded-full bg-electric-50 px-2.5 py-0.5 text-electric-700">
                KYC: {user.verificationStatus.level}
              </span>
            </div>
          </div>
        )}

        {/* MODE 1: REQUEST A CALL BACK + Screen 12 Mascot Hero */}
        {mode === 'CALL' && callStage === 'SETUP' && (
          <form onSubmit={handleRequestCallback} noValidate className="space-y-5 p-5 sm:p-6">
            {/* Screen 12 Cute AI Bot Mascot + 3 Quick Actions */}
            <div className="rounded-3xl border border-electric-100 bg-gradient-to-b from-electric-50/70 to-white p-5 text-center">
              <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-white shadow-card ring-4 ring-electric-100">
                <svg viewBox="0 0 96 96" className="h-20 w-20" aria-hidden="true">
                  {/* Headphones */}
                  <path d="M18 50c0-17 13-30 30-30s30 13 30 30" stroke="#6D28D9" strokeWidth="6" fill="none" strokeLinecap="round" />
                  <rect x="10" y="42" width="12" height="22" rx="6" fill="#5B21B6" />
                  <rect x="74" y="42" width="12" height="22" rx="6" fill="#5B21B6" />
                  {/* Head */}
                  <rect x="22" y="28" width="52" height="42" rx="18" fill="#F5F3FF" stroke="#8B5CF6" strokeWidth="2.5" />
                  <rect x="29" y="37" width="38" height="24" rx="11" fill="#1E1B4B" />
                  {/* Glowing Cyan Eyes & Smile */}
                  <circle cx="40" cy="48" r="4" fill="#38BDF8" />
                  <circle cx="56" cy="48" r="4" fill="#38BDF8" />
                  <path d="M43 55c3 2.5 7 2.5 10 0" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
                </svg>
              </div>
              <h3 className="mt-3 text-lg font-extrabold text-navy-900">How can I help you?</h3>

              <div className="mt-4 divide-y divide-electric-100 overflow-hidden rounded-2xl border border-electric-200 bg-white text-left">
                {[
                  { id: 'NO_MATCH_FOUND' as CallPurpose, label: 'Find nearby users', icon: Compass },
                  { id: 'ACTIVE_MATCH_OTP' as CallPurpose, label: 'Check match status', icon: KeyRound },
                  { id: 'VERIFICATION_HELP' as CallPurpose, label: 'Verification & Account help', icon: FileCheck2 },
                  { id: 'EXCHANGE_DISPUTE' as CallPurpose, label: 'Payment / Exchange dispute', icon: Flag },
                  { id: 'GENERAL_SUPPORT' as CallPurpose, label: 'Talk to support agent', icon: Bot },
                ].map((row) => {
                  const active = purpose === row.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setPurpose(row.id)}
                      className={`flex w-full items-center justify-between px-4 py-3 text-xs font-bold transition ${
                        active ? 'bg-electric-50 text-electric-700' : 'text-navy-900 hover:bg-electric-50/40'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <row.icon className="h-4 w-4 text-electric-600" />
                        {row.label}
                      </span>
                      <span className="text-[11px] font-extrabold text-electric-600">
                        {active ? 'Selected ✓' : 'Select'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Mobile Number + Quick Query Context Side-by-Side */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Step 2 · Your Mobile Number
                </label>
                <div className="mt-2 flex items-center overflow-hidden rounded-2xl border border-slate-200 bg-white focus-within:border-electric-600 focus-within:ring-2 focus-within:ring-electric-600/10">
                  <span className="border-r border-slate-200 bg-slate-50 px-3.5 py-3 text-xs font-extrabold text-navy-900">
                    🇮🇳 +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={phoneInput}
                    onChange={(e) => {
                      const cleaned = stripCountryPrefix(e.target.value).replace(/\D/g, '');
                      setPhoneInput(cleaned.slice(0, 10));
                    }}
                    placeholder="10-digit mobile number"
                    aria-label="Mobile number for AI call back"
                    className="w-full px-3 py-3 text-sm font-bold tracking-wide text-navy-900 outline-none"
                  />
                  {phoneInput && (
                    <button
                      type="button"
                      onClick={() => setPhoneInput('')}
                      aria-label="Clear mobile number"
                      className="mr-2 rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Add Query Context (Optional)
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={200}
                  placeholder="e.g. ₹2,000 cash chahiye near Metro..."
                  className="mt-2 w-full rounded-2xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-electric-600 focus:ring-2 focus:ring-electric-600/10"
                />
              </div>
            </div>

            {/* 1-Tap Issue Context Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-400">Quick tags:</span>
              {[
                '₹1,000 Cash chahiye',
                '₹2,000 UPI exchange',
                'Expand radius 10 km',
                'Check my Meetup OTP',
              ].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setNotes(tag)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-electric-300 hover:bg-electric-50 hover:text-electric-700"
                >
                  + {tag}
                </button>
              ))}
            </div>

            {formError && (
              <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
                <p>{formError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setFormError('');
                    setCallProvider('in-app-ai-call');
                    setCallProviderNote(
                      'Instant Free In-App AI Voice Call ready (English 1 · Hindi 2 · Marathi 3).'
                    );
                    setCallStage('RINGING');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Switch to Instant Free In-App Voice Call
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <button
                type="submit"
                disabled={loading}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 transition hover:from-[#5B21B6] hover:to-[#6D28D9] active:scale-[0.99] disabled:opacity-60"
              >
                <PhoneCall className="h-4 w-4" />
                {loading ? 'Connecting AI Support...' : 'Start Voice Call ⚡'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('CHAT');
                  const chosen = HELP_PURPOSES.find((p) => p.id === purpose);
                  if (chosen) sendTurn(chosen.autoPrompt, 'CHAT');
                }}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-sm font-bold text-navy-900 hover:bg-slate-50"
              >
                <MessageSquare className="h-4 w-4 text-electric-600" />
                Chat Instead
              </button>
            </div>

            {/* Trust Assurances */}
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 border-t border-slate-100 pt-3 text-[11px] font-medium text-slate-500">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-fresh-600" />
                Never asks UPI PIN or passwords
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-electric-600" />
                Voice language selection on call (EN / HI / MR)
              </span>
            </div>
          </form>
        )}

      {/* INCOMING / OUTBOUND PSTN RINGING SCREEN */}
      {mode === 'CALL' && callStage === 'RINGING' && (
        <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-8 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600">
            {callProvider === 'bolna-pstn' ||
            callProvider === 'twilio-pstn' ||
            callProvider === 'vapi-pstn' ? (
              <PhoneCall className="h-7 w-7 animate-pulse" />
            ) : (
              <PhoneIncoming className="h-7 w-7 animate-pulse" />
            )}
          </div>

          {callProvider === 'bolna-pstn' ||
          callProvider === 'twilio-pstn' ||
          callProvider === 'vapi-pstn' ? (
            <>
              <p className="mt-4 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {pstnStatus === 'FAILED'
                  ? 'Carrier Call Failed'
                  : pstnStatus === 'CONNECTED'
                    ? `Live on Phone · ${formatTimer(callSeconds)}`
                    : 'Dialing Your Physical Phone'}
              </p>
              <h3 className="mt-1 text-xl font-extrabold text-navy-900">{phoneInput}</h3>
              <p className="mx-auto mt-1.5 max-w-sm text-xs text-slate-600">
                {pstnFailureReason || callProviderNote}
              </p>

              <div className="mx-auto mt-4 flex max-w-xs items-center justify-center gap-2 text-[11px] font-semibold">
                {(['RINGING', 'CONNECTED', 'COMPLETED'] as const).map((step) => (
                  <span
                    key={step}
                    className={`rounded-full px-2.5 py-0.5 ${
                      pstnStatus === step
                        ? 'bg-navy-900 text-white'
                        : 'border border-slate-200 bg-white text-slate-500'
                    }`}
                  >
                    {step}
                  </span>
                ))}
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCallProvider('in-app-ai-call');
                    setCallProviderNote(
                      'In-App AI Voice Call ready — tap Answer Call to talk live with FlipZo AI.'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:from-[#5B21B6] hover:to-[#6D28D9]"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Use In-App Voice Call
                </button>
                <button
                  type="button"
                  onClick={handleEndCall}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <PhoneOff className="h-3.5 w-3.5 text-rose-600" />
                  Close Tracker
                </button>
                <button
                  type="button"
                  onClick={() => setMode('CHAT')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Open AI Chat
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-4 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Incoming Call from FlipZo AI Support
              </p>
              <h3 className="mt-1 text-xl font-extrabold text-navy-900">{phoneInput}</h3>
              <p className="mt-1.5 text-xs text-slate-600">
                Topic: {HELP_PURPOSES.find((p) => p.id === purpose)?.title} · {callProviderNote}
              </p>

              <div className="mt-6 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleEndCall}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-5 py-2.5 text-xs font-extrabold text-rose-700 hover:bg-rose-100"
                >
                  <PhoneOff className="h-4 w-4" />
                  Decline
                </button>
                <button
                  type="button"
                  onClick={handleAnswerIncomingCall}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700"
                >
                  <Phone className="h-4 w-4" />
                  Answer Call
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* NATIVE REAL-APP CONNECTED CALL DOCK */}
      {mode === 'CALL' && callStage === 'CONNECTED' && (
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-navy-900 text-white">
                <Phone className="h-4 w-4" />
                {(isSpeaking || isListening) && (
                  <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 animate-pulse rounded-full border-2 border-white bg-emerald-500" />
                )}
              </div>
              <div>
                <p className="text-xs font-extrabold text-navy-900 sm:text-sm">
                  {isSpeaking
                    ? 'FlipZo AI is speaking...'
                    : isListening
                      ? 'Listening to you...'
                      : loading
                        ? 'Checking FlipZo live...'
                        : 'Connected to FlipZo Support'}
                </p>
                <p className="text-[11px] font-medium text-slate-500">
                  +91 {phoneInput} · {formatTimer(callSeconds)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleMicListening}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                  isListening
                    ? 'border-navy-900 bg-navy-900 text-white'
                    : 'border-slate-200 bg-white text-navy-900 hover:bg-slate-100'
                }`}
              >
                {isListening ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                {isListening ? 'Listening...' : 'Speak (Mic)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !voiceMuted;
                  setVoiceMuted(nextMuted);
                  if (nextMuted) stopAllAudio();
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                  voiceMuted
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-navy-900 hover:bg-slate-100'
                }`}
              >
                {voiceMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                {voiceMuted ? 'Unmute AI' : 'Mute AI'}
              </button>
              <button
                type="button"
                onClick={handleEndCall}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-700"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                End Call
              </button>
            </div>
          </div>

          {/* Clean Compact Controls Strip (Audio Output & Language) */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5">
                <button
                  type="button"
                  onClick={() => void selectAudioRoute('bluetooth')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    audioRoute === 'bluetooth'
                      ? 'bg-white text-navy-900 shadow-sm'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  <Bluetooth className="h-3 w-3" />
                  Bluetooth
                </button>
                <button
                  type="button"
                  onClick={() => void selectAudioRoute('earpiece')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    audioRoute === 'earpiece'
                      ? 'bg-white text-navy-900 shadow-sm'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  <Smartphone className="h-3 w-3" />
                  Earpiece
                </button>
                <button
                  type="button"
                  onClick={() => void selectAudioRoute('speaker')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    audioRoute === 'speaker'
                      ? 'bg-white text-navy-900 shadow-sm'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  <Volume2 className="h-3 w-3" />
                  Speaker
                </button>
              </div>
              <button
                type="button"
                onClick={() => setAutoMic(!autoMic)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  autoMic
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                Auto-Mic: {autoMic ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="inline-flex items-center rounded-xl bg-slate-200/70 p-0.5">
              {(
                [
                  { digit: '1', lang: 'ENGLISH', label: '1 · EN' },
                  { digit: '2', lang: 'HINGLISH', label: '2 · हिन्दी' },
                  { digit: '3', lang: 'MARATHI', label: '3 · मराठी' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.digit}
                  type="button"
                  onClick={() => {
                    setLanguage(opt.lang);
                    sendTurn(opt.digit, 'VOICE_CALL', opt.lang);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    language === opt.lang
                      ? 'bg-white text-navy-900 shadow-sm'
                      : 'text-slate-600 hover:text-navy-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {audioRouteNote && (
            <p className="mt-1.5 text-[11px] font-medium text-slate-600">{audioRouteNote}</p>
          )}
        </div>
      )}

      {/* CALL ENDED SUMMARY */}
      {mode === 'CALL' && callStage === 'ENDED' && (
        <div className="border-b border-slate-100 bg-slate-50 px-5 py-6 text-center">
          <CheckCircle2 className="mx-auto h-9 w-9 text-fresh-600" />
          <h3 className="mt-2 text-base font-extrabold text-navy-900">Call Completed</h3>
          <p className="mt-1 text-xs text-slate-600">
            Thank you for talking with FlipZo AI Support. You can request another call or
            continue in AI Chat anytime.
          </p>
          <button
            type="button"
            onClick={() => setCallStage('SETUP')}
            className="mt-4 rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
          >
            Raise Another Call Request
          </button>
        </div>
      )}

      {/* TRANSCRIPT / CHAT AREA (Shown in CHAT mode or while CONNECTED/ENDED) */}
      {(mode === 'CHAT' || callStage === 'CONNECTED' || callStage === 'ENDED') && (
        <>
          <div className="max-h-80 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed sm:text-sm ${
                    m.role === 'user'
                      ? 'bg-navy-900 text-white'
                      : 'border border-slate-200 bg-white text-navy-900'
                  }`}
                >
                  {m.content}
                </div>

                {m.complaint && (
                  <div className="mt-2 w-full max-w-md rounded-2xl border border-rose-200 bg-rose-50/90 p-3.5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-900">
                        <Flag className="h-3.5 w-3.5 text-rose-600" />
                        Case ID: {m.complaint.complaintCode}
                      </span>
                      <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                        Owner Alerted
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-snug text-rose-900">
                      {m.complaint.utrCounterProof
                        ? `Counterparty UTR "${m.complaint.utrCounterProof}" is on record — Admin is verifying bank proof before account action. `
                        : ''}
                      Download your official Cyber-Cell &amp; Police (BNS Sec 316/318) Evidence PDF for immediate 1930 bank-lien verification.
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const pdfPath = m.complaint!.pdfUrl.replace(/^\/api/, '');
                            const pdfRes = await api.get(pdfPath, { responseType: 'blob' });
                            const blob = new Blob([pdfRes.data], { type: 'application/pdf' });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement('a');
                            link.href = url;
                            link.download = `${m.complaint!.complaintCode}-cybercell-evidence.pdf`;
                            document.body.appendChild(link);
                            link.click();
                            link.remove();
                            URL.revokeObjectURL(url);
                          } catch (err) {
                            setInviteStatus(
                              getApiErrorMessage(err, 'Could not download complaint PDF.')
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-navy-900 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-navy-800"
                      >
                        <FileCheck2 className="h-3.5 w-3.5" />
                        Download Evidence PDF
                      </button>
                      <a
                        href={`tel:${m.complaint.helpline}`}
                        className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-rose-700"
                      >
                        <PhoneCall className="h-3 w-3" />
                        Call {m.complaint.helpline}
                      </a>
                      <a
                        href={m.complaint.cyberPortalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
                      >
                        cybercrime.gov.in
                      </a>
                    </div>
                  </div>
                )}

                {m.candidates && m.candidates.length > 0 && (
                  <div className="mt-2 w-full max-w-md space-y-2">
                    {m.candidates.map((c) => (
                      <div
                        key={c.requestId}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-fresh-400/50 bg-white p-3 shadow-sm"
                      >
                        <div>
                          <p className="text-xs font-extrabold text-navy-900">
                            {c.user.name} · {formatINR(c.agreedAmount)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatDirectionShort(c.direction)} · ~{c.distanceKm} km · {c.areaLabel}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={invitingId === c.requestId}
                          onClick={() => handleInviteCandidate(c, m.activeRequestId)}
                          className="rounded-xl bg-fresh-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-fresh-600"
                        >
                          {isAuthenticated
                            ? invitingId === c.requestId
                              ? 'Sending...'
                              : 'Send Request'
                            : 'Sign in'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-500">
                <Compass className="h-3.5 w-3.5 animate-spin text-electric-600" />
                Checking FlipZo records...
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {inviteStatus && (
            <div className="border-t border-electric-100 bg-electric-50 px-4 py-2 text-xs font-semibold text-electric-700">
              {inviteStatus}
            </div>
          )}

          <div className="border-t border-slate-100 bg-white p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {[
                'Mere aas-paas ₹1000 cash match dhundo',
                'Check my Meetup OTP help',
                'Check my verification status',
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => sendTurn(chip, mode === 'CALL' ? 'VOICE_CALL' : 'CHAT')}
                  className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-electric-50 hover:text-electric-700"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendForm} className="flex gap-2">
              <input
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  mode === 'CALL'
                    ? 'Or type to AI during the call...'
                    : 'Ask FlipZo AI anything or search nearby...'
                }
                className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-electric-600"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || loading}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-electric-600 text-white hover:bg-electric-700 disabled:opacity-50"
                aria-label="Send to FlipZo AI"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </>
      )}
      </div>

      {/* Recent Support Callback Timeline (Real DB Logs) */}
      {isAuthenticated && callHistory.length > 0 && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-navy-900">Recent AI Support Callbacks</h3>
            <span className="text-[11px] font-semibold text-slate-400">Live Call Log</span>
          </div>
          <div className="mt-3 space-y-2">
            {callHistory.slice(0, 4).map((call) => (
              <div
                key={call._id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-bold text-navy-900">
                    {call.purpose.replace(/_/g, ' ')} · {call.phone}
                  </p>
                  {call.aiResolutionSummary && (
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-600">
                      {call.aiResolutionSummary}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      call.status === 'COMPLETED'
                        ? 'bg-fresh-50 text-fresh-700'
                        : call.status === 'FAILED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-electric-50 text-electric-700'
                    }`}
                  >
                    {call.status}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {formatRelativeTime(call.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
