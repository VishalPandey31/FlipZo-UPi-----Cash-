import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Inbox, MapPin, Radar, Star, X } from 'lucide-react';
import {
  DirectionBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  VerificationBadge,
} from '../../components/ui/StateViews';
import { useSocket } from '../../context/SocketContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatTimeRemaining } from '../../lib/format';
import { MatchInvitation, RapidoBroadcastItem } from '../../types';

export function IncomingRequestsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { socket } = useSocket();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['invitations'],
    queryFn: async () => {
      const res = await api.get('/matches/invitations');
      return res.data.data.invitations as MatchInvitation[];
    },
    refetchInterval: 15000,
  });

  const broadcastsQ = useQuery({
    queryKey: ['nearby-broadcasts'],
    queryFn: async () => {
      const res = await api.get('/requests/nearby-broadcasts');
      return res.data.data.broadcasts as RapidoBroadcastItem[];
    },
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (!socket) return;
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['invitations'] });
    socket.on('match:invitation', refresh);
    socket.on('match:expired', refresh);
    socket.on('match:cancelled', refresh);
    return () => {
      socket.off('match:invitation', refresh);
      socket.off('match:expired', refresh);
      socket.off('match:cancelled', refresh);
    };
  }, [socket, queryClient]);

  const handleAccept = async (matchId: string) => {
    setBusyId(matchId);
    setActionErr('');
    try {
      await api.post(`/matches/${matchId}/accept`);
      await queryClient.invalidateQueries({ queryKey: ['invitations'] });
      await queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/app/match/${matchId}`);
    } catch (err) {
      setActionErr(getApiErrorMessage(err));
      refetch();
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (matchId: string) => {
    setBusyId(matchId);
    setActionErr('');
    try {
      await api.post(`/matches/${matchId}/reject`);
      await queryClient.invalidateQueries({ queryKey: ['invitations'] });
    } catch (err) {
      setActionErr(getApiErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelOutgoing = async (matchId: string) => {
    setBusyId(matchId);
    try {
      await api.post(`/matches/${matchId}/cancel`, { reason: 'Withdrawn by requester' });
      await queryClient.invalidateQueries({ queryKey: ['invitations'] });
    } catch (err) {
      setActionErr(getApiErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptBroadcast = async (requestId: string) => {
    setBusyId(requestId);
    setActionErr('');
    try {
      const res = await api.post(`/requests/${requestId}/accept-broadcast`, {});
      const matchId = res.data.data.match.id as string;
      await queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
      await queryClient.invalidateQueries({ queryKey: ['active-matches'] });
      navigate(`/app/match/${matchId}`);
    } catch (err) {
      setActionErr(getApiErrorMessage(err));
      broadcastsQ.refetch();
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading) return <LoadingSkeleton rows={3} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const invitations = data || [];
  const broadcasts = broadcastsQ.data || [];
  const incoming = invitations.filter((i) => i.role === 'RECEIVER');
  const outgoing = invitations.filter((i) => i.role === 'REQUESTER');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Incoming Requests</h1>
          <p className="mt-1 text-sm text-slate-600">
            Accept or decline live nearby FlipZo alerts and direct match invitations.
          </p>
        </div>
        <span className="flex h-8 min-w-[32px] items-center justify-center rounded-full bg-rose-500 px-2.5 text-sm font-extrabold text-white shadow-sm">
          {incoming.length + broadcasts.length}
        </span>
      </div>

      {actionErr && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {actionErr}
        </div>
      )}

      {broadcasts.length > 0 && (
        <section className="space-y-3">
          <h2 className="inline-flex items-center gap-1.5 text-sm font-bold uppercase tracking-wider text-electric-700">
            <Radar className="h-4 w-4 animate-pulse" />
            Live Nearby Broadcasts ({broadcasts.length})
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {broadcasts.map((b) => (
              <div
                key={b.requestId}
                className="rounded-3xl border-2 border-electric-300 bg-white p-5 shadow-soft"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-electric-700">{b.headline}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-extrabold text-navy-900">
                        {b.requester.name}
                      </h3>
                      <VerificationBadge status={b.requester.verificationStatus} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      <MapPin className="inline h-3.5 w-3.5 text-electric-600" /> ~{b.distanceKm} km
                      · {b.areaLabel}
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700">
                    {formatTimeRemaining(b.expiresAt)}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between rounded-2xl bg-slate-50 p-3">
                  <span className="text-xl font-extrabold text-navy-900">
                    {formatINR(b.amount)}
                  </span>
                  <DirectionBadge direction={b.direction} />
                </div>

                <div className="mt-4 flex gap-2.5">
                  <button
                    type="button"
                    disabled={busyId === b.requestId}
                    onClick={() => handleAcceptBroadcast(b.requestId)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-fresh-500 py-2.5 text-xs font-extrabold text-white hover:bg-fresh-600"
                  >
                    <Check className="h-4 w-4" />
                    Accept & Verify OTP Next
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
          Incoming Requests ({incoming.length})
        </h2>

        {incoming.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="No incoming invitations right now"
            description="When a nearby user with an active opposite request invites you, it will appear here immediately."
          />
        ) : (
          <div className="divide-y divide-electric-100/70 rounded-3xl border border-electric-100 bg-white shadow-soft">
            {incoming.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  {inv.requester.profileImage ? (
                    <img
                      src={inv.requester.profileImage}
                      alt={inv.requester.name}
                      className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-electric-100"
                    />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-sm font-extrabold text-white">
                      {inv.requester.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-navy-900">
                      {inv.requester.name}{' '}
                      <span className="text-xs font-medium text-slate-400">
                        · ~{inv.distanceKm} km
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs font-bold text-electric-700">
                      {inv.direction === 'CASH_TO_UPI' ? 'Has Cash' : 'Wants UPI / Has Cash'} ·{' '}
                      {formatINR(inv.agreedAmount)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {inv.direction === 'CASH_TO_UPI' ? '(Needs UPI)' : '(Needs Cash)'} ·{' '}
                      <Star className="inline h-3 w-3 text-amber-500" />{' '}
                      {inv.requester.reputation.score.toFixed(1)} · {formatTimeRemaining(inv.expiresAt)}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === inv.id}
                    onClick={() => handleAccept(inv.id)}
                    className="rounded-full bg-emerald-100 px-4 py-1.5 text-xs font-extrabold text-emerald-700 transition hover:bg-emerald-200 disabled:opacity-60"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busyId === inv.id}
                    onClick={() => handleReject(inv.id)}
                    className="rounded-full bg-rose-100 px-4 py-1.5 text-xs font-extrabold text-rose-600 transition hover:bg-rose-200 disabled:opacity-60"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {outgoing.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Outgoing Invitations ({outgoing.length})
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {outgoing.map((inv) => (
              <div
                key={inv.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-navy-900">
                      Sent to {inv.receiver.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatINR(inv.agreedAmount)} · ~{inv.distanceKm} km ·{' '}
                      {formatTimeRemaining(inv.expiresAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCancelOutgoing(inv.id)}
                    disabled={busyId === inv.id}
                    className="rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50"
                  >
                    Withdraw
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
