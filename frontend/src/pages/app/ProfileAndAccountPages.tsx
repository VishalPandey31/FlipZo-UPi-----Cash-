import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  HelpCircle,
  History,
  Inbox,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Monitor,
  Phone,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Star,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';
import { FlipZoLogo } from '../../components/ui/FlipZoLogo';
import { ErrorState, LoadingSkeleton, VerificationBadge } from '../../components/ui/StateViews';
import { useAuth } from '../../context/AuthContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatRelativeTime } from '../../lib/format';
import {
  canUseBrowserNotifications,
  requestBrowserNotificationPermission,
} from '../../lib/notifications';

export function ProfilePage() {
  const { user, setUser, logout } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [area, setArea] = useState(user?.preferredMeetupArea || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await api.patch('/profile', { name, preferredMeetupArea: area });
      setUser(res.data.data.user);
      setMsg('Profile updated.');
    } catch (error) {
      setErr(getApiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('avatar', file);
    try {
      const res = await api.post('/profile/avatar', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setUser(res.data.data.user);
      setMsg('Profile photo updated.');
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  if (!user) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Screen 13 Centered Avatar Header */}
      <div className="rounded-[2rem] border border-electric-100 bg-white px-6 py-7 text-center shadow-card">
        <div className="mx-auto inline-block relative">
          {user.profileImage ? (
            <img
              src={user.profileImage}
              alt={user.name}
              className="mx-auto h-24 w-24 rounded-full object-cover ring-4 ring-electric-100"
            />
          ) : (
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-white ring-4 ring-electric-100">
              <UserIcon className="h-10 w-10" />
            </div>
          )}
          <label className="absolute bottom-0 right-0 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-electric-600 text-white shadow hover:bg-electric-700">
            <Camera className="h-4 w-4" />
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleAvatarUpload}
              className="hidden"
            />
          </label>
        </div>

        <h1 className="mt-3 text-xl font-extrabold text-navy-900">{user.name}</h1>
        <p className="text-xs font-medium text-slate-500">{user.email}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-3 text-xs font-semibold text-slate-600">
          <span>
            <Star className="inline h-3.5 w-3.5 text-amber-500" /> {user.reputation.score.toFixed(1)} rating
          </span>
          <span>· {user.reputation.completedExchanges} completed</span>
        </div>

        {/* Clean Screen 13 Chevron Navigation Rows */}
        {(() => {
          const vs = user.verificationStatus;
          const doneCount =
            (vs.phoneVerified ? 1 : 0) +
            (vs.emailVerified ? 1 : 0) +
            (vs.identityVerified ? 1 : 0);
          const fullyVerified = Boolean(
            vs.phoneVerified && vs.emailVerified && vs.identityVerified
          );
          return (
            <>
              {!fullyVerified && (
                <Link
                  to="/app/verification"
                  className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-left transition hover:bg-amber-100/70"
                >
                  <div>
                    <p className="text-xs font-extrabold text-amber-900">
                      KYC Incomplete ({doneCount}/3 Steps Done)
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium text-amber-800">
                      Submit Gmail OTP, Aadhaar, PAN &amp; Live Selfie to unlock matches.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-extrabold text-white">
                    Verify Now
                  </span>
                </Link>
              )}
              <div className="mt-5 divide-y divide-electric-100/70 rounded-2xl border border-electric-100 bg-[#FAF8FF]/60 text-left">
                <Link
                  to="/app/verification"
                  className="flex items-center justify-between px-4 py-3.5 text-sm font-bold text-navy-900 transition hover:bg-electric-50/70"
                >
                  <span className="flex items-center gap-3">
                    <ShieldCheck className="h-4 w-4 text-electric-600" />
                    Verification
                  </span>
                  <span
                    className={`flex items-center gap-1.5 text-xs font-extrabold ${
                      fullyVerified ? 'text-fresh-600' : 'text-amber-600'
                    }`}
                  >
                    {fullyVerified ? '✓ 3/3 Verified' : `${doneCount}/3 · KYC Pending`}
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  </span>
                </Link>
                {[
                  { to: '/app/settings', label: 'Settings', icon: Settings },
                  { to: '/app/notifications', label: 'Notifications', icon: Bell },
                  { to: '/app/ai-concierge', label: 'Support', icon: HelpCircle },
                  { to: '/about', label: 'About FlipZo', icon: UserIcon },
                ].map((row) => (
                  <Link
                    key={row.to}
                    to={row.to}
                    className="flex items-center justify-between px-4 py-3.5 text-sm font-bold text-navy-900 transition hover:bg-electric-50/70"
                  >
                    <span className="flex items-center gap-3">
                      <row.icon className="h-4 w-4 text-electric-600" />
                      {row.label}
                    </span>
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  </Link>
                ))}
              </div>
            </>
          );
        })()}
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-soft"
      >
        <h2 className="text-base font-bold text-navy-900">Edit Public Profile</h2>
        {msg && <p className="rounded-xl bg-fresh-50 p-3 text-xs font-semibold text-fresh-600">{msg}</p>}
        {err && <p className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{err}</p>}

        <div>
          <label className="block text-xs font-semibold text-slate-600">Full Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600">
            Preferred Public Meetup Area
          </label>
          <input
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
            placeholder="e.g. Koramangala BDA Complex"
          />
        </div>
        <div className="flex items-center justify-between pt-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-electric-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-electric-700"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          <button
            type="button"
            onClick={() => logout()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-4 py-2 text-xs font-bold text-rose-700 lg:hidden"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </form>

      {/* Mobile App Quick Menu (1-tap access to all app sections on phone) */}
      <div className="rounded-3xl border border-slate-200 bg-white p-3 shadow-soft lg:hidden">
        <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-slate-400">
          FlipZo App Menu
        </p>
        <div className="divide-y divide-slate-100">
          {[
            { to: '/app/verification', label: 'Verification Center', icon: ShieldCheck },
            { to: '/app/requests', label: 'Incoming & Nearby Requests', icon: Inbox },
            { to: '/app/map', label: 'Nearby Live Map', icon: MapPin },
            { to: '/app/ai-concierge', label: 'AI Call Back & Support Chat', icon: Bot },
            { to: '/app/history', label: 'Exchange History', icon: History },
            { to: '/app/notifications', label: 'Notifications', icon: Bell },
            { to: '/app/settings', label: 'Settings & Security', icon: Settings },
            { to: '/app/support', label: 'Help & Safety Guidelines', icon: HelpCircle },
          ].map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="flex items-center justify-between px-3 py-3 text-sm font-semibold text-navy-900 active:bg-slate-50"
            >
              <span className="flex items-center gap-3">
                <item.icon className="h-4 w-4 text-electric-600" />
                {item.label}
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>
          ))}
          {(user.role === 'ADMIN' || user.role === 'SUPPORT') && (
            <Link
              to="/admin"
              className="flex items-center justify-between px-3 py-3 text-sm font-bold text-navy-900"
            >
              <span className="flex items-center gap-3">
                <Shield className="h-4 w-4 text-electric-600" />
                Admin Console
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function VerificationCenterPage() {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [phoneOtp, setPhoneOtp] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [phoneCooldown, setPhoneCooldown] = useState(0);
  const [phoneSending, setPhoneSending] = useState(false);
  const [phoneSentMsg, setPhoneSentMsg] = useState('');
  const [emailInput, setEmailInput] = useState(user?.email || '');
  const [emailToken, setEmailToken] = useState('');
  const [devEmailHint, setDevEmailHint] = useState('');
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailSending, setEmailSending] = useState(false);
  const [emailSentMsg, setEmailSentMsg] = useState('');
  const [fullName, setFullName] = useState('');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [primaryUpiId, setPrimaryUpiId] = useState(user?.boundUpiId || '');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docPreview, setDocPreview] = useState('');
  const [panFile, setPanFile] = useState<File | null>(null);
  const [panPreview, setPanPreview] = useState('');
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [selfiePreview, setSelfiePreview] = useState('');
  const [livenessFile, setLivenessFile] = useState<File | null>(null);
  const [livenessPreview, setLivenessPreview] = useState('');
  const [livenessChallenge, setLivenessChallenge] = useState<'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE'>('SMILE');
  const [livenessStep, setLivenessStep] = useState<1 | 2>(1);
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [kycBusy, setKycBusy] = useState(false);
  const [kycErr, setKycErr] = useState('');
  const [cameraMode, setCameraMode] = useState<'aadhaar' | 'pan' | 'selfie' | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [feedback, setFeedback] = useState('');
  const [err, setErr] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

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

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const { data, isLoading, isError, isFetching, error, refetch } = useQuery({
    queryKey: ['verification-status'],
    queryFn: async () => {
      const res = await api.get('/verification/status');
      const payload = res.data.data as {
        verificationStatus: {
          emailVerified: boolean;
          phoneVerified: boolean;
          identityVerified: boolean;
          liveSelfieVerified?: boolean;
          level: 'UNVERIFIED' | 'BASIC' | 'VERIFIED';
        };
        integrations?: {
          strictKycGate?: boolean;
          kycProvider?: { provider: string };
          fileStorage?: { provider: string };
        };
        submissions: Array<{
          _id: string;
          type: string;
          status: string;
          documentType?: string;
          reviewerNotes?: string;
          createdAt: string;
        }>;
      };
      if (
        payload.verificationStatus.identityVerified &&
        !user?.verificationStatus?.identityVerified
      ) {
        await refreshUser();
      }
      return payload;
    },
    refetchInterval: user?.verificationStatus?.identityVerified ? false : 10_000,
  });

  const handleRefreshVerificationStatus = async () => {
    if (refreshingStatus) return;
    setErr('');
    setRefreshingStatus(true);
    try {
      const [result] = await Promise.all([refetch(), refreshUser()]);
      const fresh = result.data;
      const latest = fresh?.submissions?.find(
        (s) => s.type === 'FULL_KYC' || s.type === 'IDENTITY_KYC'
      );
      if (fresh?.verificationStatus?.identityVerified) {
        setFeedback('Identity approved! Your FlipZo account is unlocked.');
      } else if (latest?.status === 'REJECTED') {
        setFeedback('');
        setErr(
          latest.reviewerNotes || 'Previous KYC submission was rejected. Please re-submit.'
        );
      } else {
        const checkedAt = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setFeedback(`Status checked (${checkedAt}): still under review.`);
      }
    } catch (refreshErr) {
      setErr(getApiErrorMessage(refreshErr));
    } finally {
      setRefreshingStatus(false);
    }
  };

  if (isLoading) return <LoadingSkeleton rows={3} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const status = data!.verificationStatus;
  const latestKycSubmission = data!.submissions.find(
    (s) => s.type === 'FULL_KYC' || s.type === 'IDENTITY_KYC'
  );
  const pendingKycSubmission =
    latestKycSubmission?.status === 'PENDING' ? latestKycSubmission : undefined;
  const rejectedKycSubmission =
    !status.identityVerified && !pendingKycSubmission && latestKycSubmission?.status === 'REJECTED'
      ? latestKycSubmission
      : undefined;
  const allChecksComplete =
    status.phoneVerified && status.emailVerified && status.identityVerified;
  const completedStepsCount =
    (status.phoneVerified ? 1 : 0) +
    (status.emailVerified ? 1 : 0) +
    (status.identityVerified ? 1 : 0);
  const progressPercent = Math.round((completedStepsCount / 3) * 100);

  const maskPhoneDisplay = (rawPhone?: string) => {
    if (!rawPhone) return 'Verify your mobile number';
    const digits = rawPhone.replace(/\s+/g, '');
    if (digits.length <= 6) return digits;
    const prefix = digits.startsWith('+91') ? '+91 ' : '';
    const tail = digits.slice(-4);
    return `${prefix}••••••${tail}`;
  };

  const maskEmailDisplay = (rawEmail?: string) => {
    if (!rawEmail || !rawEmail.includes('@')) return 'Verify your Gmail address';
    const [local, domain] = rawEmail.split('@');
    if (local.length <= 2) return `${local[0] || ''}•••@${domain}`;
    const start = local.slice(0, 1);
    const end = local.length > 3 ? local.slice(-2) : '';
    return `${start}••••••${end}@${domain}`;
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraMode(null);
  };

  const openLiveCamera = async (mode: 'aadhaar' | 'pan' | 'selfie') => {
    stopCamera();
    setKycErr('');
    if (mode === 'selfie') {
      const challenges: Array<'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE'> = ['TURN_LEFT', 'TURN_RIGHT', 'SMILE'];
      setLivenessChallenge(challenges[Math.floor(Math.random() * challenges.length)]);
      setLivenessStep(1);
    }
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setKycErr(
          'Live camera requires HTTPS (or http://localhost:5174 on laptop). Gallery/album photos are blocked for security.'
        );
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode === 'selfie' ? 'user' : 'environment',
          width: { ideal: 960 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraMode(mode);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch (camErr) {
      const errName = camErr instanceof Error ? camErr.name : '';
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setKycErr('No camera detected on this device — please open FlipZo on a phone/laptop with a working camera.');
      } else {
        setKycErr('Camera permission denied — allow Camera access in your browser settings and try again.');
      }
    }
  };

  const captureLiveFrame = () => {
    const video = videoRef.current;
    if (!video || !cameraMode) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const targetMode = cameraMode;
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const filename =
          targetMode === 'aadhaar'
            ? `live-aadhaar-${Date.now()}.jpg`
            : targetMode === 'pan'
              ? `live-pan-${Date.now()}.jpg`
              : `live-selfie-${Date.now()}.jpg`;
        const file = new File([blob], filename, { type: 'image/jpeg' });
        const previewUrl = URL.createObjectURL(blob);
        if (targetMode === 'aadhaar') {
          setDocFile(file);
          setDocPreview(previewUrl);
          stopCamera();
        } else if (targetMode === 'pan') {
          setPanFile(file);
          setPanPreview(previewUrl);
          stopCamera();
        } else if (livenessStep === 1) {
          setSelfieFile(file);
          setSelfiePreview(previewUrl);
          setLivenessFile(null);
          setLivenessPreview('');
          setLivenessStep(2);
        } else {
          setLivenessFile(file);
          setLivenessPreview(previewUrl);
          setLivenessStep(1);
          stopCamera();
        }
      },
      'image/jpeg',
      0.9
    );
  };

  const sendOtp = async () => {
    if (phoneCooldown > 0 || phoneSending) return;
    setErr('');
    setPhoneSending(true);
    try {
      const res = await api.post('/verification/phone/send');
      setFeedback(res.data.data.message);
      setPhoneSentMsg(`OTP sent to ${user?.phone || 'your mobile number'}`);
      setPhoneCooldown(60);
      if (res.data.data.devOtp) setDevOtpHint(res.data.data.devOtp);
    } catch (error) {
      setErr(getApiErrorMessage(error));
    } finally {
      setPhoneSending(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await api.post('/verification/phone/verify', { otp: phoneOtp });
      setFeedback('Mobile number verified!');
      setPhoneCooldown(0);
      setPhoneSentMsg('');
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['verification-status'] });
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  const sendEmailCode = async () => {
    if (emailCooldown > 0 || emailSending) return;
    setErr('');
    setEmailSending(true);
    try {
      const targetEmail = emailInput.trim();
      const res = await api.post('/verification/email/send', targetEmail ? { email: targetEmail } : {});
      setFeedback(res.data.data.message);
      setEmailSentMsg(`OTP sent to ${res.data.data.email || targetEmail || user?.email || 'your email'}`);
      setEmailCooldown(60);
      if (res.data.data.devEmailOtp || res.data.data.devEmailToken) {
        setDevEmailHint(res.data.data.devEmailOtp || res.data.data.devEmailToken);
      }
      await refreshUser();
    } catch (error) {
      setErr(getApiErrorMessage(error));
    } finally {
      setEmailSending(false);
    }
  };

  const verifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await api.post('/verification/email/verify', { token: emailToken.trim(), otp: emailToken.trim() });
      setFeedback('Email verified!');
      setEmailCooldown(0);
      setEmailSentMsg('');
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['verification-status'] });
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  const submitFullKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    setKycErr('');
    const cleanFullName = fullName.trim();
    if (cleanFullName.length < 3 || !/^[A-Za-z][A-Za-z\s.]{2,99}$/.test(cleanFullName)) {
      setKycErr('Name galat hai — Aadhaar card par likha apna poora naam daalein.');
      return;
    }
    const cleanUpi = primaryUpiId.trim().toLowerCase();
    if (cleanUpi && !/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/.test(cleanUpi)) {
      setKycErr('Enter a valid UPI ID (e.g. yourname@oksbi) or leave it blank.');
      return;
    }
    if (!docFile) {
      setKycErr('Please capture or upload a clear photo of your Aadhaar card.');
      return;
    }
    if (!panFile) {
      setKycErr('Please capture or upload a clear photo of your PAN card.');
      return;
    }
    if (!selfieFile || !livenessFile) {
      setKycErr('Complete both 2-step Live Selfie Liveness frames (look straight + challenge pose) before submitting.');
      return;
    }
    setKycBusy(true);
    try {
      const form = new FormData();
      form.append('fullName', cleanFullName);
      form.append('aadhaarNumber', aadhaarNumber.replace(/\D/g, ''));
      form.append('panNumber', panNumber.trim().toUpperCase());
      if (cleanUpi) form.append('primaryUpiId', cleanUpi);
      form.append('livenessChallenge', livenessChallenge);
      form.append('consentAccepted', String(consentAccepted));
      form.append('document', docFile);
      form.append('panDocument', panFile);
      form.append('selfie', selfieFile);
      form.append('selfieLiveness', livenessFile);
      const res = await api.post('/verification/full-kyc', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFeedback(res.data.data.message);
      setAadhaarNumber('');
      setPanNumber('');
      setDocFile(null);
      setDocPreview('');
      setPanFile(null);
      setPanPreview('');
      setSelfieFile(null);
      setSelfiePreview('');
      setLivenessFile(null);
      setLivenessPreview('');
      await refreshUser();
      await refetch();
    } catch (error) {
      setKycErr(getApiErrorMessage(error));
    } finally {
      setKycBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {/* Hero Banner matching Trust-First Verification UI */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#F4EEFF] via-[#F9F6FF] to-white px-5 pb-5 pt-4 shadow-sm ring-1 ring-electric-100/80">
        <div className="flex items-center justify-between gap-4">
          <div className="max-w-[66%] space-y-1.5">
            <h1 className="text-2xl font-extrabold leading-tight tracking-tight text-navy-900 sm:text-3xl">
              Build your{' '}
              <span className="block">
                trust on <span className="text-electric-600">FlipZo</span>
              </span>
            </h1>
            <p className="text-xs font-medium leading-relaxed text-slate-600 sm:text-sm">
              Build your trust profile, unlock eligible Cash ↔ UPI exchanges, get higher limits, and skip repeat checks later
            </p>
          </div>

          {/* Shield + Lock 3D-style Hero Graphic */}
          <div className="relative flex h-28 w-28 shrink-0 items-center justify-center sm:h-32 sm:w-32">
            <div className="absolute inset-1 rounded-full bg-electric-200/50 blur-xl" />
            <svg viewBox="0 0 120 120" className="relative h-full w-full drop-shadow-md" aria-hidden="true">
              <defs>
                <linearGradient id="fzShieldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#8B5CF6" />
                  <stop offset="100%" stopColor="#5B21B6" />
                </linearGradient>
                <linearGradient id="fzLockGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#DDD6FE" />
                  <stop offset="100%" stopColor="#A78BFA" />
                </linearGradient>
              </defs>
              <ellipse
                cx="60"
                cy="62"
                rx="46"
                ry="18"
                transform="rotate(-22 60 62)"
                fill="none"
                stroke="#C4B5FD"
                strokeWidth="2.5"
              />
              <path
                d="M60 14 L92 26 V54 C92 77 77 95 60 103 C43 95 28 77 28 54 V26 L60 14 Z"
                fill="url(#fzShieldGrad)"
                stroke="#F5F3FF"
                strokeWidth="2.5"
              />
              <path
                d="M46 57 L56 67 L76 47"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <g transform="translate(76 62)">
                <path
                  d="M9 12 V8 A6 6 0 0 1 21 8 V12"
                  fill="none"
                  stroke="#7C3AED"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <rect x="4" y="11" width="22" height="19" rx="5" fill="url(#fzLockGrad)" stroke="#FFFFFF" strokeWidth="1.5" />
                <circle cx="15" cy="19.5" r="2.2" fill="#4C1D95" />
                <rect x="13.8" y="20.5" width="2.4" height="4.5" rx="1" fill="#4C1D95" />
              </g>
            </svg>
          </div>
        </div>

        {/* Progress Pill */}
        <div className="mt-4 flex items-center gap-3 rounded-full bg-[#EFE8FF] px-4 py-2.5">
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#DDD0FA]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-electric-600 to-electric-500 transition-all duration-500"
              style={{ width: `${Math.max(progressPercent, 6)}%` }}
            />
          </div>
          <span className="shrink-0 text-xs font-bold text-navy-900">
            {completedStepsCount} of 3 steps complete
          </span>
        </div>
      </div>

      {allChecksComplete && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-fresh-200 bg-fresh-50 p-4 shadow-sm">
          <div className="flex items-center gap-2.5 text-sm font-bold text-fresh-700">
            <ShieldCheck className="h-5 w-5 shrink-0" />
            <span>All 3 verification checks completed! Your FlipZo account is unlocked.</span>
          </div>
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 rounded-xl bg-fresh-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-fresh-700"
          >
            Enter FlipZo App <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {feedback && (
        <div className="rounded-2xl bg-fresh-50 p-3.5 text-xs font-semibold text-fresh-700 ring-1 ring-fresh-200">
          {feedback}
        </div>
      )}
      {err && (
        <div className="rounded-2xl bg-rose-50 p-3.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
          {err}
        </div>
      )}

      {/* Step 1: Phone number */}
      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F2ECFF] text-electric-600">
              <Phone className="h-5 w-5" />
              {status.phoneVerified && (
                <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-fresh-500 text-white ring-2 ring-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-navy-900 sm:text-base">Phone number</h2>
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                {maskPhoneDisplay(user?.phone)}
              </p>
            </div>
          </div>

          {status.phoneVerified ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F8EE] px-3 py-1.5 text-xs font-bold text-[#15803D]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Verified
            </span>
          ) : (
            <button
              type="button"
              disabled={phoneSending || phoneCooldown > 0}
              onClick={sendOtp}
              className="rounded-xl bg-electric-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-55"
            >
              {phoneSending
                ? 'Sending...'
                : phoneCooldown > 0
                  ? `00:${String(phoneCooldown).padStart(2, '0')}`
                  : phoneSentMsg
                    ? 'Resend OTP'
                    : 'Send OTP'}
            </button>
          )}
        </div>

        {!status.phoneVerified && (
          <form onSubmit={verifyOtp} className="mt-3.5 space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap gap-2">
              <input
                value={phoneOtp}
                onChange={(e) => setPhoneOtp(e.target.value)}
                placeholder="Enter 6-digit Mobile OTP"
                maxLength={6}
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
              >
                Verify Phone
              </button>
            </div>
            {phoneSentMsg && (
              <p className="inline-flex items-center gap-1.5 rounded-xl bg-fresh-50 px-3 py-1.5 text-xs font-semibold text-fresh-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {phoneSentMsg}
                  {phoneCooldown > 0
                    ? ` · Resend in 00:${String(phoneCooldown).padStart(2, '0')}`
                    : ' · You can resend OTP now'}
                </span>
              </p>
            )}
            {devOtpHint && (
              <p className="text-xs font-semibold text-electric-700">
                Local Dev OTP: {devOtpHint}
              </p>
            )}
          </form>
        )}
      </div>

      {/* Step 2: Email address */}
      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F2ECFF] text-electric-600">
              <Mail className="h-5 w-5" />
              {status.emailVerified && (
                <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-fresh-500 text-white ring-2 ring-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-navy-900 sm:text-base">Email address</h2>
              <p className="mt-0.5 truncate text-xs font-medium text-slate-500">
                {status.emailVerified ? maskEmailDisplay(user?.email) : 'Verify your Gmail address with OTP'}
              </p>
            </div>
          </div>

          {status.emailVerified ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E7F8EE] px-3 py-1.5 text-xs font-bold text-[#15803D]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Verified
            </span>
          ) : (
            <button
              type="button"
              disabled={emailSending || emailCooldown > 0}
              onClick={sendEmailCode}
              className="shrink-0 rounded-xl bg-electric-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-55"
            >
              {emailSending
                ? 'Sending...'
                : emailCooldown > 0
                  ? `00:${String(emailCooldown).padStart(2, '0')}`
                  : emailSentMsg
                    ? 'Resend OTP'
                    : 'Send OTP'}
            </button>
          )}
        </div>

        {!status.emailVerified && (
          <form onSubmit={verifyEmailCode} className="mt-3.5 space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap gap-2">
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="yourname@gmail.com"
                className="min-w-[200px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                value={emailToken}
                onChange={(e) => setEmailToken(e.target.value)}
                placeholder="6-digit OTP"
                maxLength={6}
                className="w-32 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
              >
                Verify Email
              </button>
            </div>
            {emailSentMsg && (
              <p className="inline-flex items-center gap-1.5 rounded-xl bg-fresh-50 px-3 py-1.5 text-xs font-semibold text-fresh-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {emailSentMsg}
                  {emailCooldown > 0
                    ? ` · Resend in 00:${String(emailCooldown).padStart(2, '0')}`
                    : ' · You can resend OTP now'}
                </span>
              </p>
            )}
            {devEmailHint && (
              <p className="text-xs font-semibold text-electric-700">
                Dev Gmail OTP: {devEmailHint}
              </p>
            )}
          </form>
        )}
      </div>

      {/* Step 3: Identity verification */}
      <div
        className={`rounded-2xl border p-4 shadow-sm ${
          pendingKycSubmission && !status.identityVerified
            ? 'border-[#F3DFAA] bg-[#FFFBEB]'
            : 'border-slate-100 bg-white'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div
              className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                pendingKycSubmission && !status.identityVerified
                  ? 'bg-[#EFE8FF] text-electric-700'
                  : 'bg-[#F2ECFF] text-electric-600'
              }`}
            >
              <CreditCard className="h-5 w-5" />
              {status.identityVerified ? (
                <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-fresh-500 text-white ring-2 ring-white">
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              ) : pendingKycSubmission ? (
                <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-white ring-2 ring-[#FFFBEB]">
                  <Clock className="h-3 w-3 stroke-[2.5]" />
                </span>
              ) : null}
            </div>

            <div>
              <h2 className="text-sm font-bold text-navy-900 sm:text-base">
                Identity verification
              </h2>
              {!pendingKycSubmission && !status.identityVerified && (
                <p className="mt-0.5 text-xs text-slate-500">
                  Live Aadhaar, PAN card &amp; live selfie check
                </p>
              )}

              {/* Vertical Timeline when Under Review (matches 2nd image) */}
              {!status.identityVerified && pendingKycSubmission && (
                <div className="mt-3.5 space-y-3 pl-0.5">
                  <div className="relative flex items-center gap-3">
                    <span className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-electric-600 text-white">
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </span>
                    <span className="absolute left-3 top-6 h-5 w-0.5 -translate-x-1/2 bg-electric-400" />
                    <span className="text-xs font-semibold text-navy-900 sm:text-sm">
                      Aadhaar &amp; PAN documents submitted
                    </span>
                  </div>

                  <div className="relative flex items-center gap-3">
                    <span className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-electric-600 text-white">
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </span>
                    <span className="absolute left-3 top-6 h-5 w-0.5 -translate-x-1/2 bg-electric-300" />
                    <span className="text-xs font-semibold text-navy-900 sm:text-sm">
                      Live selfie submitted
                    </span>
                  </div>

                  <div className="relative flex items-center gap-3">
                    <span className="relative z-10 h-6 w-6 shrink-0 rounded-full border-2 border-electric-600 bg-white" />
                    <span className="text-xs font-bold text-electric-700 sm:text-sm">
                      Review in progress...
                    </span>
                  </div>
                </div>
              )}

              {status.identityVerified && (
                <p className="mt-0.5 text-xs font-medium text-fresh-700">
                  Reusable verified profile active — Aadhaar, PAN &amp; Live selfie approved (no repeat uploads needed)
                </p>
              )}
            </div>
          </div>

          {status.identityVerified ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E7F8EE] px-3 py-1.5 text-xs font-bold text-[#15803D]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Verified
            </span>
          ) : pendingKycSubmission ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#FEF0C7] px-3 py-1.5 text-xs font-bold text-[#B45309]">
              <Clock className="h-3.5 w-3.5" /> Under review
            </span>
          ) : rejectedKycSubmission ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-700">
              Re-submit
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center rounded-full bg-[#F2ECFF] px-3 py-1 text-xs font-bold text-electric-700">
              Required
            </span>
          )}
        </div>

        {!status.identityVerified && pendingKycSubmission && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F3DFAA]/80 pt-3">
            <div className="flex items-start gap-2.5 text-xs font-medium text-slate-700">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#E4D7FD] text-electric-700">
                <Info className="h-3.5 w-3.5" />
              </span>
              <span>
                We&apos;ll notify you when review is complete. You don&apos;t need to submit again.
              </span>
            </div>
            <button
              type="button"
              disabled={refreshingStatus || isFetching}
              onClick={handleRefreshVerificationStatus}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-800 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-65"
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshingStatus || isFetching ? 'animate-spin' : ''}`}
              />
              {refreshingStatus || isFetching ? 'Checking...' : 'Refresh'}
            </button>
          </div>
        )}

        {rejectedKycSubmission && (
          <div className="mt-3.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <p className="font-bold">Previous submission could not be verified</p>
            <p className="mt-0.5">
              {rejectedKycSubmission.reviewerNotes ||
                'Please re-submit with clear Aadhaar/PAN photos and a matching live selfie.'}
            </p>
          </div>
        )}

        {!status.identityVerified && !pendingKycSubmission && (
          <form onSubmit={submitFullKyc} className="mt-4 space-y-3.5 border-t border-slate-100 pt-3.5">
            {kycErr && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                {kycErr}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                required
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (kycErr) setKycErr('');
                }}
                placeholder="Full Name (As per Aadhaar)"
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                required
                maxLength={14}
                value={aadhaarNumber}
                onChange={(e) => setAadhaarNumber(e.target.value)}
                placeholder="12-digit Aadhaar No."
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                required
                maxLength={10}
                value={panNumber}
                onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                placeholder="PAN (e.g. ABCDE1234F)"
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm uppercase"
              />
            </div>

            <div>
              <input
                value={primaryUpiId}
                onChange={(e) => setPrimaryUpiId(e.target.value.toLowerCase())}
                placeholder="Optional: Your Primary UPI ID (e.g. name@oksbi)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3">
                <p className="text-xs font-bold text-navy-900">
                  Aadhaar Card <span className="text-[11px] font-semibold text-electric-700">(Live Camera or Upload)</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openLiveCamera('aadhaar')}
                    className="inline-flex items-center gap-1 rounded-xl bg-navy-900 px-3 py-2 text-xs font-bold text-white shadow-sm"
                  >
                    <Camera className="h-3.5 w-3.5" /> Capture Live
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-navy-900 shadow-sm hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5 text-electric-600" /> Upload Aadhaar
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setDocFile(file);
                        setDocPreview(URL.createObjectURL(file));
                        setKycErr('');
                      }}
                    />
                  </label>
                </div>
                {docPreview && (
                  <img
                    src={docPreview}
                    alt="Aadhaar Card Preview"
                    className="mt-2 h-20 w-32 rounded-xl object-cover ring-2 ring-fresh-500"
                  />
                )}
              </div>

              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3">
                <p className="text-xs font-bold text-navy-900">
                  PAN Card <span className="text-[11px] font-semibold text-electric-700">(Live Camera or Upload)</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openLiveCamera('pan')}
                    className="inline-flex items-center gap-1 rounded-xl bg-navy-900 px-3 py-2 text-xs font-bold text-white shadow-sm"
                  >
                    <Camera className="h-3.5 w-3.5" /> Capture Live
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-navy-900 shadow-sm hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5 text-electric-600" /> Upload PAN
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setPanFile(file);
                        setPanPreview(URL.createObjectURL(file));
                        setKycErr('');
                      }}
                    />
                  </label>
                </div>
                {panPreview && (
                  <img
                    src={panPreview}
                    alt="PAN Card Preview"
                    className="mt-2 h-20 w-32 rounded-xl object-cover ring-2 ring-fresh-500"
                  />
                )}
              </div>

              <div className="rounded-2xl border border-dashed border-electric-300 bg-electric-50/40 p-3">
                <p className="text-xs font-bold text-navy-900">
                  2-Step Active Liveness <span className="text-[11px] font-semibold text-electric-700">(Live Selfie Only · No Gallery)</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openLiveCamera('selfie')}
                    className="inline-flex items-center gap-1 rounded-xl bg-electric-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm"
                  >
                    <Camera className="h-3.5 w-3.5" /> Start Liveness Cam
                  </button>
                </div>
                {(selfiePreview || livenessPreview) && (
                  <div className="mt-2 flex gap-2">
                    {selfiePreview && (
                      <img
                        src={selfiePreview}
                        alt="Live Selfie Frame 1"
                        className="h-16 w-16 rounded-xl object-cover ring-2 ring-fresh-500"
                      />
                    )}
                    {livenessPreview && (
                      <img
                        src={livenessPreview}
                        alt="Liveness Frame 2"
                        className="h-16 w-16 rounded-xl object-cover ring-2 ring-electric-600"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            {cameraMode && (
              <div className="rounded-2xl border border-slate-200 bg-slate-900 p-3 text-white">
                <p className="mb-2 text-xs font-bold text-electric-200">
                  {cameraMode === 'aadhaar'
                    ? 'Hold your Aadhaar card clearly inside the frame'
                    : cameraMode === 'pan'
                      ? 'Hold your PAN card clearly inside the frame'
                      : livenessStep === 1
                        ? 'Step 1 of 2: Look straight into the camera and capture Frame 1'
                        : livenessChallenge === 'TURN_LEFT'
                          ? 'Step 2 of 2: Gently turn your head slightly LEFT and capture Frame 2'
                          : livenessChallenge === 'TURN_RIGHT'
                            ? 'Step 2 of 2: Gently turn your head slightly RIGHT and capture Frame 2'
                            : 'Step 2 of 2: Smile clearly at the camera and capture Frame 2'}
                </p>
                <video ref={videoRef} autoPlay playsInline muted className="max-h-60 w-full rounded-xl object-cover" />
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={captureLiveFrame}
                    className="rounded-xl bg-fresh-600 px-4 py-2 text-xs font-bold text-white"
                  >
                    {cameraMode === 'aadhaar'
                      ? 'Capture Aadhaar Photo'
                      : cameraMode === 'pan'
                        ? 'Capture PAN Photo'
                        : livenessStep === 1
                          ? 'Capture Frame 1 (Straight)'
                          : 'Capture Frame 2 (Challenge)'}
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="rounded-xl bg-slate-700 px-3 py-2 text-xs font-semibold text-white"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                required
                className="mt-0.5 rounded"
              />
              <span>
                I consent to FlipZo verifying my Aadhaar, PAN, and live selfie for account safety. Your full Aadhaar number is never stored.
              </span>
            </label>

            <button
              type="submit"
              disabled={kycBusy}
              className="rounded-xl bg-electric-600 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60"
            >
              {kycBusy ? 'Verifying Details...' : 'Submit Verification'}
            </button>
          </form>
        )}
      </div>

      {/* Encrypted Reviewer Note Banner */}
      <div className="flex items-center gap-3.5 rounded-2xl bg-[#F3EEFF] px-4 py-3.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-electric-600 text-white shadow-sm">
          <Lock className="h-4 w-4" />
        </div>
        <p className="text-xs font-medium leading-relaxed text-navy-900">
          Your documents are encrypted and visible only to authorised verification reviewers.
        </p>
      </div>

      {/* Help Footer Link */}
      <div className="flex flex-col items-center gap-2 pt-1 text-center">
        <button
          type="button"
          onClick={() => setShowHelp((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-electric-700 underline underline-offset-4 hover:text-electric-800"
        >
          <HelpCircle className="h-4 w-4" /> Need help with verification?
        </button>
        {showHelp && (
          <div className="w-full rounded-2xl border border-electric-100 bg-white p-3.5 text-left text-xs text-slate-600 shadow-sm">
            <p className="font-bold text-navy-900">Quick Verification Help</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>Enter your full name exactly as printed on your Aadhaar card.</li>
              <li>Capture Aadhaar &amp; PAN via live camera or gallery upload, and complete your live 2-step Selfie.</li>
              <li>Once under review, FlipZo unlocks automatically as soon as Admin / KYC approval finishes.</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Standalone Login-style Verification Onboarding Gate (NO AppShell, NO bottom tabs,
 * NO Available toggle) — shown right after Mobile OTP / Signup until all KYC passes.
 */
export function PreAppVerificationGatePage() {
  const { user, logout } = useAuth();

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-gradient-to-b from-[#F9F6FF] via-[#FDFBFF] to-[#F3EEFF] pb-14">
      <header className="sticky top-0 z-20 bg-[#F9F6FF]/85 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <FlipZoLogo />
          <div className="flex items-center gap-2">
            {user?.phone && (
              <span className="hidden rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-electric-700 shadow-sm ring-1 ring-electric-100 sm:inline-flex">
                {user.phone}
              </span>
            )}
            <button
              type="button"
              onClick={logout}
              title="Switch Account / Logout"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#EFE8FF] px-3 py-2 text-xs font-bold text-electric-700 shadow-sm hover:bg-electric-100"
            >
              <UserIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Switch Account</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl px-4 pt-2">
        <VerificationCenterPage />
      </main>
    </div>
  );
}

export function SettingsPage() {
  const { user, setUser, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const isStaff = user?.role === 'ADMIN' || user?.role === 'SUPPORT';

  const { data: sessionsData, refetch: refetchSessions } = useQuery({
    queryKey: ['sessions'],
    enabled: isStaff,
    queryFn: async () => {
      const res = await api.get('/auth/sessions');
      return res.data.data.sessions as Array<{
        _id: string;
        userAgent: string;
        ipAddress: string;
        createdAt: string;
      }>;
    },
  });

  const { data: blockedData, refetch: refetchBlocked } = useQuery({
    queryKey: ['blocked-users'],
    queryFn: async () => {
      const res = await api.get('/users/blocked');
      return res.data.data.blockedUsers as Array<{ id: string; name: string }>;
    },
  });

  const togglePref = async (key: 'push' | 'email' | 'nearbyAlerts' | 'chatAlerts') => {
    if (!user) return;
    const updated = {
      ...user.notificationPreferences,
      [key]: !user.notificationPreferences[key],
    };
    const res = await api.patch('/profile', { notificationPreferences: updated });
    setUser(res.data.data.user);
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setMsg('Password changed successfully.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-extrabold text-navy-900">Settings & Security</h1>

      {/* Notification Preferences */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-navy-900">Notification Preferences</h2>
          {canUseBrowserNotifications() && typeof Notification !== 'undefined' && (
            <button
              type="button"
              onClick={async () => {
                const perm = await requestBrowserNotificationPermission();
                setMsg(
                  perm === 'granted'
                    ? 'Desktop & mobile browser alerts enabled!'
                    : 'Browser notification permission was not granted.'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-electric-50 px-3 py-1.5 text-xs font-bold text-electric-700 hover:bg-electric-100"
            >
              <Bell className="h-3.5 w-3.5" />
              {Notification.permission === 'granted'
                ? 'Browser Alerts Active'
                : 'Allow Browser Popups'}
            </button>
          )}
        </div>
        <div className="mt-4 space-y-3">
          {(
            [
              ['nearbyAlerts', 'Nearby compatible request alerts'],
              ['chatAlerts', 'In-app chat message alerts'],
              ['push', 'Browser push notifications (when enabled)'],
              ['email', 'Email notifications'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-100 p-3"
            >
              <span className="text-sm font-medium text-navy-900">{label}</span>
              <input
                type="checkbox"
                checked={Boolean(user?.notificationPreferences[key])}
                onChange={() => togglePref(key)}
                className="h-4 w-4 accent-electric-600"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Password Change */}
      <form
        onSubmit={handlePasswordChange}
        className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-soft"
      >
        <h2 className="flex items-center gap-2 text-base font-bold text-navy-900">
          <KeyRound className="h-4 w-4 text-electric-600" />
          Change Password
        </h2>
        {msg && <p className="rounded-xl bg-fresh-50 p-2.5 text-xs text-fresh-600">{msg}</p>}
        {err && <p className="rounded-xl bg-rose-50 p-2.5 text-xs text-rose-700">{err}</p>}
        <input
          type="password"
          required
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          placeholder="Current password"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
        />
        <input
          type="password"
          required
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="New password (8+ chars, A-Z & 0-9)"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
        />
        <button
          type="submit"
          className="w-full rounded-xl bg-electric-600 px-4 py-2.5 text-xs font-bold text-white sm:w-auto"
        >
          Update Password
        </button>
      </form>

      {/* Account Security (detailed IP & multi-session table is visible only to Admin/Support) */}
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-navy-900">
              {isStaff ? 'Active Sessions (Admin)' : 'Device & Account Security'}
            </h2>
            {!isStaff && (
              <p className="mt-0.5 text-xs text-slate-500">
                Stay signed in on this device, or remotely log out everywhere if you lose your phone.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={async () => {
              await api.post('/auth/logout-all');
              logout();
            }}
            className="rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-100"
          >
            Sign out all devices
          </button>
        </div>

        {isStaff && (
          <div className="mt-3 space-y-2.5">
            {(sessionsData || []).map((s) => {
              const ua = s.userAgent || '';
              const isMobile = /Android|iPhone|iPad|iPod|Expo|okhttp/i.test(ua);
              const deviceLabel = /Android/i.test(ua)
                ? `Android Phone · ${/EdgA/i.test(ua) ? 'Edge' : /Chrome/i.test(ua) ? 'Chrome / FlipZo App' : 'Mobile'}`
                : /iPhone|iPad|iPod/i.test(ua)
                  ? 'iPhone / iPad · Safari App'
                  : /Expo|okhttp|CFNetwork/i.test(ua)
                    ? 'FlipZo Mobile App'
                    : /Windows/i.test(ua)
                      ? `Windows PC · ${/Edg/i.test(ua) ? 'Edge' : /Chrome/i.test(ua) ? 'Chrome' : /Firefox/i.test(ua) ? 'Firefox' : 'Browser'}`
                      : /Mac OS X|Macintosh/i.test(ua)
                        ? 'Mac · Browser'
                        : 'FlipZo Web Session';
              const cleanIp = s.ipAddress === '::1' || s.ipAddress === '127.0.0.1' ? 'Localhost' : s.ipAddress;
              const DeviceIcon = isMobile ? Smartphone : Monitor;

              return (
                <div
                  key={s._id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50/90 p-3 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-electric-600 shadow-sm">
                      <DeviceIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-navy-900">{deviceLabel}</p>
                      <p className="truncate text-[11px] text-slate-500">
                        {cleanIp} · {formatRelativeTime(s.createdAt)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.delete(`/auth/sessions/${s._id}`);
                      refetchSessions();
                    }}
                    className="shrink-0 rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-600 transition hover:bg-rose-50"
                  >
                    Revoke
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Blocked Users */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <h2 className="text-base font-bold text-navy-900">Blocked Users</h2>
        {(blockedData || []).length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">You have not blocked any users.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {blockedData!.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-navy-900">{b.name}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await api.delete(`/users/${b.id}/block`);
                    refetchBlocked();
                  }}
                  className="font-bold text-electric-600"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SupportPage() {
  const { data: reports } = useQuery({
    queryKey: ['my-reports'],
    queryFn: async () => {
      const res = await api.get('/reports/mine');
      return res.data.data.reports as Array<{
        _id: string;
        reason: string;
        description: string;
        status: string;
        createdAt: string;
      }>;
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-soft">
        <div className="flex items-center gap-2.5">
          <HelpCircle className="h-6 w-6 text-electric-600" />
          <h1 className="text-2xl font-extrabold text-navy-900">Help & Safety Support</h1>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Need assistance with an exchange, suspicious user, or verification review? Review our
          safety guidelines or track your submitted reports below.
        </p>
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-xs text-slate-600">
          <li>Always verify UPI credit in your official bank/UPI app before leaving.</li>
          <li>Never share UPI PINs, OTPs, or banking passwords.</li>
          <li>Use the Dispute button inside any Match Room to create an audited ticket.</li>
        </ul>
      </div>

      <FlipZoAiConcierge initialMode="CALL" />

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-soft">
        <h2 className="text-base font-bold text-navy-900">Your Safety Reports</h2>
        {!reports || reports.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No reports submitted.</p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {reports.map((r) => (
              <div key={r._id} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between font-bold text-navy-900">
                  <span>{r.reason}</span>
                  <span className="text-electric-600">{r.status}</span>
                </div>
                <p className="mt-1 text-slate-600">{r.description}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
