import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  EmergencySafetyStrip,
  PreHandoverSafetyChecklist,
} from '../../components/SafetyShieldChecklist';
import { MutualFaceVerificationCard } from '../../components/MutualFaceVerificationCard';
import { ExchangeProofGuardianCard } from '../../components/ExchangeProofGuardianCard';
import { FraudFreezeModalCard } from '../../components/FraudFreezeModalCard';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Compass,
  Fingerprint,
  Flag,
  Lock,
  MapPin,
  MessageSquare,
  Send,
  ShieldAlert,
  Star,
  Sun,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  DirectionBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  VerificationBadge,
} from '../../components/ui/StateViews';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatRelativeTime } from '../../lib/format';
import {
  estimateWalkingMinutes,
  formatDistanceCompact,
  getInitialCenterForUser,
  haversineDistanceKmClient,
} from '../../lib/location';
import { ActiveMatchDetail, ChatMessage } from '../../types';

const SAFE_MEETUP_SUGGESTIONS = [
  'Main Metro Station Entrance (Daylight)',
  'Busy Commercial Bank Branch Lobby',
  'Shopping Mall Food Court / Main Atrium',
];

export function ActiveMatchesListPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['active-matches'],
    queryFn: async () => {
      const res = await api.get('/matches/active');
      return res.data.data.matches as ActiveMatchDetail[];
    },
  });

  if (isLoading) return <LoadingSkeleton rows={3} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const matches = data || [];

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold text-navy-900">Active Matches</h1>
      {matches.length === 0 ? (
        <EmptyState
          icon={Zap}
          title="No active match rooms"
          description="Once both you and a nearby peer agree on a match, your coordination room and chat appear here."
          action={
            <Link
              to="/app/create"
              className="inline-flex items-center gap-2 rounded-xl bg-electric-600 px-5 py-2.5 text-sm font-bold text-white"
            >
              <Compass className="h-4 w-4" />
              Find Nearby Match
            </Link>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((m) => (
            <Link
              key={m.id}
              to={`/app/match/${m.id}`}
              className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft transition hover:border-electric-400"
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-extrabold text-navy-900">
                      {m.counterparty.name}
                    </h2>
                    <VerificationBadge status={m.counterparty.verificationStatus} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {m.exchangeRecord?.exchangeCode} · ~{m.distanceKm} km away
                  </p>
                </div>
                <span className="rounded-full bg-fresh-50 px-2.5 py-1 text-xs font-bold text-fresh-600">
                  {m.exchangeRecord?.completionStatus || m.status}
                </span>
              </div>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 p-3">
                <span className="text-lg font-extrabold text-navy-900">
                  {formatINR(m.agreedAmount)}
                </span>
                <DirectionBadge direction={m.direction} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function MatchRoomPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const { user } = useAuth();
  const { socket } = useSocket();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [chatText, setChatText] = useState('');
  const [chatWarning, setChatWarning] = useState('');
  const [meetupInput, setMeetupInput] = useState('');
  const [confirmRating, setConfirmRating] = useState(5);
  const [upiReference, setUpiReference] = useState('');
  const [meetupOtpInput, setMeetupOtpInput] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('PAYMENT_DISPUTE');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [peerTyping, setPeerTyping] = useState(false);
  const [mobileTab, setMobileTab] = useState<'details' | 'chat'>('details');
  const [showSpotMap, setShowSpotMap] = useState(true);
  const [showReceipt, setShowReceipt] = useState(false);
  const [savingUtr, setSavingUtr] = useState(false);
  const [utrSavedMsg, setUtrSavedMsg] = useState('');
  const [safetyChecklistReady, setSafetyChecklistReady] = useState(false);
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [isBlockedBanner, setIsBlockedBanner] = useState(false);
  const [confirmingBiometric, setConfirmingBiometric] = useState(false);
  const [fraudFreezeOpen, setFraudFreezeOpen] = useState(false);
  const [peerLiveLoc, setPeerLiveLoc] = useState<{
    lat: number;
    lng: number;
    areaLabel?: string;
  } | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const {
    data: matchData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['match-detail', matchId],
    queryFn: async () => {
      const res = await api.get(`/matches/${matchId}`);
      return res.data.data as {
        match: ActiveMatchDetail;
        exchangeRecord: ActiveMatchDetail['exchangeRecord'];
      };
    },
    enabled: Boolean(matchId),
  });

  const { data: safeSpotsData } = useQuery({
    queryKey: ['safe-spots', matchId],
    queryFn: async () => {
      const res = await api.get(`/matches/${matchId}/safe-spots`);
      return res.data.data as {
        midpoint: { latitude: number; longitude: number };
        spots: Array<{
          label: string;
          category: string;
          latitude: number;
          longitude: number;
          mapsUrl: string;
        }>;
      };
    },
    enabled: Boolean(matchId),
    staleTime: 60000,
  });

  const { data: messagesData, refetch: refetchMessages } = useQuery({
    queryKey: ['match-messages', matchId],
    queryFn: async () => {
      const res = await api.get(`/chat/${matchId}/messages`);
      return res.data.data.messages as ChatMessage[];
    },
    enabled: Boolean(matchId),
  });

  useEffect(() => {
    if (!socket || !matchId) return;

    socket.emit('match:join', matchId);

    const onMessage = () => {
      refetchMessages();
    };
    const onTyping = (payload: { matchId: string; userId: string; isTyping: boolean }) => {
      if (payload.matchId === matchId && payload.userId !== user?.id) {
        setPeerTyping(payload.isTyping);
      }
    };
    const onStateChange = () => {
      queryClient.invalidateQueries({ queryKey: ['match-detail', matchId] });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      refetchMessages();
    };

    const onPeerLiveLocation = (payload: {
      matchId: string;
      userId: string;
      latitude: number;
      longitude: number;
      areaLabel?: string;
    }) => {
      if (
        payload.matchId === matchId &&
        payload.userId !== user?.id &&
        Number.isFinite(payload.latitude) &&
        Number.isFinite(payload.longitude)
      ) {
        setPeerLiveLoc({
          lat: payload.latitude,
          lng: payload.longitude,
          areaLabel: payload.areaLabel,
        });
      }
    };

    socket.on('chat:message', onMessage);
    socket.on('chat:typing', onTyping);
    socket.on('match:peer_location', onPeerLiveLocation);
    socket.on('match:meetup_updated', onStateChange);
    socket.on('match:otp_verified', onStateChange);
    socket.on('exchange:completion_updated', onStateChange);
    socket.on('exchange:stage_updated', onStateChange);
    socket.on('exchange:completed', onStateChange);
    socket.on('exchange:disputed', onStateChange);
    socket.on('match:cancelled', onStateChange);

    return () => {
      socket.emit('match:leave', matchId);
      socket.off('chat:message', onMessage);
      socket.off('chat:typing', onTyping);
      socket.off('match:peer_location', onPeerLiveLocation);
      socket.off('match:meetup_updated', onStateChange);
      socket.off('match:otp_verified', onStateChange);
      socket.off('exchange:completion_updated', onStateChange);
      socket.off('exchange:stage_updated', onStateChange);
      socket.off('exchange:completed', onStateChange);
      socket.off('exchange:disputed', onStateChange);
      socket.off('match:cancelled', onStateChange);
    };
  }, [socket, matchId, user?.id, queryClient, refetchMessages]);

  useEffect(() => {
    if (typeof chatBottomRef.current?.scrollIntoView === 'function') {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messagesData?.length]);

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const match = matchData!.match;
  const record = matchData!.exchangeRecord;
  const messages = messagesData || [];

  const myConfirmation = record?.participantConfirmations?.find(
    (c) => c.userId === user?.id
  );
  const peerConfirmation = record?.participantConfirmations?.find(
    (c) => c.userId !== user?.id
  );

  // Determine exact contextual confirmation statement
  const isCashProvider =
    (match.myRole === 'REQUESTER' && match.direction === 'CASH_TO_UPI') ||
    (match.myRole === 'RECEIVER' && match.direction === 'UPI_TO_CASH');

  const resolvedExchangeRole =
    match.myExchangeRole || (isCashProvider ? 'CASH_GIVER_UPI_RECEIVER' : 'UPI_SENDER_CASH_RECEIVER');

  const confirmationStatement = isCashProvider
    ? `I have handed over ${formatINR(match.agreedAmount)} cash and verified receiving ${formatINR(match.agreedAmount)} via UPI.`
    : `I have received ${formatINR(match.agreedAmount)} cash and completed the ${formatINR(match.agreedAmount)} UPI transfer.`;

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    setChatWarning('');
    try {
      const res = await api.post(`/chat/${matchId}/messages`, { message: chatText });
      if (res.data.data.moderationWarnings?.length) {
        setChatWarning(res.data.data.moderationWarnings.join(' '));
      }
      setChatText('');
      socket?.emit('chat:typing', { matchId, isTyping: false });
      refetchMessages();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const handleSetMeetup = async (label: string, lat?: number, lng?: number) => {
    if (!label.trim()) return;
    setActionError('');
    try {
      await api.patch(`/matches/${matchId}/meetup`, {
        label,
        ...(lat !== undefined && lng !== undefined ? { latitude: lat, longitude: lng } : {}),
      });
      setMeetupInput('');
      setActionNotice('Public meetup spot updated.');
      refetch();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const handleMarkArrived = async () => {
    setActionError('');
    try {
      await api.post(`/exchanges/${matchId}/stage`, { stage: 'EXCHANGE_IN_PROGRESS' });
      await api.post(`/chat/${matchId}/messages`, {
        message: 'I have arrived near our agreed public meetup spot!',
      });
      setActionNotice('Notified your peer that you arrived at the meetup spot.');
      refetch();
      refetchMessages();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const handleVerifyMeetupOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionNotice('');
    setVerifyingOtp(true);
    try {
      const gpsCoords = await new Promise<{ latitude?: number; longitude?: number }>((resolve) => {
        if (!navigator.geolocation) {
          resolve({});
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
          () => resolve({}),
          { enableHighAccuracy: true, timeout: 3500 }
        );
      });
      const res = await api.post(`/matches/${matchId}/verify-meetup-otp`, {
        otp: meetupOtpInput.trim(),
        ...gpsCoords,
      });
      setActionNotice(res.data.data.message);
      setMeetupOtpInput('');
      refetch();
      refetchMessages();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleConfirmCompletion = async () => {
    setActionError('');
    setConfirmingBiometric(true);
    try {
      // 1. Fetch single-use server biometric challenge
      const challengeRes = await api.post(`/exchanges/${matchId}/biometric-challenge`);
      const { challenge } = challengeRes.data.data as { challenge: string; expiresAt: string };

      let biometricMethod: 'WEBAUTHN_PLATFORM' | 'LAN_HOLD_ATTESTATION' = 'LAN_HOLD_ATTESTATION';
      let biometricAttestationToken = '';

      if (window.PublicKeyCredential && window.isSecureContext) {
        try {
          const enc = new TextEncoder();
          const avail = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
          if (avail) {
            const cred = (await navigator.credentials.create({
              publicKey: {
                challenge: enc.encode(challenge),
                rp: { name: 'FlipZo P2P Settlement' },
                user: {
                  id: enc.encode(user?.id || 'flipzo-user'),
                  name: user?.phone || user?.name || 'flipzo-user',
                  displayName: user?.verifiedLegalName || user?.name || 'FlipZo User',
                },
                pubKeyCredParams: [
                  { type: 'public-key', alg: -7 },
                  { type: 'public-key', alg: -257 },
                ],
                authenticatorSelection: {
                  authenticatorAttachment: 'platform',
                  userVerification: 'required',
                },
                timeout: 45000,
              },
            })) as PublicKeyCredential | null;
            if (!cred || !cred.id) {
              throw new Error('Biometric verification cancelled.');
            }
            biometricMethod = 'WEBAUTHN_PLATFORM';
            biometricAttestationToken = cred.id;
          }
        } catch (bioErr) {
          if (bioErr instanceof DOMException && bioErr.name === 'NotAllowedError') {
            throw new Error('Biometric thumb/FaceID cancelled. Exchange confirmation aborted.');
          }
          // Fall back cleanly if platform passkey isn't configured on this desktop browser
          biometricMethod = 'LAN_HOLD_ATTESTATION';
        }
      }

      await api.post(`/exchanges/${matchId}/confirm`, {
        statement: confirmationStatement,
        rating: confirmRating,
        riskDisclaimerAccepted: riskAccepted,
        biometricChallenge: challenge,
        biometricMethod,
        ...(biometricAttestationToken ? { biometricAttestationToken } : {}),
        ...(upiReference.trim() ? { upiReference: upiReference.trim() } : {}),
      });
      setActionNotice(
        `Biometric ${biometricMethod === 'WEBAUTHN_PLATFORM' ? 'Fingerprint/Passkey' : 'Security Seal'} confirmation recorded!`
      );
      refetch();
      refetchMessages();
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setActionError(err instanceof Error && !(err as { response?: unknown }).response ? err.message : getApiErrorMessage(err));
    } finally {
      setConfirmingBiometric(false);
    }
  };

  const handleSavePostUtr = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setUtrSavedMsg('');
    if (!upiReference.trim()) {
      setShowReceipt(true);
      return;
    }
    setSavingUtr(true);
    try {
      const res = await api.patch(`/exchanges/${matchId}/utr`, {
        upiReference: upiReference.trim(),
      });
      setUtrSavedMsg(res.data.data.message || 'UTR saved to receipt.');
      refetch();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    } finally {
      setSavingUtr(false);
    }
  };

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    try {
      await api.post(`/exchanges/${matchId}/dispute`, {
        reason: disputeReason,
        description: disputeDesc,
      });
      setDisputeOpen(false);
      setActionNotice('Dispute opened and preserved for support review.');
      refetch();
      refetchMessages();
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const handleCancelMatch = async (customReason?: string) => {
    setActionError('');
    try {
      await api.post(`/matches/${matchId}/cancel`, {
        reason: customReason || 'Cancelled before completion',
      });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      navigate('/app/history');
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const handleBlockCounterparty = async () => {
    setActionError('');
    try {
      await api.post(`/users/${match.counterparty.id}/block`);
      setIsBlockedBanner(true);
      setActionNotice(
        `${match.counterparty.name} has been blocked and this active exchange was cancelled. Do NOT transfer any cash or UPI.`
      );
      await refetch();
      await refetchMessages();
      queryClient.invalidateQueries({ queryKey: ['active-request'] });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setActionError(getApiErrorMessage(err));
    }
  };

  const isCounterpartyBlocked =
    isBlockedBanner ||
    Boolean(user?.blockedUsers?.includes(match.counterparty.id)) ||
    record?.completionStatus === 'CANCELLED' ||
    match.status === 'CANCELLED';

  const isTerminal =
    isBlockedBanner ||
    ['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(
      record?.completionStatus || match.status
    );
  const meetupCoords =
    match.meetupPoint?.coordinates && match.meetupPoint.coordinates.length === 2
      ? match.meetupPoint.coordinates
      : null;

  const sendQuickChat = async (text: string) => {
    setChatWarning('');
    try {
      await api.post(`/chat/${matchId}/messages`, { message: text });
      refetchMessages();
    } catch (err) {
      setChatWarning(getApiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      {/* Mobile-only Clean Underline Tabs (Screen 8: Details | Chat) */}
      <div className="sticky top-14 z-20 grid grid-cols-2 border-b border-electric-100 bg-white/95 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('details')}
          className={`border-b-2 py-3 text-xs font-extrabold transition ${
            mobileTab === 'details'
              ? 'border-electric-600 text-navy-900'
              : 'border-transparent text-slate-400 hover:text-navy-900'
          }`}
        >
          Details
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('chat')}
          className={`border-b-2 py-3 text-xs font-extrabold transition ${
            mobileTab === 'chat'
              ? 'border-electric-600 text-navy-900'
              : 'border-transparent text-slate-400 hover:text-navy-900'
          }`}
        >
          Chat ({messages.length})
        </button>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* Left Column: Compact Match Summary, Meetup Spot, OTP & Completion */}
        <div
          className={`space-y-4 lg:col-span-6 ${
            mobileTab === 'details' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft sm:p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {record?.exchangeCode || 'ACTIVE MATCH'}
                </span>
                <div className="mt-0.5 flex flex-wrap items-center gap-2">
                  <h1 className="text-lg font-extrabold text-navy-900">
                    {match.counterparty.name}
                  </h1>
                  <VerificationBadge status={match.counterparty.verificationStatus} />
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  <Star className="inline h-3.5 w-3.5 text-amber-500" />{' '}
                  {match.counterparty.reputation.score.toFixed(1)} ·{' '}
                  {match.counterparty.reputation.completedExchanges} completed ·{' '}
                  {(() => {
                    const myLoc = getInitialCenterForUser(user);
                    const liveKm = peerLiveLoc
                      ? haversineDistanceKmClient(
                          myLoc.lat,
                          myLoc.lng,
                          peerLiveLoc.lat,
                          peerLiveLoc.lng
                        )
                      : match.distanceKm;
                    return (
                      <span className="font-bold text-electric-700">
                        {formatDistanceCompact(liveKm)} (~{estimateWalkingMinutes(liveKm)} min walk)
                        {peerLiveLoc ? ' • Live' : ''}
                      </span>
                    );
                  })()}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                  record?.completionStatus === 'COMPLETED'
                    ? 'bg-fresh-50 text-fresh-600'
                    : record?.completionStatus === 'DISPUTED'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-electric-50 text-electric-700'
                }`}
              >
                {record?.completionStatus || match.status}
              </span>
            </div>

            {/* Side-by-Side Comparison Card matching Screen 9 */}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-3xl border border-fresh-100 bg-fresh-50/75 p-3.5 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-fresh-500 text-white">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <p className="mt-1.5 text-[11px] font-bold text-fresh-600">You have</p>
                <p className="text-lg font-extrabold text-fresh-600">
                  {formatINR(match.agreedAmount)}
                </p>
                <p className="text-[11px] font-semibold text-navy-900">
                  ({isCashProvider ? 'Cash' : 'UPI'})
                </p>
              </div>
              <div className="rounded-3xl border border-electric-200 bg-electric-50/85 p-3.5 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-xl bg-electric-600 text-[10px] font-black italic text-white">
                  {isCashProvider ? 'UPI' : '₹'}
                </div>
                <p className="mt-1.5 text-[11px] font-bold text-electric-700">They have</p>
                <p className="text-lg font-extrabold text-electric-700">
                  {isCashProvider ? 'UPI' : 'Cash'}
                </p>
                <p className="text-[11px] font-semibold text-navy-900">
                  ({isCashProvider ? 'Need Cash' : 'Need UPI'})
                </p>
              </div>
            </div>

            {/* Verified Counterparty Legal Name & Zero-Wallet Banking Name Rule */}
            <div className="mt-3 rounded-2xl border border-electric-200 bg-[#F7F3FF] px-3.5 py-3 text-xs text-navy-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-extrabold text-electric-900">
                  KYC-Verified Legal Name:{' '}
                  <span className="text-electric-700">
                    {match.counterparty.verifiedLegalName || match.counterparty.name}
                  </span>
                  {match.counterparty.boundUpiId ? ` · UPI: ${match.counterparty.boundUpiId}` : ''}
                </p>
                {!isTerminal && (
                  <button
                    type="button"
                    onClick={() =>
                      handleCancelMatch('UPI/Bank holder name did not match KYC verified legal name')
                    }
                    className="rounded-xl border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                  >
                    Name Mismatch? Cancel Exchange
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-700">
                Payment sirf <strong>{match.counterparty.verifiedLegalName || match.counterparty.name}</strong> ke hi UPI/Bank account se lein ya bhejein — kisi 3rd person/dost ke QR par bilkul nahi. GPay/PhonePe/Paytm par banking name match na ho toh turant cancel karein.
              </p>
            </div>

            {/* Live 4-Step Exchange Progress Stepper (Screen 8 Circles) */}
            <div className="mt-3.5 grid grid-cols-4 gap-1.5 text-center text-[10px] font-bold">
              {[
                { num: 1, label: 'Matched', done: true },
                {
                  num: 2,
                  label: 'Spot',
                  done:
                    Boolean(match.meetupPoint?.label) ||
                    record?.completionStatus === 'EXCHANGE_IN_PROGRESS' ||
                    Boolean(match.meetupOtpVerified),
                },
                { num: 3, label: 'PIN', done: Boolean(match.meetupOtpVerified) },
                { num: 4, label: 'Settled', done: record?.completionStatus === 'COMPLETED' },
              ].map((st) => (
                <div
                  key={st.label}
                  className={`flex flex-col items-center gap-1 rounded-2xl px-1.5 py-2 ${
                    st.done
                      ? 'bg-electric-50 text-electric-700 ring-1 ring-electric-200'
                      : 'bg-slate-50 text-slate-500'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold ${
                      st.done ? 'bg-electric-600 text-white' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {st.done ? '✓' : st.num}
                  </span>
                  <span>{st.label}</span>
                </div>
              ))}
            </div>

            {/* Concise Meetup Spot Planner */}
            <div className="mt-3 rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-900">
                  <MapPin className="h-3.5 w-3.5 text-electric-600" />
                  Public Meetup Spot
                </span>
                <div className="flex items-center gap-2">
                  {meetupCoords && (
                    <button
                      type="button"
                      onClick={() => setShowSpotMap(!showSpotMap)}
                      className="text-[11px] font-bold text-electric-600 hover:underline"
                    >
                      {showSpotMap ? 'Hide Map' : 'Show Map'}
                    </button>
                  )}
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                    <Sun className="h-3 w-3" /> Daylight
                  </span>
                </div>
              </div>
              <p className="mt-1 text-xs font-semibold text-slate-700">
                {match.meetupPoint?.label || 'Pick a safe midpoint spot below (or chat to decide)'}
              </p>
              {meetupCoords && (
                <div className="mt-2 space-y-2">
                  {showSpotMap && (
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                      <iframe
                        title="Meetup Spot Google Maps"
                        src={`https://maps.google.com/maps?q=${meetupCoords[1]},${meetupCoords[0]}&z=16&output=embed`}
                        className="h-36 w-full border-0"
                        loading="lazy"
                        referrerPolicy="no-referrer-when-downgrade"
                        allowFullScreen
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${meetupCoords[1]},${meetupCoords[0]}&travelmode=walking`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-electric-50 px-3 py-1.5 text-[11px] font-bold text-electric-700 hover:bg-electric-100"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      Navigate in Google Maps →
                    </a>
                    {!isTerminal && record?.completionStatus !== 'EXCHANGE_IN_PROGRESS' && (
                      <button
                        type="button"
                        onClick={handleMarkArrived}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-fresh-50 px-3 py-1.5 text-[11px] font-bold text-fresh-700 hover:bg-fresh-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        I&apos;ve Reached Spot
                      </button>
                    )}
                  </div>
                </div>
              )}
              {!isTerminal && (
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(safeSpotsData?.spots?.length
                      ? safeSpotsData.spots
                      : SAFE_MEETUP_SUGGESTIONS.map((s) => ({
                          label: s,
                          category: 'SAFE',
                          latitude: undefined as number | undefined,
                          longitude: undefined as number | undefined,
                        }))
                    ).map((spot) => (
                      <button
                        key={spot.label}
                        type="button"
                        onClick={() => handleSetMeetup(spot.label, spot.latitude, spot.longitude)}
                        className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-electric-50 hover:text-electric-700"
                      >
                        {spot.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={meetupInput}
                      onChange={(e) => setMeetupInput(e.target.value)}
                      placeholder="Or enter a busy commercial landmark..."
                      className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-electric-600"
                    />
                    <button
                      type="button"
                      onClick={() => handleSetMeetup(meetupInput)}
                      className="rounded-xl bg-navy-900 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Set
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* FlipZo 4-Digit Meetup OTP Handshake */}
          <div className="rounded-3xl border-2 border-electric-200 bg-white p-4 shadow-soft">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-navy-900">Meetup OTP Verification</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  match.meetupOtpVerified
                    ? 'bg-fresh-50 text-fresh-600'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {match.meetupOtpVerified ? 'Verified Face-to-Face' : 'OTP Pending'}
              </span>
            </div>

            {match.meetupOtpVerified ? (
              <p className="mt-1.5 text-xs font-semibold text-fresh-600">
                Meetup OTP verified! Both peers met offline. Exchange Cash &amp; UPI safely and
                confirm completion below.
              </p>
            ) : match.myRole === 'REQUESTER' ? (
              <div className="mt-3 rounded-3xl bg-electric-100/75 px-4 py-4 text-center">
                <p className="text-sm font-extrabold text-navy-900">4-Digit OTP</p>
                <p className="mt-0.5 text-xs font-medium text-slate-600">
                  Enter at meetup with {match.counterparty.name}
                </p>
                <div className="mt-3 flex justify-center gap-2.5">
                  {(match.meetupOtpCode || '••••').split('').map((digit, i) => (
                    <span
                      key={i}
                      className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-2xl font-black text-navy-900 shadow-sm ring-1 ring-electric-200"
                    >
                      {digit}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <form onSubmit={handleVerifyMeetupOtp} className="mt-2.5 space-y-2">
                <p className="text-xs text-slate-600">
                  Ask {match.counterparty.name} for their 4-digit Meetup OTP when you meet:
                </p>
                <div className="flex gap-2">
                  <input
                    required
                    maxLength={4}
                    minLength={4}
                    inputMode="numeric"
                    value={meetupOtpInput}
                    onChange={(e) => setMeetupOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="4-digit PIN"
                    className="w-32 rounded-xl border border-slate-200 px-3 py-2 text-center text-base font-extrabold tracking-widest outline-none focus:border-electric-600"
                  />
                  <button
                    type="submit"
                    disabled={verifyingOtp || meetupOtpInput.length !== 4}
                    className="flex-1 rounded-xl bg-electric-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-electric-700 disabled:opacity-50"
                  >
                    {verifyingOtp ? 'Verifying...' : 'Verify Meetup OTP'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Cancelled / Blocked Lockout Alert */}
          {isCounterpartyBlocked && (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-xs font-bold text-rose-800">
              Exchange Cancelled / User Blocked: Transfers and chat with {match.counterparty.name} are permanently disabled for this room. Do NOT hand over cash or send UPI.
            </div>
          )}

          {/* Mutual Camera Face Check & Simultaneous Safe Handover Rule */}
          {!isTerminal && user && (
            <>
              <div className="rounded-3xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950 shadow-soft">
                <p className="font-extrabold uppercase tracking-wider text-amber-900">
                  Simultaneous Inspect-Then-Swap Rule (Pure Peer-to-Peer)
                </p>
                <p className="mt-1.5 leading-snug text-amber-900">
                  FlipZo never holds funds. Exchange face-to-face at a CCTV public spot:{' '}
                  {match.direction === 'CASH_TO_UPI'
                    ? `Keep cash notes visible for inspection while your peer enters their UPI PIN, and verify ₹${match.agreedAmount.toLocaleString('en-IN')} credit SMS in YOUR banking app before handover.`
                    : `Ask your peer to show & count genuine RBI notes in front of you at a CCTV counter before you confirm UPI payment (split amounts above ₹2,000 into smaller batches for maximum safety).`}
                </p>
              </div>

              <MutualFaceVerificationCard
                matchId={match.id}
                currentUserId={user.id}
                counterpartyId={match.counterparty.id}
                counterpartyName={match.counterparty.name}
                exchangeRecord={record}
                riskAccepted={riskAccepted}
                onRiskAcceptedChange={setRiskAccepted}
                onRefresh={() => {
                  refetch();
                  refetchMessages();
                }}
              />

              <ExchangeProofGuardianCard
                matchId={match.id}
                currentUserId={user.id}
                counterpartyName={match.counterparty.verifiedLegalName || match.counterparty.name}
                agreedAmount={match.agreedAmount}
                meetupOtpVerified={Boolean(match.meetupOtpVerified)}
                exchangeRole={resolvedExchangeRole}
                exchangeRecord={record}
                upiReference={upiReference}
                onRefresh={() => {
                  refetch();
                  refetchMessages();
                }}
              />
            </>
          )}

          {/* Concise Direct Exchange Completion & Safety Actions */}
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-navy-900">Direct Exchange Completion</h2>
              <span className="text-[11px] font-medium text-slate-500">
                Verify inside your UPI app first
              </span>
            </div>

            {actionError && (
              <div className="mt-2.5 rounded-xl bg-rose-50 p-2.5 text-xs font-semibold text-rose-700">
                {actionError}
              </div>
            )}
            {actionNotice && (
              <div className="mt-2.5 rounded-xl bg-fresh-50 p-2.5 text-xs font-semibold text-fresh-600">
                {actionNotice}
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="font-semibold text-slate-600">You</span>
                <span
                  className={`font-bold ${
                    myConfirmation?.confirmed ? 'text-fresh-600' : 'text-amber-600'
                  }`}
                >
                  {myConfirmation?.confirmed ? 'Confirmed' : 'Pending'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="truncate font-semibold text-slate-600">
                  {match.counterparty.name}
                </span>
                <span
                  className={`font-bold ${
                    peerConfirmation?.confirmed ? 'text-fresh-600' : 'text-amber-600'
                  }`}
                >
                  {peerConfirmation?.confirmed ? 'Confirmed' : 'Pending'}
                </span>
              </div>
            </div>

            {!isTerminal && !myConfirmation?.confirmed ? (
              <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
                {!match.meetupOtpVerified && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    Complete the 4-digit Meetup OTP verification above to unlock final confirmation.
                  </p>
                )}
                <p className="rounded-xl border border-amber-200/70 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                  <strong>Security Notice:</strong> Confirmations are self-reported. {confirmationStatement}
                </p>
                <PreHandoverSafetyChecklist
                  counterpartyName={match.counterparty.verifiedLegalName || match.counterparty.name}
                  agreedAmount={match.agreedAmount}
                  direction={match.direction}
                  onReadyChange={setSafetyChecklistReady}
                  onNameMismatchCancel={() =>
                    handleCancelMatch('UPI/Bank holder name did not match KYC verified legal name')
                  }
                />
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={upiReference}
                    onChange={(e) => setUpiReference(e.target.value.slice(0, 40))}
                    placeholder="Optional 12-digit UPI UTR ID"
                    className="min-w-[180px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-electric-600"
                  />
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setConfirmRating(n)}
                        className={`rounded-lg px-1.5 py-1 text-xs font-bold ${
                          confirmRating >= n
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-slate-100 text-slate-400'
                        }`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={
                    !match.meetupOtpVerified ||
                    !record?.mutualFaceVerified ||
                    !record?.mutualProofsVerified ||
                    !safetyChecklistReady ||
                    !riskAccepted ||
                    confirmingBiometric
                  }
                  onClick={handleConfirmCompletion}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3 text-sm font-extrabold text-white shadow-md hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Fingerprint className="h-4 w-4" />
                  {confirmingBiometric
                    ? 'Verifying Biometric...'
                    : 'Biometric Thumb & Confirm Exchange'}
                </button>
                {(!record?.mutualFaceVerified || !record?.mutualProofsVerified) && (
                  <p className="text-center text-[11px] font-semibold text-indigo-700">
                    Complete Live Face Check + Both Users' AI Proof Photos above to unlock Biometric Thumb confirmation.
                  </p>
                )}
              </div>
            ) : myConfirmation?.confirmed && peerConfirmation?.confirmed ? (
              <div className="mt-3 rounded-3xl border border-fresh-200 bg-white p-5 text-center shadow-soft">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-fresh-500 text-white shadow-lg shadow-fresh-500/30">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <h3 className="mt-3 text-lg font-extrabold text-navy-900">Exchange Successful!</h3>
                <p className="mt-0.5 text-xs font-bold text-slate-600">
                  Both parties confirmed ✅
                </p>

                <form onSubmit={handleSavePostUtr} className="mt-4 space-y-2.5 text-left">
                  <label className="block text-xs font-bold text-navy-900">
                    UPI UTR ID (Optional)
                  </label>
                  <input
                    value={upiReference}
                    onChange={(e) => setUpiReference(e.target.value.slice(0, 40))}
                    placeholder={myConfirmation?.upiReference || 'Enter UTR ID'}
                    className="w-full rounded-2xl border border-electric-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                  />
                  {utrSavedMsg && (
                    <p className="text-xs font-bold text-fresh-600">{utrSavedMsg}</p>
                  )}
                  <button
                    type="submit"
                    disabled={savingUtr}
                    className="w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3 text-sm font-extrabold text-white shadow-md hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
                  >
                    {savingUtr ? 'Saving...' : 'Done'}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setShowReceipt(true)}
                  className="mt-3 text-xs font-extrabold text-electric-700 hover:underline"
                >
                  View Receipt
                </button>
              </div>
            ) : isCounterpartyBlocked ? (
              <p className="mt-2.5 rounded-xl bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700">
                Exchange cancelled — payment confirmation and transfers are disabled.
              </p>
            ) : (
              <p className="mt-2.5 rounded-xl bg-fresh-50 px-3 py-2 text-[11px] font-semibold text-fresh-700">
                Your confirmation is saved. Waiting for peer confirmation.
              </p>
            )}

            {!isTerminal && (
              <EmergencySafetyStrip
                counterpartyName={match.counterparty.name}
                agreedAmount={match.agreedAmount}
              />
            )}

            {/* Safety Actions */}
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {!isTerminal && (
                <>
                  <button
                    type="button"
                    onClick={() => setFraudFreezeOpen(!fraudFreezeOpen)}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-extrabold text-rose-800 hover:bg-rose-100"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Partial Payment / Fraud Freeze
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisputeOpen(!disputeOpen)}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-800"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Dispute
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCancelMatch()}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-2.5 py-1.5 text-xs font-bold text-rose-700"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleBlockCounterparty}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <Ban className="h-3.5 w-3.5" />
                Block User
              </button>
            </div>

            {(fraudFreezeOpen || record?.fraudFreezeReport) && (
              <FraudFreezeModalCard
                matchId={match.id}
                counterpartyName={match.counterparty.verifiedLegalName || match.counterparty.name}
                agreedAmount={match.agreedAmount}
                existingFreeze={record?.fraudFreezeReport}
                onFrozen={() => {
                  refetch();
                  refetchMessages();
                }}
              />
            )}

            {disputeOpen && (
              <form
                onSubmit={handleSubmitDispute}
                className="mt-3 space-y-2.5 border-t border-slate-100 pt-3"
              >
                <p className="text-xs font-bold text-rose-700">Open Audited Dispute Ticket</p>
                <select
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  <option value="PAYMENT_DISPUTE">UPI Transfer Discrepancy</option>
                  <option value="NO_SHOW">Counterparty Did Not Show Up</option>
                  <option value="AMOUNT_MISMATCH">Cash Amount Mismatch</option>
                  <option value="COUNTERFEIT_CONCERN">Note Condition / Counterfeit Concern</option>
                  <option value="SUSPICIOUS_BEHAVIOR">Suspicious Behavior</option>
                </select>
                <textarea
                  required
                  minLength={10}
                  value={disputeDesc}
                  onChange={(e) => setDisputeDesc(e.target.value)}
                  rows={2}
                  placeholder="Describe exactly what happened..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="w-full rounded-xl bg-rose-600 py-2 text-xs font-bold text-white"
                >
                  Submit Dispute
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Right Column: Sticky Full-Height Protected Chat (Always reachable, zero whitespace void) */}
        <div
          className={`flex h-[calc(100dvh-13rem)] min-h-[460px] flex-col rounded-3xl border border-slate-200 bg-white shadow-soft lg:sticky lg:top-20 lg:col-span-6 lg:h-[calc(100vh-7rem)] ${
            mobileTab === 'chat' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-extrabold text-navy-900">
                Coordination Chat with {match.counterparty.name}
              </h2>
              <p className="flex items-center gap-1 text-[11px] text-slate-500">
                <Lock className="h-3 w-3 text-fresh-600" />
                Participant-only room · Credentials auto-redacted
              </p>
            </div>
            {peerTyping && (
              <span className="text-xs font-semibold text-electric-600">Typing...</span>
            )}
          </div>

          <div className="border-b border-amber-100 bg-amber-50/70 px-4 py-1.5 text-[11px] text-amber-900">
            <ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-amber-600" />
            Never share UPI PINs or bank passwords. Meet only in public places.
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
            {messages.map((msg) => {
              if (msg.messageType === 'SYSTEM') {
                return (
                  <div
                    key={msg.id}
                    className="mx-auto max-w-md rounded-xl bg-slate-100 px-3 py-1.5 text-center text-xs text-slate-600"
                  >
                    {msg.message}
                  </div>
                );
              }
              const isMine = msg.senderId === user?.id;
              return (
                <div key={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                      isMine
                        ? 'rounded-br-sm bg-gradient-to-br from-[#6D28D9] to-[#7C3AED] text-white'
                        : 'rounded-bl-sm border border-electric-100 bg-electric-50/40 text-navy-900'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{msg.message}</p>
                    <p
                      className={`mt-1 text-[10px] ${
                        isMine ? 'text-electric-100' : 'text-slate-400'
                      }`}
                    >
                      {formatRelativeTime(msg.createdAt)}
                      {isMine && msg.readBy.length > 1 ? ' · Read' : ''}
                      {msg.redacted ? ' · Redacted' : ''}
                    </p>
                  </div>
                </div>
              );
            })}
            <div ref={chatBottomRef} />
          </div>

          {chatWarning && (
            <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
              {chatWarning}
            </div>
          )}

          {!isTerminal && (
            <div className="flex gap-1.5 overflow-x-auto border-t border-slate-100 px-3 pt-2 no-scrollbar">
              {['👍 Done', 'On my way', 'Where?'].map(
                (quick) => (
                  <button
                    key={quick}
                    type="button"
                    onClick={() => void sendQuickChat(quick)}
                    className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-electric-50 hover:text-electric-700"
                  >
                    {quick}
                  </button>
                )
              )}
            </div>
          )}

          <form
            onSubmit={handleSendMessage}
            className="flex items-center gap-2 border-t border-slate-100 p-3"
          >
            <input
              value={chatText}
              onChange={(e) => {
                setChatText(e.target.value);
                socket?.emit('chat:typing', { matchId, isTyping: e.target.value.length > 0 });
              }}
              disabled={isTerminal || match.status === 'CANCELLED'}
              placeholder={
                isTerminal || match.status === 'CANCELLED'
                  ? 'Exchange ended — chat & transfers disabled'
                  : 'Coordinate meetup landmark & time...'
              }
              className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600 disabled:bg-slate-50"
            />
            <button
              type="submit"
              disabled={!chatText.trim() || isTerminal || match.status === 'CANCELLED'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-electric-600 text-white hover:bg-electric-700 disabled:opacity-50"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>

      {/* Screen 11 Interactive Receipt Modal */}
      {showReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-[2rem] border border-electric-100 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-navy-900">FlipZo Exchange Receipt</h3>
              <button
                type="button"
                onClick={() => setShowReceipt(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-navy-900"
              >
                ✕
              </button>
            </div>
            <div className="mt-4 space-y-2.5 rounded-2xl bg-electric-50/70 p-4 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Exchange ID</span>
                <span className="font-bold text-navy-900">{record?.exchangeCode || match.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Counterparty</span>
                <span className="font-bold text-navy-900">{match.counterparty.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Amount</span>
                <span className="font-extrabold text-fresh-600">{formatINR(match.agreedAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Direction</span>
                <span className="font-bold text-navy-900">
                  {isCashProvider ? 'Cash Given → UPI Received' : 'UPI Sent → Cash Received'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">UPI UTR Ref</span>
                <span className="font-bold text-electric-700">
                  {myConfirmation?.upiReference || upiReference || 'Not entered'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Status</span>
                <span className="font-bold text-fresh-600">{record?.completionStatus}</span>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-slate-500">
              Self-reported confirmation record. FlipZo does not bank-certify transfers.
            </p>
            <button
              type="button"
              onClick={() => setShowReceipt(false)}
              className="mt-4 w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-2.5 text-sm font-extrabold text-white"
            >
              Close Receipt
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
