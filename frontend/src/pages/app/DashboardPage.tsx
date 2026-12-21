import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bell,
  Bot,
  Compass,
  History,
  Inbox,
  MapPin,
  PhoneCall,
  ShieldCheck,
  Star,
  Zap,
} from 'lucide-react';
import {
  DirectionBadge,
  ErrorState,
  LoadingSkeleton,
  VerificationBadge,
} from '../../components/ui/StateViews';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatRelativeTime, formatTimeRemaining } from '../../lib/format';
import { detectBrowserPosition, reverseGeocodeArea, saveVerifiedLocation } from '../../lib/location';
import { ExchangeHistoryItem, PublicUser } from '../../types';

interface DashboardResponse {
  user: ReturnType<typeof useAuth>['user'];
  activeRequest: {
    id: string;
    direction: 'CASH_TO_UPI' | 'UPI_TO_CASH';
    amount: number;
    searchRadiusKm: number;
    areaLabel: string;
    status: string;
    expiresAt: string;
  } | null;
  nearbyEligibleCount: number;
  incomingInvitationsCount: number;
  activeMatchesCount: number;
  activeMatches: Array<{
    id: string;
    agreedAmount: number;
    direction: 'CASH_TO_UPI' | 'UPI_TO_CASH';
    distanceKm: number;
    status: string;
    counterparty: PublicUser;
  }>;
  recentExchanges: ExchangeHistoryItem[];
  unreadNotificationsCount: number;
}

