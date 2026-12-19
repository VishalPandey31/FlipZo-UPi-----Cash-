import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, MapPin, Radar, Star, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatTimeRemaining } from '../../lib/format';
import { RapidoBroadcastItem } from '../../types';
import { DirectionBadge, VerificationBadge } from '../ui/StateViews';

export function RapidoBroadcastModal() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [liveQueue, setLiveQueue] = useState<RapidoBroadcastItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { data: fetchedBroadcasts } = useQuery({
    queryKey: ['nearby-broadcasts'],
    queryFn: async () => {
      const res = await api.get('/requests/nearby-broadcasts');
      return res.data.data.broadcasts as RapidoBroadcastItem[];
    },
    enabled: Boolean(user?.isAvailable),
    refetchInterval: 4000,
  });

  useEffect(() => {
    if (!socket) return;

    const onBroadcast = (payload: RapidoBroadcastItem) => {
      setLiveQueue((prev) => {
        if (prev.some((i) => i.requestId === payload.requestId)) return prev;
        return [payload, ...prev];
      });
      queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
    };

    const onAcceptedOrExpired = () => {
      queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
    };

    const onConnectOrCompatible = () => {
      queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
    };

    socket.on('connect', onConnectOrCompatible);
    socket.on('nearby:compatible_request', onConnectOrCompatible);
    socket.on('rapido:broadcast_request', onBroadcast);
    socket.on('match:accepted', onAcceptedOrExpired);
    socket.on('request:expired', onAcceptedOrExpired);

    return () => {
      socket.off('connect', onConnectOrCompatible);
      socket.off('nearby:compatible_request', onConnectOrCompatible);
      socket.off('rapido:broadcast_request', onBroadcast);
      socket.off('match:accepted', onAcceptedOrExpired);
      socket.off('request:expired', onAcceptedOrExpired);
    };
  }, [socket, queryClient]);

  const combined = [...liveQueue];
  for (const item of fetchedBroadcasts || []) {
    if (!combined.some((c) => c.requestId === item.requestId)) {
      combined.push(item);
    }
  }

  const activeAlert = combined.find(
    (b) =>
      !dismissedIds.includes(b.requestId) &&
      new Date(b.expiresAt).getTime() > Date.now()
  );

  if (!user?.isAvailable || !activeAlert) {
    return null;
  }

  const handleAccept = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/requests/${activeAlert.requestId}/accept-broadcast`, {});
      const matchId = res.data.data.match.id as string;
      setDismissedIds((prev) => [...prev, activeAlert.requestId]);
      setLiveQueue((prev) => prev.filter((i) => i.requestId !== activeAlert.requestId));
      queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
      queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/app/match/${matchId}`);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    setDismissedIds((prev) => [...prev, activeAlert.requestId]);
    setLiveQueue((prev) => prev.filter((i) => i.requestId !== activeAlert.requestId));
    try {
      await api.post(`/requests/${activeAlert.requestId}/reject-broadcast`);
    } catch {
      // Ignore dismiss errors
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 40 }}
        className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-md rounded-3xl border-2 border-electric-600 bg-white p-5 shadow-card lg:bottom-6 lg:left-auto lg:right-6"
        role="dialog"
        aria-label="Nearby FlipZo Request Alert"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-electric-50 px-3 py-1 text-[11px] font-extrabold text-electric-700 ring-1 ring-electric-600/20">
            <Radar className="h-3.5 w-3.5 animate-pulse" />
            NEARBY MATCH ALERT · {formatTimeRemaining(activeAlert.expiresAt)}
          </span>
          <button
            type="button"
            onClick={handleReject}
            aria-label="Dismiss alert"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className="mt-3 text-lg font-extrabold text-navy-900">{activeAlert.headline}</h3>
        <p className="mt-0.5 text-sm font-medium text-slate-600">{activeAlert.message}</p>

        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3">
          <div className="flex min-w-0 items-center gap-3">
            {activeAlert.requester.profileImage ? (
              <img
                src={activeAlert.requester.profileImage}
                alt={activeAlert.requester.name}
                className="h-12 w-12 shrink-0 rounded-full border-2 border-electric-200 object-cover"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-base font-extrabold text-white">
                {activeAlert.requester.name.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-bold text-navy-900">
                  {activeAlert.requester.verifiedLegalName || activeAlert.requester.name}
                </span>
                <VerificationBadge status={activeAlert.requester.verificationStatus} />
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                <MapPin className="inline h-3 w-3 text-electric-600" /> ~{activeAlert.distanceKm} km
                away · {activeAlert.areaLabel} ·{' '}
                <Star className="inline h-3 w-3 text-amber-500" />{' '}
                {activeAlert.requester.reputation.score.toFixed(1)} ·{' '}
                {activeAlert.requester.reputation.completedExchanges} swaps
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-lg font-extrabold text-navy-900">
              {formatINR(activeAlert.amount)}
            </p>
            <DirectionBadge direction={activeAlert.direction} />
          </div>
        </div>

        {activeAlert.note && (
          <p className="mt-2 rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
            “{activeAlert.note}”
          </p>
        )}

        {error && (
          <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            {error}
          </p>
        )}

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleAccept}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-fresh-500 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-fresh-600 disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            {busy ? 'Connecting...' : 'Accept'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleReject}
            className="flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
            Reject
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
