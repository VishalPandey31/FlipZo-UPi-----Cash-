import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, CheckCircle2, History } from 'lucide-react';
import {
  DirectionBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  VerificationBadge,
} from '../../components/ui/StateViews';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatRelativeTime } from '../../lib/format';
import { ExchangeHistoryItem, NotificationItem } from '../../types';

function CombinedHistoryNotificationsView({
  defaultTab,
}: {
  defaultTab: 'history' | 'notifications';
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'history' | 'notifications'>(defaultTab);
  const [filter, setFilter] = useState<'ALL' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED'>('ALL');
  const [selected, setSelected] = useState<ExchangeHistoryItem | null>(null);

  const historyQ = useQuery({
    queryKey: ['exchange-history', filter],
    queryFn: async () => {
      const res = await api.get(`/exchanges/history?status=${filter}`);
      return res.data.data as {
        exchanges: ExchangeHistoryItem[];
        disclaimer: string;
      };
    },
  });

  const notifQ = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => {
      const res = await api.get('/notifications?limit=40');
      return res.data.data as {
        notifications: NotificationItem[];
        unreadCount: number;
      };
    },
  });

  const handleMarkRead = async (id: string) => {
    await api.patch(`/notifications/${id}/read`);
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
    queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
  };

  const handleMarkAllRead = async () => {
    await api.patch('/notifications/read-all');
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
    queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
  };

  const unreadCount = notifQ.data?.unreadCount || 0;
  const exchanges = historyQ.data?.exchanges || [];
  const notifications = notifQ.data?.notifications || [];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* Screen 14 Combined Top Tabs: History | Notifications (with red badge) */}
      <div className="grid grid-cols-2 border-b border-electric-100 bg-white rounded-t-3xl px-2 pt-1 shadow-soft">
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`border-b-2 py-3.5 text-sm font-extrabold transition ${
            activeTab === 'history'
              ? 'border-electric-600 text-electric-700'
              : 'border-transparent text-slate-500 hover:text-navy-900'
          }`}
        >
          History
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('notifications')}
          className={`flex items-center justify-center gap-2 border-b-2 py-3.5 text-sm font-extrabold transition ${
            activeTab === 'notifications'
              ? 'border-electric-600 text-electric-700'
              : 'border-transparent text-slate-500 hover:text-navy-900'
          }`}
        >
          <span>Notifications</span>
          {unreadCount > 0 && (
            <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-extrabold text-white">
              {unreadCount}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'history' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-electric-100 bg-electric-50/50 p-1">
              {(['ALL', 'COMPLETED', 'CANCELLED', 'DISPUTED'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    filter === tab
                      ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
            {historyQ.data?.disclaimer && (
              <p className="text-[11px] text-slate-400">{historyQ.data.disclaimer}</p>
            )}
          </div>

          {historyQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : historyQ.isError ? (
            <ErrorState
              message={getApiErrorMessage(historyQ.error)}
              onRetry={() => historyQ.refetch()}
            />
          ) : exchanges.length === 0 ? (
            <EmptyState
              icon={History}
              title="No exchange history yet"
              description="Your completed, cancelled, and disputed peer exchanges will appear here."
              action={
                <Link
                  to="/app/create"
                  className="rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-5 py-2.5 text-sm font-bold text-white"
                >
                  Start an Exchange
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {exchanges.map((ex) => (
                <div
                  key={ex.id}
                  onClick={() => setSelected(selected?.id === ex.id ? null : ex)}
                  className="cursor-pointer rounded-3xl border border-electric-100 bg-white p-4 shadow-soft transition hover:border-electric-300"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                          ex.completionStatus === 'COMPLETED'
                            ? 'bg-fresh-50 text-fresh-600'
                            : 'bg-electric-50 text-electric-600'
                        }`}
                      >
                        <CheckCircle2 className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-extrabold text-navy-900">
                          Exchange with {ex.counterparty?.name || 'Peer'}
                        </p>
                        <p className="mt-0.5 text-xs font-bold text-slate-700">
                          {formatINR(ex.agreedAmount)} ·{' '}
                          <span
                            className={
                              ex.completionStatus === 'COMPLETED'
                                ? 'text-fresh-600'
                                : ex.completionStatus === 'DISPUTED'
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                            }
                          >
                            {ex.completionStatus.charAt(0) +
                              ex.completionStatus.slice(1).toLowerCase()}
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] font-semibold text-slate-400">
                        {formatRelativeTime(ex.createdAt)}
                      </p>
                      <DirectionBadge direction={ex.direction} />
                    </div>
                  </div>

                  {selected?.id === ex.id && (
                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      <p className="text-[11px] font-bold text-slate-400">
                        Receipt ID: {ex.exchangeCode}
                      </p>
                      {ex.counterparty && (
                        <div className="flex items-center gap-2">
                          <span>Verification:</span>
                          <VerificationBadge status={ex.counterparty.verificationStatus} />
                        </div>
                      )}
                      {ex.participantConfirmations.map((c) => (
                        <div key={c.userId} className="rounded-xl bg-slate-50 px-3 py-2">
                          {c.confirmed ? `Confirmed: "${c.statement}"` : 'Not confirmed'}
                          {c.upiReference ? ` · UTR: ${c.upiReference}` : ''}
                        </div>
                      ))}
                      {ex.disputeReason && (
                        <p className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700">
                          Dispute ({ex.disputeStatus}): {ex.disputeReason}
                        </p>
                      )}
                      <Link
                        to={`/app/match/${ex.matchId}`}
                        className="inline-block pt-1 font-bold text-electric-600 hover:underline"
                      >
                        Open Match Room →
                      </Link>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {unreadCount > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1.5 rounded-xl border border-electric-100 bg-white px-3.5 py-2 text-xs font-bold text-navy-900 hover:bg-electric-50"
              >
                <CheckCheck className="h-4 w-4 text-electric-600" />
                Mark all read
              </button>
            </div>
          )}

          {notifQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : notifQ.isError ? (
            <ErrorState
              message={getApiErrorMessage(notifQ.error)}
              onRetry={() => notifQ.refetch()}
            />
          ) : notifications.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No notifications yet"
              description="Nearby match alerts, invitations, chat messages, and safety updates appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => !n.readStatus && handleMarkRead(n.id)}
                  className={`cursor-pointer rounded-3xl border p-4 shadow-soft transition ${
                    n.readStatus
                      ? 'border-slate-200 bg-white'
                      : 'border-electric-200 bg-electric-50/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-extrabold text-navy-900">{n.title}</p>
                      <p className="mt-1 text-xs text-slate-600">{n.body}</p>
                      <p className="mt-1.5 text-[11px] text-slate-400">
                        {formatRelativeTime(n.createdAt)}
                      </p>
                    </div>
                    {!n.readStatus && (
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-electric-600" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ExchangeHistoryPage() {
  return <CombinedHistoryNotificationsView defaultTab="history" />;
}

export function NotificationsPage() {
  return <CombinedHistoryNotificationsView defaultTab="notifications" />;
}
