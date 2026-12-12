import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bot,
  Camera,
  CheckCircle2,
  ChevronRight,
  HelpCircle,
  History,
  Inbox,
  KeyRound,
  LogOut,
  MapPin,
  Settings,
  Shield,
  ShieldCheck,
  Star,
  User as UserIcon,
} from 'lucide-react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';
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
  const { refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [phoneOtp, setPhoneOtp] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [emailToken, setEmailToken] = useState('');
  const [devEmailHint, setDevEmailHint] = useState('');
  const [docType, setDocType] = useState('AADHAAR_MASKED');
  const [docLast4, setDocLast4] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState('');
  const [err, setErr] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['verification-status'],
    queryFn: async () => {
      const res = await api.get('/verification/status');
      return res.data.data as {
        verificationStatus: {
          emailVerified: boolean;
          phoneVerified: boolean;
          identityVerified: boolean;
          level: 'UNVERIFIED' | 'BASIC' | 'VERIFIED';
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
    },
  });

  if (isLoading) return <LoadingSkeleton rows={3} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const status = data!.verificationStatus;

  const sendOtp = async () => {
    setErr('');
    const res = await api.post('/verification/phone/send');
    setFeedback(res.data.data.message);
    if (res.data.data.devOtp) setDevOtpHint(res.data.data.devOtp);
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await api.post('/verification/phone/verify', { otp: phoneOtp });
      setFeedback('Mobile number verified!');
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['verification-status'] });
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  const sendEmailCode = async () => {
    setErr('');
    const res = await api.post('/verification/email/send');
    setFeedback(res.data.data.message);
    if (res.data.data.devEmailToken) setDevEmailHint(res.data.data.devEmailToken);
  };

  const verifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await api.post('/verification/email/verify', { token: emailToken });
      setFeedback('Email verified!');
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['verification-status'] });
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  const submitKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const form = new FormData();
      form.append('documentType', docType);
      form.append('documentLast4', docLast4);
      if (docFile) form.append('document', docFile);
      const res = await api.post('/verification/identity', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setFeedback(res.data.data.message);
      setDocLast4('');
      setDocFile(null);
      refetch();
    } catch (error) {
      setErr(getApiErrorMessage(error));
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Verification Center</h1>
          <p className="mt-1 text-xs text-slate-600">
            Verification badges only update after completing genuine verification checks.
          </p>
        </div>
        <VerificationBadge status={status} />
      </div>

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

      {/* Mobile OTP */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-navy-900">1. Mobile Number Verification</h2>
          {status.phoneVerified ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <CheckCircle2 className="h-4 w-4" /> Verified
            </span>
          ) : (
            <button
              type="button"
              onClick={sendOtp}
              className="rounded-xl bg-electric-600 px-3.5 py-1.5 text-xs font-bold text-white"
            >
              Send OTP
            </button>
          )}
        </div>
        {!status.phoneVerified && (
          <form onSubmit={verifyOtp} className="mt-3 flex flex-wrap gap-2">
            <input
              value={phoneOtp}
              onChange={(e) => setPhoneOtp(e.target.value)}
              placeholder="6-digit OTP"
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
            >
              Verify OTP
            </button>
            {devOtpHint && (
              <span className="self-center text-xs font-semibold text-electric-700">
                Local Dev OTP: {devOtpHint}
              </span>
            )}
          </form>
        )}
      </div>

      {/* Email Verification */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-navy-900">2. Email Verification</h2>
          {status.emailVerified ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <CheckCircle2 className="h-4 w-4" /> Verified
            </span>
          ) : (
            <button
              type="button"
              onClick={sendEmailCode}
              className="rounded-xl bg-electric-600 px-3.5 py-1.5 text-xs font-bold text-white"
            >
              Send Code
            </button>
          )}
        </div>
        {!status.emailVerified && (
          <form onSubmit={verifyEmailCode} className="mt-3 flex flex-wrap gap-2">
            <input
              value={emailToken}
              onChange={(e) => setEmailToken(e.target.value)}
              placeholder="Verification token"
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
            >
              Verify Email
            </button>
            {devEmailHint && (
              <span className="self-center text-xs font-semibold text-electric-700">
                Dev Token: {devEmailHint}
              </span>
            )}
          </form>
        )}
      </div>

      {/* Identity KYC */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-navy-900">3. Identity Verification (KYC)</h2>
          {status.identityVerified && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-fresh-600">
              <ShieldCheck className="h-4 w-4" /> Approved
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Documents are reviewed privately by compliance staff and never shown to other users.
        </p>

        {!status.identityVerified && (
          <form onSubmit={submitKyc} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="AADHAAR_MASKED">Masked Aadhaar</option>
                <option value="PAN">PAN Card</option>
                <option value="DRIVING_LICENSE">Driving License</option>
                <option value="PASSPORT">Passport</option>
                <option value="VOTER_ID">Voter ID</option>
              </select>
              <input
                required
                maxLength={4}
                minLength={4}
                value={docLast4}
                onChange={(e) => setDocLast4(e.target.value)}
                placeholder="Last 4 characters (e.g. 4821)"
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600"
            />
            <button
              type="submit"
              className="rounded-xl bg-electric-600 px-5 py-2.5 text-xs font-bold text-white"
            >
              Submit for Review
            </button>
          </form>
        )}

        {data!.submissions.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
            <p className="text-xs font-bold text-slate-500">Submission History</p>
            {data!.submissions.map((s) => (
              <div
                key={s._id}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <span>
                  {s.type} {s.documentType ? `(${s.documentType})` : ''} ·{' '}
                  {formatRelativeTime(s.createdAt)}
                </span>
                <span className="font-bold text-navy-900">{s.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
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