export function DashboardPage() {
  const { user, setUser } = useAuth();
  const { socket } = useSocket();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [quickDir, setQuickDir] = useState<'CASH_TO_UPI' | 'UPI_TO_CASH'>('CASH_TO_UPI');
  const [quickAmount, setQuickAmount] = useState(1000);

  // Auto-sync live GPS whenever user opens FlipZo Web/PWA Dashboard
  useEffect(() => {
    let active = true;
    void (async () => {
      const pos = await detectBrowserPosition();
      if (!active || !pos.ok) return;
      const areaLabel = await reverseGeocodeArea(pos.lat, pos.lng, 'Live GPS Area');
      if (!active) return;
      saveVerifiedLocation({
        lat: pos.lat,
        lng: pos.lng,
        areaLabel,
        accuracy: pos.accuracy,
        source: 'gps',
      });
      socket?.emit('location:update', { latitude: pos.lat, longitude: pos.lng, areaLabel });
      await api
        .post('/users/location', { latitude: pos.lat, longitude: pos.lng, areaLabel })
        .catch(() => undefined);
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    })();
    return () => {
      active = false;
    };
  }, [queryClient, socket]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => {
      const res = await api.get('/users/dashboard');
      return res.data.data as DashboardResponse;
    },
  });

  const handleToggleAvailability = async () => {
    if (!user) return;
    const res = await api.patch('/profile', { isAvailable: !user.isAvailable });
    setUser(res.data.data.user);
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(error)}
        onRetry={() => refetch()}
        isOffline={!navigator.onLine}
      />
    );
  }

  const dash = data!;

  return (
    <div className="space-y-5">
      {/* Screen 4 App Home Greeting + Purple Quick Swap Studio + Online Switch */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-3.5">
            {user?.profileImage ? (
              <img
                src={user.profileImage}
                alt={user.name}
                className="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-electric-200"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-lg font-extrabold text-white shadow-md shadow-electric-600/20">
                {user?.name?.charAt(0)?.toUpperCase() || 'F'}
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-navy-900 sm:text-xl">
                  Hi {user?.name.split(' ')[0]}! 👋
                </h1>
                {user && <VerificationBadge status={user.verificationStatus} />}
              </div>
              <p className="text-xs font-semibold text-slate-500">
                Ready to Swap? · {dash.nearbyEligibleCount} active nearby
              </p>
            </div>
          </div>
          <span className="hidden items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700 sm:inline-flex">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            {user?.reputation.score.toFixed(1)}
          </span>
        </div>

        {user &&
          user.role === 'USER' &&
          (!user.verificationStatus.phoneVerified ||
            !user.verificationStatus.emailVerified ||
            !user.verificationStatus.identityVerified) && (
            <Link
              to="/app/verification"
              className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 shadow-soft transition hover:bg-amber-100/70"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-amber-950">
                  KYC Verification Required (
                  {(user.verificationStatus.phoneVerified ? 1 : 0) +
                    (user.verificationStatus.emailVerified ? 1 : 0) +
                    (user.verificationStatus.identityVerified ? 1 : 0)}
                  /3 Done)
                </p>
                <p className="mt-0.5 text-[11px] font-medium leading-snug text-amber-800">
                  Submit Gmail OTP, Aadhaar, PAN &amp; Live Selfie once to activate Cash ↔ UPI matches.
                </p>
              </div>
              <span className="shrink-0 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-3 py-2 text-[11px] font-extrabold text-white shadow-sm">
                Complete KYC
              </span>
            </Link>
          )}

        {/* Exact Screen 4 Purple Quick Swap Studio Card */}
        <div className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#6D28D9] via-[#7C3AED] to-[#5B21B6] p-5 text-white shadow-card">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white">Quick Swap Studio</h2>
            <div className="flex rounded-full bg-black/20 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setQuickDir('CASH_TO_UPI')}
                className={`rounded-full px-2.5 py-1 transition ${
                  quickDir === 'CASH_TO_UPI' ? 'bg-fresh-500 text-white' : 'text-violet-100'
                }`}
              >
                Cash → UPI
              </button>
              <button
                type="button"
                onClick={() => setQuickDir('UPI_TO_CASH')}
                className={`rounded-full px-2.5 py-1 transition ${
                  quickDir === 'UPI_TO_CASH' ? 'bg-white text-electric-700' : 'text-violet-100'
                }`}
              >
                UPI → Cash
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {[
              { val: 500, label: '₹500' },
              { val: 1000, label: '₹1k' },
              { val: 2000, label: '₹2k' },
            ].map((pill) => (
              <button
                key={pill.val}
                type="button"
                onClick={() => {
                  setQuickAmount(pill.val);
                  navigate(`/app/create?direction=${quickDir}&amount=${pill.val}`);
                }}
                className={`rounded-2xl py-3 text-sm font-extrabold shadow-sm transition active:scale-95 ${
                  quickAmount === pill.val
                    ? 'bg-white text-electric-700 ring-2 ring-white/70'
                    : 'bg-white/95 text-electric-700 hover:bg-white'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setQuickAmount(5000);
                navigate(`/app/create?direction=${quickDir}&amount=5000`);
              }}
              className="flex-1 rounded-2xl bg-white/95 py-3 text-sm font-extrabold text-electric-700 shadow-sm transition hover:bg-white active:scale-95"
            >
              ₹5k
            </button>
            <div className="flex items-center rounded-2xl border border-white/25 bg-white/15 px-3 py-2 backdrop-blur-sm">
              <span className="mr-1 text-xs font-bold text-violet-200">₹</span>
              <input
                type="number"
                min={100}
                max={50000}
                value={quickAmount}
                onChange={(e) => setQuickAmount(Math.max(0, Number(e.target.value)))}
                aria-label="Quick swap amount"
                className="w-16 bg-transparent text-sm font-extrabold text-white outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                navigate(
                  `/app/create?direction=${quickDir}&amount=${Math.max(100, Math.min(50000, quickAmount || 1000))}`
                )
              }
              className="inline-flex items-center gap-1 rounded-2xl bg-fresh-500 px-4 py-3 text-xs font-extrabold text-white shadow-md transition hover:bg-fresh-600 active:scale-95"
            >
              Go <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Clean Online Toggle Strip matching Screen 4 */}
        <div className="flex items-center justify-between rounded-2xl border border-electric-100 bg-white px-4 py-3 shadow-soft">
          <span className="text-sm font-extrabold text-navy-900">
            {user?.isAvailable ? 'Online' : 'Offline'}
          </span>
          <button
            type="button"
            onClick={handleToggleAvailability}
            aria-label="Toggle availability status"
            className={`relative inline-flex h-7 w-12 items-center rounded-full transition active:scale-95 ${
              user?.isAvailable ? 'bg-fresh-500' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                user?.isAvailable ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* 4-Tile App Quick Services (Zero Duplicate Buttons) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Link
          to="/app/map"
          className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-soft transition hover:border-electric-300"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-electric-50 text-electric-600">
            <MapPin className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-navy-900">Live Map</p>
            <p className="truncate text-[11px] text-slate-500">Nearby radar</p>
          </div>
        </Link>

        <Link
          to="/app/requests"
          className="group flex items-center gap-3 rounded-2xl border border-electric-100 bg-white p-3.5 shadow-soft transition hover:border-electric-300"
        >
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-electric-50 text-electric-600">
            <Inbox className="h-5 w-5" />
            {dash.incomingInvitationsCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-electric-600 px-1 text-[10px] font-bold text-white">
                {dash.incomingInvitationsCount}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-navy-900">Incoming</p>
            <p className="truncate text-[11px] text-slate-500">
              {dash.incomingInvitationsCount} pending
            </p>
          </div>
        </Link>

        <Link
          to="/app/ai-concierge"
          className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-soft transition hover:border-fresh-400"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fresh-50 text-fresh-600">
            <PhoneCall className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-navy-900">AI Call Help</p>
            <p className="truncate text-[11px] text-slate-500">24×7 voice & chat</p>
          </div>
        </Link>

        <Link
          to="/app/notifications"
          className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-soft transition hover:border-electric-300"
        >
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-navy-900">
            <Bell className="h-5 w-5" />
            {dash.unreadNotificationsCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-electric-600 px-1 text-[10px] font-bold text-white">
                {dash.unreadNotificationsCount}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-navy-900">Alerts</p>
            <p className="truncate text-[11px] text-slate-500">
              {dash.unreadNotificationsCount} unread
            </p>
          </div>
        </Link>
      </div>

      {/* Active Exchange Request Banner */}
      {dash.activeRequest ? (
        <div className="rounded-3xl border border-electric-200 bg-electric-50/60 p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 animate-ping rounded-full bg-electric-600" />
                <span className="text-xs font-extrabold uppercase tracking-wider text-electric-700">
                  Searching Nearby ({formatTimeRemaining(dash.activeRequest.expiresAt)})
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2.5">
                <DirectionBadge direction={dash.activeRequest.direction} />
                <span className="text-xl font-extrabold text-navy-900">
                  {formatINR(dash.activeRequest.amount)}
                </span>
                <span className="text-xs font-medium text-slate-600">
                  within {dash.activeRequest.searchRadiusKm} km · {dash.activeRequest.areaLabel}
                </span>
              </div>
              <p className="mt-1 text-xs font-semibold text-fresh-600">
                {dash.nearbyEligibleCount} compatible nearby{' '}
                {dash.nearbyEligibleCount === 1 ? 'match' : 'matches'} found right now
              </p>
            </div>
            <Link
              to="/app/create"
              className="rounded-xl bg-electric-600 px-4 py-2.5 text-center text-sm font-bold text-white shadow-sm hover:bg-electric-700"
            >
              View Live Matches
            </Link>
          </div>
        </div>
      ) : null}

      {/* Trust & Verification Benefit Strip (Progressive Verify-as-You-Go) */}
      {user?.verificationStatus && !user.verificationStatus.identityVerified && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-electric-200 bg-gradient-to-r from-[#F4EEFF] to-white p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-6 w-6 shrink-0 text-electric-600" />
            <div>
              <p className="text-sm font-bold text-navy-900">
                Build your trust profile · Unlock eligible exchanges
              </p>
              <p className="text-xs text-slate-600">
                Browse &amp; search nearby users freely now. Verify Aadhaar/PAN once before accepting a match to unlock higher limits and instant future matches.
              </p>
            </div>
          </div>
          <Link
            to="/app/verification"
            className="shrink-0 rounded-xl bg-electric-600 px-4 py-2 text-center text-xs font-bold text-white shadow-sm hover:bg-electric-700"
          >
            Quick Verification
          </Link>
        </div>
      )}

      {/* Active Matches & Recent History (Compact when empty, detailed when active) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-navy-900">
              <Zap className="h-4 w-4 text-fresh-600" />
              Active Matches <span className="text-electric-700">{dash.activeMatchesCount}</span>
            </h2>
            <Link to="/app/active-match" className="text-xs font-bold text-electric-600 hover:underline">
              View All &gt;
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {dash.activeMatches.length === 0 ? (
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
                <span>No active rooms right now. Start a swap above!</span>
                <Link
                  to="/app/create"
                  className="shrink-0 font-bold text-electric-600 hover:underline"
                >
                  Match now →
                </Link>
              </div>
            ) : (
              dash.activeMatches.map((m) => (
                <Link
                  key={m.id}
                  to={`/app/match/${m.id}`}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 p-3.5 transition hover:border-electric-400"
                >
                  <div>
                    <p className="text-sm font-bold text-navy-900">{m.counterparty.name}</p>
                    <p className="text-xs text-slate-500">
                      {formatINR(m.agreedAmount)} · ~{m.distanceKm} km away
                    </p>
                  </div>
                  <span className="rounded-full bg-fresh-50 px-2.5 py-1 text-xs font-bold text-fresh-600">
                    Open Chat
                  </span>
                </Link>
              ))
            )}
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-navy-900">
              <History className="h-4 w-4 text-electric-600" />
              Recent Activity
            </h2>
            <Link to="/app/history" className="text-xs font-bold text-electric-600 hover:underline">
              View All &gt;
            </Link>
          </div>
          <div className="mt-3 space-y-2.5">
            {dash.recentExchanges.length === 0 ? (
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
                <span>Completed & audited receipts appear here.</span>
                <Link
                  to="/app/verification"
                  className="shrink-0 font-bold text-navy-900 hover:underline"
                >
                  KYC Status →
                </Link>
              </div>
            ) : (
              dash.recentExchanges.map((ex) => (
                <div
                  key={ex.id}
                  className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50/60 p-3.5"
                >
                  <div>
                    <p className="text-sm font-bold text-navy-900">
                      {formatINR(ex.agreedAmount)} · {ex.counterparty?.name || 'Peer'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {ex.exchangeCode} · {formatRelativeTime(ex.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      ex.completionStatus === 'COMPLETED'
                        ? 'bg-fresh-50 text-fresh-600'
                        : ex.completionStatus === 'DISPUTED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {ex.completionStatus}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 24x7 AI Concierge Banner */}
      <Link
        to="/app/ai-concierge"
        className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-electric-200 bg-gradient-to-r from-electric-50 via-white to-violet-50 p-4 shadow-soft transition hover:border-electric-400"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6D28D9] to-[#8B5CF6] text-white shadow-sm">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-extrabold text-navy-900">
              Can’t find cash or UPI nearby? Let FlipZo AI call & check for you
            </p>
            <p className="text-xs text-slate-600">
              24×7 voice callback & live chat across wider radii
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-sm">
          Open AI Support <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </Link>
    </div>
  );
}
