import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  Bot,
  Camera,
  CheckCircle2,
  ChevronRight,
  HelpCircle,
  History,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Settings,
  Shield,
  ShieldCheck,
  Star,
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
        <div className="mt-6 divide-y divide-electric-100/70 rounded-2xl border border-electric-100 bg-[#FAF8FF]/60 text-left">
          <Link
            to="/app/verification"
            className="flex items-center justify-between px-4 py-3.5 text-sm font-bold text-navy-900 transition hover:bg-electric-50/70"
          >
            <span className="flex items-center gap-3">
              <ShieldCheck className="h-4 w-4 text-electric-600" />
              Verification
            </span>
            <span className="flex items-center gap-1.5 text-xs font-extrabold text-fresh-600">
              {user.verificationStatus.level === 'UNVERIFIED' ? 'Verify Now' : '✓ Verified'}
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
            { to: '/app/settings', label: 'Settings & Active Sessions', icon: Settings },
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
  const [docFile, setDocFile] = useState<File | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [selfiePreview, setSelfiePreview] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [kycBusy, setKycBusy] = useState(false);
  const [kycErr, setKycErr] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [feedback, setFeedback] = useState('');
  const [err, setErr] = useState('');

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

  const { data, isLoading, isError, error, refetch } = useQuery({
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
        void refreshUser();
      }
      return payload;
    },
    refetchInterval: user?.verificationStatus?.identityVerified ? false : 10_000,
  });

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

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOpen(false);
  };

  const openLiveCamera = async () => {
    setErr('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErr('Live camera stream requires HTTPS on mobile; use Capture Selfie Photo button below.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setErr('Camera permission denied or HTTP mode on phone — use Upload / Camera Photo button below.');
    }
  };

  const captureLiveSelfie = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `live-selfie-${Date.now()}.jpg`, { type: 'image/jpeg' });
        setSelfieFile(file);
        setSelfiePreview(URL.createObjectURL(blob));
        stopCamera();
      },
      'image/jpeg',
      0.88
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
    setErr('');
    setKycErr('');
    const cleanFullName = fullName.trim();
    if (cleanFullName.length < 3 || !/^[A-Za-z][A-Za-z\s.]{2,99}$/.test(cleanFullName)) {
      const msg = 'Name galat hai — Aadhaar card par likha apna poora naam daalein.';
      setKycErr(msg);
      setErr(msg);
      return;
    }
    if (!docFile) {
      const msg = 'Please upload your Aadhaar or PAN Card photo.';
      setKycErr(msg);
      setErr(msg);
      return;
    }
    if (!selfieFile) {
      const msg = 'Please capture your live camera selfie before submitting.';
      setKycErr(msg);
      setErr(msg);
      return;
    }
    setKycBusy(true);
    try {
      const form = new FormData();
      form.append('fullName', cleanFullName);
      form.append('aadhaarNumber', aadhaarNumber.replace(/\D/g, ''));
      form.append('panNumber', panNumber.trim().toUpperCase());
      form.append('consentAccepted', String(consentAccepted));
      form.append('document', docFile);
      form.append('selfie', selfieFile);
      const res = await api.post('/verification/full-kyc', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFeedback(res.data.data.message);
      setAadhaarNumber('');
      setPanNumber('');
      setDocFile(null);
      setSelfieFile(null);
      await refreshUser();
      await refetch();
    } catch (error) {
      const msg = getApiErrorMessage(error);
      setKycErr(msg);
      setErr(msg);
    } finally {
      setKycBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-electric-200 bg-gradient-to-r from-navy-900 to-electric-900 p-5 text-white shadow-soft">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-electric-200">
            <Lock className="h-3.5 w-3.5" /> Verified &amp; Protected Account
          </p>
          <h1 className="mt-1 text-2xl font-extrabold">Complete Your Verification</h1>
          <p className="mt-1 text-xs text-slate-300">
            Complete Mobile, Email, Aadhaar + PAN &amp; Live Selfie to start safe exchanges.
          </p>
        </div>
        <VerificationBadge status={status} />
      </div>

      {allChecksComplete && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-fresh-200 bg-fresh-50 p-4">
          <div className="flex items-center gap-2.5 text-sm font-bold text-fresh-700">
            <ShieldCheck className="h-5 w-5" />
            <span>All 3 verification checks completed! Your FlipZo account is unlocked.</span>
          </div>
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 rounded-2xl bg-fresh-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-fresh-700"
          >
            Enter FlipZo App <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {feedback && (
        <div className="rounded-2xl bg-fresh-50 p-3.5 text-xs font-semibold text-fresh-600">
          {feedback}
        </div>
      )}
      {err && (
        <div className="rounded-2xl bg-rose-50 p-3.5 text-xs font-semibold text-rose-700">
          {err}
        </div>
      )}

      {/* Step 1: Mobile OTP */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-navy-900">1. Mobile Number Verification</h2>
          {status.phoneVerified ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <CheckCircle2 className="h-4 w-4" /> Verified ({user?.phone})
            </span>
          ) : (
            <button
              type="button"
              disabled={phoneSending || phoneCooldown > 0}
              onClick={sendOtp}
              className="rounded-xl bg-electric-600 px-3.5 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-55"
            >
              {phoneSending
                ? 'Sending...'
                : phoneCooldown > 0
                  ? `Resend in 00:${String(phoneCooldown).padStart(2, '0')}`
                  : phoneSentMsg
                    ? 'Resend OTP'
                    : 'Send Mobile OTP'}
            </button>
          )}
        </div>
        {!status.phoneVerified && (
          <form onSubmit={verifyOtp} className="mt-3 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                value={phoneOtp}
                onChange={(e) => setPhoneOtp(e.target.value)}
                placeholder="6-digit Mobile OTP"
                maxLength={6}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
              >
                Verify Mobile OTP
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

      {/* Step 2: Gmail / Email 6-Digit OTP */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-navy-900">2. Email Verification</h2>
          {status.emailVerified ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <CheckCircle2 className="h-4 w-4" /> Verified ({user?.email})
            </span>
          ) : (
            <button
              type="button"
              disabled={emailSending || emailCooldown > 0}
              onClick={sendEmailCode}
              className="rounded-xl bg-electric-600 px-3.5 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-55"
            >
              {emailSending
                ? 'Sending...'
                : emailCooldown > 0
                  ? `Resend in 00:${String(emailCooldown).padStart(2, '0')}`
                  : emailSentMsg
                    ? 'Resend OTP'
                    : 'Send Gmail OTP'}
            </button>
          )}
        </div>
        {!status.emailVerified && (
          <form onSubmit={verifyEmailCode} className="mt-3 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="yourname@gmail.com"
                className="min-w-[220px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                value={emailToken}
                onChange={(e) => setEmailToken(e.target.value)}
                placeholder="6-digit Gmail OTP"
                maxLength={6}
                className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
              >
                Verify Gmail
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

      {/* Step 3: Full Encrypted KYC (Aadhaar + PAN + Doc + Live Selfie) */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-navy-900">
              3. Identity &amp; Live Selfie Verification
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Verify your Aadhaar, PAN, ID card photo &amp; live selfie to keep FlipZo safe.
            </p>
          </div>
          {status.identityVerified ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <ShieldCheck className="h-4 w-4" /> Verified
            </span>
          ) : pendingKycSubmission ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
              Under Review
            </span>
          ) : null}
        </div>

        {!status.identityVerified && pendingKycSubmission && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <p className="font-bold">Verification Under Review</p>
            <p className="mt-1">
              Your Aadhaar, PAN &amp; live selfie have been submitted. You will be notified once verification is complete.
            </p>
          </div>
        )}

        {rejectedKycSubmission && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <p className="font-bold">Previous submission could not be verified</p>
            <p className="mt-0.5">
              Please re-submit with clear Aadhaar/PAN details and a matching live selfie.
            </p>
          </div>
        )}

        {!status.identityVerified && !pendingKycSubmission && (
          <form onSubmit={submitFullKyc} className="mt-4 space-y-3.5">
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

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3">
                <p className="text-xs font-bold text-navy-900">Aadhaar / PAN Card Photo</p>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                  className="mt-2 block w-full text-xs text-slate-600"
                />
                {docFile && (
                  <p className="mt-1 text-[11px] font-semibold text-fresh-600">
                    Selected: {docFile.name}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-dashed border-electric-300 bg-electric-50/40 p-3">
                <p className="text-xs font-bold text-navy-900">Live Camera Selfie</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={openLiveCamera}
                    className="inline-flex items-center gap-1 rounded-xl bg-electric-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Camera className="h-3.5 w-3.5" /> Open Live Camera
                  </button>
                  <label className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">
                    Or Capture Photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setSelfieFile(f);
                        if (f) setSelfiePreview(URL.createObjectURL(f));
                      }}
                    />
                  </label>
                </div>
                {selfiePreview && (
                  <img
                    src={selfiePreview}
                    alt="Live Selfie Preview"
                    className="mt-2 h-20 w-20 rounded-xl object-cover ring-2 ring-fresh-500"
                  />
                )}
              </div>
            </div>

            {cameraOpen && (
              <div className="rounded-2xl border border-slate-200 bg-slate-900 p-3 text-white">
                <video ref={videoRef} autoPlay playsInline muted className="max-h-56 w-full rounded-xl object-cover" />
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={captureLiveSelfie}
                    className="rounded-xl bg-fresh-600 px-4 py-2 text-xs font-bold text-white"
                  >
                    Capture Live Selfie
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
    <div className="relative min-h-screen overflow-x-hidden bg-gradient-to-b from-[#FAF8FF] via-white to-electric-50/60 pb-14">
      <header className="sticky top-0 z-20 border-b border-electric-100/80 bg-white/90 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <FlipZoLogo />
          <div className="flex items-center gap-2.5">
            {user?.phone && (
              <span className="hidden rounded-full bg-electric-50 px-3 py-1 text-xs font-bold text-electric-700 sm:inline-flex">
                {user.phone}
              </span>
            )}
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-navy-900 shadow-sm hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5 text-rose-600" /> Switch Account
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-6">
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

  const { data: sessionsData, refetch: refetchSessions } = useQuery({
    queryKey: ['sessions'],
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
          placeholder="New password (min 8 chars, 1 uppercase, 1 number)"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
        />
        <button
          type="submit"
          className="rounded-xl bg-electric-600 px-4 py-2 text-xs font-bold text-white"
        >
          Update Password
        </button>
      </form>

      {/* Active Sessions */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-navy-900">Active Sessions</h2>
          <button
            type="button"
            onClick={async () => {
              await api.post('/auth/logout-all');
              logout();
            }}
            className="text-xs font-bold text-rose-600 hover:underline"
          >
            Sign out all devices
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {(sessionsData || []).map((s) => (
            <div
              key={s._id}
              className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
            >
              <div>
                <p className="font-semibold text-navy-900 truncate max-w-xs sm:max-w-md">
                  {s.userAgent}
                </p>
                <p className="text-slate-500">
                  IP: {s.ipAddress} · {formatRelativeTime(s.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await api.delete(`/auth/sessions/${s._id}`);
                  refetchSessions();
                }}
                className="font-bold text-rose-600"
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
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
