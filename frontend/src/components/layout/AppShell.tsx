import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bot,
  Compass,
  Download,
  HelpCircle,
  History,
  Home,
  Inbox,
  LogOut,
  MapPin,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  User,
  Zap,
} from 'lucide-react';
import { DownloadAppModal } from '../ui/DownloadAppModal';
import { FlipZoLogo } from '../ui/FlipZoLogo';
import { ProgressiveKycModal } from '../ProgressiveKycModal';
import { RapidoBroadcastModal } from '../rapido/RapidoBroadcastModal';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { ANDROID_APK_URL, isIosDevice, usePwaInstall } from '../../hooks/usePwaInstall';
import { api } from '../../lib/api';
import {
  detectBrowserPosition,
  getUserProfileLocation,
  readSavedLocation,
  reverseGeocodeArea,
  saveVerifiedLocation,
} from '../../lib/location';
import { showBrowserAlertIfBackground } from '../../lib/notifications';

interface LiveBanner {
  id: string;
  title: string;
  body: string;
  to?: string;
}

export function AppShell() {
  const { user, logout, setUser } = useAuth();
  const { socket, connected } = useSocket();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [banner, setBanner] = useState<LiveBanner | null>(null);
  const [togglingAvail, setTogglingAvail] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const { canPromptInstall, isInstalled, triggerInstall } = usePwaInstall();

  const { data: notifData } = useQuery({
    queryKey: ['notifications-unread'],
    queryFn: async () => {
      const res = await api.get('/notifications?limit=1');
      return res.data.data as { unreadCount: number };
    },
    refetchInterval: 45000,
  });

  useEffect(() => {
    if (!socket) return;

    const handleNotification = (payload: {
      id: string;
      title: string;
      body: string;
      data?: Record<string, unknown>;
    }) => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });

      let to = '/app/notifications';
      if (payload.data?.matchId) {
        to = `/app/match/${String(payload.data.matchId)}`;
      }
      setBanner({ id: payload.id, title: payload.title, body: payload.body, to });
      showBrowserAlertIfBackground(payload.title, payload.body);
    };

    const handleMatchAccepted = (payload: { matchId: string }) => {
      queryClient.invalidateQueries({ queryKey: ['active-request'] });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      const title = 'Match Accepted!';
      const body = 'Tap to open coordination chat and plan a safe public meetup.';
      setBanner({
        id: `acc-${payload.matchId}`,
        title,
        body,
        to: `/app/match/${payload.matchId}`,
      });
      showBrowserAlertIfBackground(title, body);
    };

    const handleMatchInvitation = () => {
      queryClient.invalidateQueries({ queryKey: ['invitations'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };

    socket.on('notification:new', handleNotification);
    socket.on('match:accepted', handleMatchAccepted);
    socket.on('match:invitation', handleMatchInvitation);

    return () => {
      socket.off('notification:new', handleNotification);
      socket.off('match:accepted', handleMatchAccepted);
      socket.off('match:invitation', handleMatchInvitation);
    };
  }, [socket, queryClient]);

  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 7000);
    return () => clearTimeout(t);
  }, [banner]);

  // Rapido-style GPS location heartbeat while user is Available (never overwrites accurate pin with coarse IP)
  useEffect(() => {
    if (!user?.isAvailable) return;

    const pushFallbackLocation = async () => {
      const saved = readSavedLocation();
      if (saved) {
        socket?.emit('location:update', {
          latitude: saved.lat,
          longitude: saved.lng,
          areaLabel: saved.areaLabel || user.preferredMeetupArea || 'Saved Area',
        });
        await api
          .post('/users/location', {
            latitude: saved.lat,
            longitude: saved.lng,
            areaLabel: saved.areaLabel || user.preferredMeetupArea || 'Saved Area',
          })
          .catch(() => undefined);
        return;
      }
      const profileLoc = getUserProfileLocation(user);
      if (profileLoc) {
        socket?.emit('location:update', {
          latitude: profileLoc.lat,
          longitude: profileLoc.lng,
          areaLabel: profileLoc.areaLabel,
        });
        await api
          .post('/users/location', {
            latitude: profileLoc.lat,
            longitude: profileLoc.lng,
            areaLabel: profileLoc.areaLabel,
          })
          .catch(() => undefined);
        return;
      }
      try {
        const approx = await api.get('/maps/current-approx');
        const d = approx.data?.data;
        if (typeof d?.latitude === 'number' && typeof d?.longitude === 'number') {
          await api.post('/users/location', {
            latitude: d.latitude,
            longitude: d.longitude,
            areaLabel: d.areaLabel || user.preferredMeetupArea || 'Approx Area',
          });
        }
      } catch {
        // Ignore approx fallback failures cleanly
      }
    };

    const pushLocation = async () => {
      const pos = await detectBrowserPosition();
      if (!pos.ok) {
        await pushFallbackLocation();
        return;
      }
      const saved = readSavedLocation();
      const hasBetterPin =
        pos.accuracy > 3500 &&
        Boolean(
          saved &&
            (saved.source === 'manual' || (typeof saved.accuracy === 'number' && saved.accuracy <= 2500))
        );
      if (hasBetterPin) {
        await pushFallbackLocation();
        return;
      }
      const label =
        saved?.areaLabel ||
        (await reverseGeocodeArea(pos.lat, pos.lng, user.preferredMeetupArea || 'Live GPS Area'));
      saveVerifiedLocation({
        lat: pos.lat,
        lng: pos.lng,
        areaLabel: label,
        accuracy: pos.accuracy,
        source: 'gps',
      });
      socket?.emit('location:update', {
        latitude: pos.lat,
        longitude: pos.lng,
        areaLabel: label,
      });
      await api
        .post('/users/location', {
          latitude: pos.lat,
          longitude: pos.lng,
          areaLabel: label,
        })
        .catch(() => undefined);
    };

    void pushLocation();
    const interval = setInterval(() => void pushLocation(), 15000);
    return () => clearInterval(interval);
  }, [user, socket]);

  const toggleAvailability = async () => {
    if (!user || togglingAvail) return;
    setTogglingAvail(true);
    try {
      const res = await api.patch('/profile', { isAvailable: !user.isAvailable });
      setUser(res.data.data.user);
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } finally {
      setTogglingAvail(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const unreadCount = notifData?.unreadCount ?? 0;
  const isStaff = user?.role === 'ADMIN' || user?.role === 'SUPPORT';

  const sidebarItems = [
    { to: '/app', label: 'Dashboard', icon: Home, end: true },
    { to: '/app/create', label: 'Find Nearby', icon: Search },
    { to: '/app/map', label: 'Nearby Map', icon: MapPin },
    { to: '/app/requests', label: 'Incoming Requests', icon: Inbox },
    { to: '/app/active-match', label: 'Active Match', icon: Zap },
    { to: '/app/ai-concierge', label: 'AI Call & Chat', icon: Bot },
    { to: '/app/history', label: 'Exchange History', icon: History },
    { to: '/app/notifications', label: 'Notifications', icon: Bell, badge: unreadCount },
    { to: '/app/verification', label: 'Verification', icon: ShieldCheck },
    { to: '/app/profile', label: 'Profile', icon: User },
    { to: '/app/settings', label: 'Settings', icon: Settings },
    { to: '/app/support', label: 'Help & Support', icon: HelpCircle },
  ];

  const mobileTabs = [
    { to: '/app', label: 'Home', icon: Home, end: true },
    { to: '/app/requests', label: 'Inbox', icon: Inbox },
    { to: '/app/create', label: 'Find', icon: Compass, primary: true },
    { to: '/app/active-match', label: 'Match', icon: Zap },
    { to: '/app/profile', label: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen overflow-x-clip bg-slate-50 text-navy-900">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-100 px-5">
          <Link to="/app" className="flex items-center">
            <FlipZoLogo size="md" />
          </Link>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {sidebarItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-electric-50 text-electric-700 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-navy-900'
                }`
              }
            >
              <span className="flex items-center gap-3">
                <item.icon className="h-4 w-4" />
                {item.label}
              </span>
              {item.badge ? (
                <span className="rounded-full bg-electric-600 px-2 py-0.5 text-[11px] font-bold text-white">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              ) : null}
            </NavLink>
          ))}

          {isStaff && (
            <div className="pt-3 mt-3 border-t border-slate-100">
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                    isActive
                      ? 'bg-navy-900 text-white'
                      : 'bg-slate-100 text-navy-900 hover:bg-slate-200'
                  }`
                }
              >
                <Shield className="h-4 w-4" />
                Admin Console
              </NavLink>
            </div>
          )}
        </nav>

        <div className="border-t border-slate-100 p-3">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3 lg:hidden">
            <Link to="/app" className="flex items-center">
              <FlipZoLogo size="sm" />
            </Link>
          </div>

          <div className="hidden items-center gap-2 text-xs font-medium text-slate-500 lg:flex">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? 'bg-fresh-500' : 'bg-amber-400'
              }`}
            />
            <span>{connected ? 'Live matching connected' : 'Reconnecting live channel...'}</span>
          </div>

          <div className="flex items-center gap-2">
            {!isInstalled && (
              <button
                type="button"
                onClick={async () => {
                  if ((!ANDROID_APK_URL || isIosDevice()) && canPromptInstall) {
                    const out = await triggerInstall();
                    if (out === 'accepted') return;
                  }
                  setInstallModalOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-navy-900 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm hover:bg-slate-800"
              >
                <Download className="h-3 w-3" />
                Install App
              </button>
            )}

            <button
              type="button"
              onClick={toggleAvailability}
              disabled={togglingAvail}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                user?.isAvailable
                  ? 'bg-fresh-50 text-fresh-600 ring-1 ring-fresh-500/30'
                  : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  user?.isAvailable ? 'bg-fresh-500' : 'bg-slate-400'
                }`}
              />
              {user?.isAvailable ? 'Available' : 'Offline'}
            </button>

            <Link
              to="/app/ai-concierge"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600 hover:bg-orange-100 lg:hidden"
              aria-label="FlipZo AI Call and Chat"
            >
              <Bot className="h-4 w-4" />
            </Link>

            <Link
              to="/app/requests"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Incoming requests"
            >
              <Inbox className="h-4 w-4" />
            </Link>

            <Link
              to="/app/notifications"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-electric-600 px-1 text-[10px] font-bold text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>

            {isStaff && (
              <Link
                to="/admin"
                className="inline-flex h-9 items-center gap-1 rounded-xl bg-navy-900 px-2.5 text-xs font-semibold text-white lg:hidden"
              >
                <Shield className="h-3.5 w-3.5" />
                Admin
              </Link>
            )}
          </div>
        </header>

        {/* Live Real-time Toast Banner */}
        {banner && (
          <div className="fixed right-4 top-20 z-50 max-w-sm rounded-2xl border border-electric-200 bg-white p-4 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-navy-900">{banner.title}</p>
                <p className="mt-0.5 text-xs text-slate-600">{banner.body}</p>
                {banner.to && (
                  <Link
                    to={banner.to}
                    onClick={() => setBanner(null)}
                    className="mt-2 inline-block text-xs font-semibold text-electric-600 hover:underline"
                  >
                    View now →
                  </Link>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-xs font-semibold text-slate-400 hover:text-slate-600"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4 pb-24 sm:px-6 lg:py-7 lg:pb-10">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <RapidoBroadcastModal />
      <ProgressiveKycModal />
      <DownloadAppModal open={installModalOpen} onClose={() => setInstallModalOpen(false)} />
      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-electric-100/90 bg-white/95 shadow-[0_-8px_30px_-6px_rgba(109,40,217,0.1)] backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 items-center px-2 pt-1.5">
          {mobileTabs
            .filter((tab) => !tab.primary)
            .map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  `relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-bold transition active:scale-95 ${
                    isActive ? 'text-electric-600' : 'text-slate-400 hover:text-navy-900'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute top-0 h-0.5 w-7 rounded-full bg-gradient-to-r from-[#6D28D9] to-[#8B5CF6]" />
                    )}
                    <tab.icon className="h-5 w-5" />
                    <span>{tab.label}</span>
                  </>
                )}
              </NavLink>
            ))}
        </div>
      </nav>
    </div>
  );
}
