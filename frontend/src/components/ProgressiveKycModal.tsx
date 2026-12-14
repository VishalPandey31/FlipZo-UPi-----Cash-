import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  HelpCircle,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function ProgressiveKycModal() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  useEffect(() => {
    const handler = () => {
      setStatusNotice('');
      setOpen(true);
    };
    window.addEventListener('flipzo:kyc-required', handler);
    return () => window.removeEventListener('flipzo:kyc-required', handler);
  }, []);

  const statusQ = useQuery({
    queryKey: ['progressive-kyc-status'],
    queryFn: async () => {
      const res = await api.get('/verification/status');
      return res.data.data as {
        verificationStatus: {
          phoneVerified: boolean;
          emailVerified: boolean;
          identityVerified: boolean;
        };
        submissions: Array<{ _id: string; type: string; status: string; reviewerNotes?: string }>;
      };
    },
    enabled: open,
    refetchInterval: open ? 10_000 : false,
  });

  if (!open) return null;

  const vs = statusQ.data?.verificationStatus || user?.verificationStatus;
  const phoneDone = Boolean(vs?.phoneVerified);
  const emailDone = Boolean(vs?.emailVerified);
  const identityDone = Boolean(vs?.identityVerified);
  const completedCount = (phoneDone ? 1 : 0) + (emailDone ? 1 : 0) + (identityDone ? 1 : 0);

  const latestKyc = statusQ.data?.submissions?.find(
    (s) => s.type === 'FULL_KYC' || s.type === 'IDENTITY_KYC'
  );
  const isPendingReview = !identityDone && latestKyc?.status === 'PENDING';

  const handleRefresh = async () => {
    setRefreshing(true);
    setStatusNotice('');
    try {
      const [res] = await Promise.all([statusQ.refetch(), refreshUser()]);
      const fresh = res.data;
      if (fresh?.verificationStatus?.identityVerified) {
        setStatusNotice('Approved! Your verified profile is ready — you can activate this match now.');
      } else if (fresh?.submissions?.[0]?.status === 'REJECTED') {
        setStatusNotice(fresh.submissions[0].reviewerNotes || 'Submission needs re-upload.');
      } else {
        setStatusNotice('Review is still in progress. Usually completes shortly.');
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-navy-900/55 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-label="Verification Required to Unlock Match"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-electric-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#F4EEFF] to-white px-5 pb-4 pt-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-electric-600 text-white shadow-sm">
              {isPendingReview ? <Clock className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-electric-700">
                Verify as You Go · {completedCount} of 3 Complete
              </p>
              <h2 className="text-lg font-extrabold text-navy-900">
                {isPendingReview ? 'Verification Under Review' : 'Unlock Eligible Exchange Access'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-navy-900"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 pb-5 pt-3">
          {/* Progress Bar */}
          <div className="rounded-2xl bg-[#F5F0FF] p-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#DFD3FA]">
              <div
                className="h-full rounded-full bg-electric-600 transition-all"
                style={{ width: `${Math.max(10, Math.round((completedCount / 3) * 100))}%` }}
              />
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[11px] font-bold">
              <span className={phoneDone ? 'text-fresh-700' : 'text-slate-600'}>
                {phoneDone ? '✓ Phone' : '○ Phone OTP'}
              </span>
              <span className={emailDone ? 'text-fresh-700' : 'text-slate-600'}>
                {emailDone ? '✓ Email' : '○ Email OTP'}
              </span>
              <span className={identityDone ? 'text-fresh-700' : isPendingReview ? 'text-amber-700' : 'text-slate-600'}>
                {identityDone ? '✓ Identity' : isPendingReview ? '◔ Review' : '○ Aadhaar/PAN'}
              </span>
            </div>
          </div>

          {isPendingReview ? (
            <div className="rounded-2xl border border-[#F3DFAA] bg-[#FFFBEB] p-3.5 text-xs text-amber-950">
              <p className="font-bold">Your KYC documents are under compliance review</p>
              <p className="mt-1 text-amber-900">
                You don&apos;t need to re-upload documents. Once approved, this verified profile stays reusable for all future exchanges.
              </p>
              {statusNotice && (
                <p className="mt-2 font-semibold text-electric-800">{statusNotice}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={handleRefresh}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  {refreshing ? 'Checking...' : 'Refresh Status'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate('/app/support');
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900"
                >
                  <HelpCircle className="h-3.5 w-3.5" /> Support
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-extrabold text-navy-900">
                <Sparkles className="h-3.5 w-3.5 text-electric-600" /> Why verify once on FlipZo?
              </p>
              {[
                'Build your verified trust profile with nearby peers',
                'Unlock eligible Cash ↔ UPI exchange activation',
                'Get higher exchange limits where permitted',
                'Skip repeat document checks on future exchanges',
              ].map((benefit) => (
                <div key={benefit} className="flex items-start gap-2 text-xs text-slate-700">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fresh-600" />
                  <span>{benefit}</span>
                </div>
              ))}
            </div>
          )}

          <p className="flex items-start gap-1.5 text-[11px] font-medium text-slate-500">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-electric-600" />
            <span>
              Verification is mandatory before activating any live exchange. Documents are AES-256 encrypted and reusable once approved.
            </span>
          </p>

          <div className="flex flex-wrap gap-2">
            {!identityDone && !isPendingReview ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/app/verification');
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-electric-600 px-4 py-3 text-xs font-extrabold text-white shadow-md hover:bg-electric-700"
              >
                Complete Quick Verification <ArrowRight className="h-4 w-4" />
              </button>
            ) : identityDone ? (
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-fresh-600 px-4 py-3 text-xs font-extrabold text-white"
              >
                Continue to Match <ArrowRight className="h-4 w-4" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              Back to Map
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
