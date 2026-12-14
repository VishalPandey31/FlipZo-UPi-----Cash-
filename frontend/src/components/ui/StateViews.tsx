import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { ExchangeDirection, VerificationStatus } from '../../types';

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-slate-200" />
              <div className="space-y-2">
                <div className="h-4 w-36 rounded bg-slate-200" />
                <div className="h-3 w-24 rounded bg-slate-100" />
              </div>
            </div>
            <div className="h-7 w-20 rounded-full bg-slate-200" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center shadow-soft">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="text-base font-semibold text-navy-900">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-slate-500">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  isOffline = false,
}: {
  message: string;
  onRetry?: () => void;
  isOffline?: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50/70 px-6 py-8 text-center"
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-rose-100 text-rose-600">
        {isOffline ? <WifiOff className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
      </div>
      <h3 className="text-sm font-semibold text-navy-900">
        {isOffline ? 'You appear to be offline' : 'Could not load data'}
      </h3>
      <p className="mt-1 max-w-md text-sm text-slate-600">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-800"
        >
          <RefreshCw className="h-4 w-4" />
          Try Again
        </button>
      )}
    </div>
  );
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const fullyVerified = Boolean(
    status.phoneVerified && status.emailVerified && status.identityVerified
  );
  if (fullyVerified || status.level === 'VERIFIED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-fresh-50 px-2.5 py-0.5 text-xs font-semibold text-fresh-600 ring-1 ring-fresh-500/20">
        <BadgeCheck className="h-3.5 w-3.5" />
        3/3 Verified
      </span>
    );
  }
  const doneCount =
    (status.phoneVerified ? 1 : 0) +
    (status.emailVerified ? 1 : 0) +
    (status.identityVerified ? 1 : 0);
  if (doneCount > 0 || status.level === 'BASIC') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-500/25">
        <ShieldAlert className="h-3.5 w-3.5" />
        {doneCount}/3 KYC Pending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
      <ShieldAlert className="h-3.5 w-3.5" />
      Unverified (0/3)
    </span>
  );
}

export function DirectionBadge({ direction }: { direction: ExchangeDirection }) {
  const isCashToUpi = direction === 'CASH_TO_UPI';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
        isCashToUpi
          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20'
          : 'bg-electric-50 text-electric-700 ring-1 ring-electric-600/20'
      }`}
    >
      <span>{isCashToUpi ? 'Cash' : 'UPI'}</span>
      <ArrowRight className="h-3 w-3" />
      <span>{isCashToUpi ? 'UPI' : 'Cash'}</span>
    </span>
  );
}
