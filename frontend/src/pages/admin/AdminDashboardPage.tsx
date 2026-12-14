import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  FileCheck2,
  Flag,
  ListChecks,
  Settings,
  Shield,
  Users,
  Zap,
} from 'lucide-react';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatRelativeTime } from '../../lib/format';

type AdminTab =
  | 'overview'
  | 'users'
  | 'verifications'
  | 'requests'
  | 'matches'
  | 'reports'
  | 'suspicious'
  | 'analytics'
  | 'settings';

export function AdminDashboardPage() {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [userSearch, setUserSearch] = useState('');
  const [settingKey, setSettingKey] = useState('exchange_limits');
  const [settingVal, setSettingVal] = useState('{"minAmountInr":100,"maxAmountInr":50000,"maxRadiusKm":25}');
  const [feedback, setFeedback] = useState('');
  const [rejectingSubmissionId, setRejectingSubmissionId] = useState<string | null>(null);
  const [reviewingSubmissionId, setReviewingSubmissionId] = useState<string | null>(null);
  const [rejectReasonText, setRejectReasonText] = useState('');
  const [rejectReasonErr, setRejectReasonErr] = useState('');
  const queryClient = useQueryClient();

  const overviewQ = useQuery({
    queryKey: ['admin-overview'],
    queryFn: async () => (await api.get('/admin/overview')).data.data,
    enabled: tab === 'overview',
  });

  const usersQ = useQuery({
    queryKey: ['admin-users', userSearch],
    queryFn: async () =>
      (await api.get(`/admin/users?search=${encodeURIComponent(userSearch)}`)).data.data,
    enabled: tab === 'users',
  });

  const verifQ = useQuery({
    queryKey: ['admin-verifications'],
    queryFn: async () => (await api.get('/admin/verifications')).data.data,
    enabled: tab === 'verifications',
  });

  const requestsQ = useQuery({
    queryKey: ['admin-requests'],
    queryFn: async () => (await api.get('/admin/requests')).data.data,
    enabled: tab === 'requests',
  });

  const matchesQ = useQuery({
    queryKey: ['admin-matches'],
    queryFn: async () => (await api.get('/admin/matches')).data.data,
    enabled: tab === 'matches',
  });

  const reportsQ = useQuery({
    queryKey: ['admin-reports'],
    queryFn: async () => {
      const [rep, disp, comp] = await Promise.all([
        api.get('/admin/reports'),
        api.get('/admin/disputes'),
        api.get('/admin/complaints'),
      ]);
      return {
        reports: rep.data.data.reports,
        disputes: disp.data.data.disputes,
        complaints: comp.data.data.complaints || [],
      };
    },
    enabled: tab === 'reports',
  });

  const suspiciousQ = useQuery({
    queryKey: ['admin-suspicious'],
    queryFn: async () => (await api.get('/admin/suspicious')).data.data,
    enabled: tab === 'suspicious',
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-analytics'],
    queryFn: async () => (await api.get('/admin/analytics')).data.data,
    enabled: tab === 'analytics',
  });

  const settingsQ = useQuery({
    queryKey: ['admin-settings'],
    queryFn: async () => (await api.get('/admin/settings')).data.data,
    enabled: tab === 'settings',
  });

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'verifications', label: 'Verifications', icon: FileCheck2 },
    { id: 'requests', label: 'Requests', icon: ListChecks },
    { id: 'matches', label: 'Matches', icon: Zap },
    { id: 'reports', label: 'Reports & Disputes', icon: Flag },
    { id: 'suspicious', label: 'Suspicious Activity', icon: AlertTriangle },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'settings', label: 'System Settings', icon: Settings },
  ];

  const handleUserStatus = async (userId: string, accountStatus: 'ACTIVE' | 'SUSPENDED' | 'BANNED') => {
    await api.patch(`/admin/users/${userId}/status`, {
      accountStatus,
      reason: `Updated via Admin Console to ${accountStatus}`,
    });
    setFeedback(`User status updated to ${accountStatus}.`);
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const handleReviewKyc = async (
    submissionId: string,
    status: 'APPROVED' | 'REJECTED',
    customNotes?: string
  ) => {
    if (reviewingSubmissionId === submissionId) return;
    if (status === 'REJECTED') {
      const cleaned = (customNotes || '').trim();
      if (cleaned.length < 5) {
        setRejectReasonErr('Please enter a specific rejection reason (at least 5 characters) for the user.');
        return;
      }
      setRejectReasonErr('');
      setReviewingSubmissionId(submissionId);
      try {
        await api.patch(`/admin/verifications/${submissionId}`, {
          status,
          reviewerNotes: cleaned,
        });
        setRejectingSubmissionId(null);
        setRejectReasonText('');
        setFeedback(`Verification rejected with reason: "${cleaned}".`);
      } finally {
        setReviewingSubmissionId(null);
      }
    } else {
      setReviewingSubmissionId(submissionId);
      try {
        await api.patch(`/admin/verifications/${submissionId}`, {
          status,
          reviewerNotes: 'Approved by admin after reviewing Aadhaar, PAN & live selfie.',
        });
        if (rejectingSubmissionId === submissionId) {
          setRejectingSubmissionId(null);
          setRejectReasonText('');
        }
        setFeedback('Verification approved.');
      } finally {
        setReviewingSubmissionId(null);
      }
    }
    queryClient.invalidateQueries({ queryKey: ['admin-verifications'] });
    queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const handleOpenEncryptedAsset = async (submissionId: string, kind: 'document' | 'pan' | 'selfie') => {
    const res = await api.get(`/verification/kyc-asset/${submissionId}/${kind}`, {
      responseType: 'blob',
    });
    const blobUrl = URL.createObjectURL(res.data as Blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
  };

  const handleUpdateReport = async (reportId: string, status: 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED') => {
    await api.patch(`/admin/reports/${reportId}`, {
      status,
      adminNotes: `Status set to ${status}`,
    });
    setFeedback(`Report updated to ${status}.`);
    queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
  };

  const handleResolveDispute = async (exchangeId: string) => {
    await api.patch(`/admin/disputes/${exchangeId}`, {
      disputeStatus: 'RESOLVED',
      adminResolutionNotes: 'Reviewed audit log and resolved by support team.',
    });
    setFeedback('Dispute marked resolved.');
    queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
  };

  const handleResolveComplaint = async (
    complaintId: string,
    decision: 'CONFIRM_SCAM_BAN' | 'FALSE_CLAIM_REJECTED'
  ) => {
    try {
      const res = await api.post(`/admin/complaints/${complaintId}/resolve`, {
        decision,
        adminNotes:
          decision === 'CONFIRM_SCAM_BAN'
            ? 'Verified victim proof; confirmed scammer suspended & blacklisted.'
            : 'Verified counterparty UTR credit; false fraud claim rejected.',
      });
      setFeedback(res.data.data.message);
      queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      setFeedback(getApiErrorMessage(err));
    }
  };

  const handleSaveSetting = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedValue: unknown = settingVal;
    try {
      parsedValue = JSON.parse(settingVal);
    } catch {
      parsedValue = settingVal;
    }
    await api.put('/admin/settings', {
      key: settingKey,
      value: parsedValue,
      description: 'Updated via Admin Console',
    });
    setFeedback(`Setting "${settingKey}" saved.`);
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-navy-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-navy-900 text-white">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-navy-900">
                FlipZo Admin & Trust Console
              </h1>
              <p className="text-[11px] text-slate-500">
                Every sensitive admin action is recorded in the audit log
              </p>
            </div>
          </div>
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-navy-900 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to App
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* Horizontal scrollable tab strip for mobile & desktop */}
        <div className="mb-6 flex gap-2 overflow-x-auto pb-2">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setFeedback('');
              }}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === item.id
                  ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white shadow-sm'
                  : 'border border-electric-100 bg-white text-slate-600 hover:bg-electric-50/60'
              }`}
            >
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          ))}
        </div>

        {feedback && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-fresh-200 bg-fresh-50 px-4 py-2.5 text-xs font-bold text-fresh-600">
            <CheckCircle2 className="h-4 w-4" />
            {feedback}
          </div>
        )}

        {/* 1. OVERVIEW */}
        {tab === 'overview' && (
          <div>
            {overviewQ.isLoading ? (
              <LoadingSkeleton rows={4} />
            ) : overviewQ.isError ? (
              <ErrorState
                message={getApiErrorMessage(overviewQ.error)}
                onRetry={() => overviewQ.refetch()}
              />
            ) : (
              <div className="space-y-5">
                {/* Screen 15 Top 2 Mint & Lavender Stat Cards */}
                <div className="grid grid-cols-2 gap-3.5">
                  <div className="rounded-3xl border border-fresh-100 bg-fresh-50/85 p-5 shadow-soft">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                      <Users className="h-4 w-4 text-electric-600" />
                      Total Users
                    </p>
                    <p className="mt-2 text-3xl font-black tracking-tight text-navy-900">
                      {overviewQ.data.metrics.registeredUsers}
                    </p>
                  </div>
                  <div className="rounded-3xl border border-electric-200 bg-electric-50/85 p-5 shadow-soft">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                      <Zap className="h-4 w-4 text-electric-600" />
                      Active Today
                    </p>
                    <p className="mt-2 text-3xl font-black tracking-tight text-navy-900">
                      {overviewQ.data.metrics.activeUsers}
                    </p>
                  </div>
                </div>

                {/* Screen 15 3-Row Moderation Summary Card + Full-Width Review KYC CTA */}
                <div className="rounded-3xl border border-electric-100 bg-white p-4 shadow-card">
                  <div className="divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => setTab('verifications')}
                      className="flex w-full items-center justify-between py-3 text-left text-sm font-bold text-navy-900 hover:text-electric-700"
                    >
                      <span className="flex items-center gap-2.5">
                        <FileCheck2 className="h-4 w-4 text-amber-500" />
                        Pending KYC
                      </span>
                      <span className="font-extrabold">{overviewQ.data.metrics.pendingVerifications}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('reports')}
                      className="flex w-full items-center justify-between py-3 text-left text-sm font-bold text-navy-900 hover:text-electric-700"
                    >
                      <span className="flex items-center gap-2.5">
                        <AlertTriangle className="h-4 w-4 text-rose-500" />
                        Disputes
                      </span>
                      <span className="font-extrabold">{overviewQ.data.metrics.reportedDisputes}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('suspicious')}
                      className="flex w-full items-center justify-between py-3 text-left text-sm font-bold text-navy-900 hover:text-electric-700"
                    >
                      <span className="flex items-center gap-2.5">
                        <Flag className="h-4 w-4 text-orange-500" />
                        Open Reports / Flags
                      </span>
                      <span className="font-extrabold">{overviewQ.data.metrics.openReports}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTab('verifications')}
                    className="mt-3 w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
                  >
                    Review KYC →
                  </button>
                </div>

                {/* Detailed Platform Metrics */}
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {[
                    ['Searching Requests', overviewQ.data.metrics.activeExchangeRequests],
                    ['Active Matches', overviewQ.data.metrics.activeMatches],
                    ['Completed Exchanges', overviewQ.data.metrics.completedExchanges],
                    ['Cancelled Requests', overviewQ.data.metrics.cancelledRequests],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="rounded-3xl border border-electric-100 bg-white p-4 shadow-soft"
                    >
                      <p className="text-[11px] font-bold uppercase text-electric-700">
                        {label}
                      </p>
                      <p className="mt-1.5 text-2xl font-extrabold text-navy-900">
                        {String(value)}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-extrabold text-navy-900">Recent Audit Log</h2>
                  <div className="mt-3 space-y-2">
                    {overviewQ.data.recentAuditLogs.map((log: { _id: string; action: string; targetType?: string; timestamp: string; actorId?: { name: string } }) => (
                      <div
                        key={log._id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs"
                      >
                        <span>
                          <strong className="text-navy-900">{log.action}</strong>{' '}
                          <span className="text-slate-500">
                            by {log.actorId?.name || 'System'} ({log.targetType || 'Platform'})
                          </span>
                        </span>
                        <span className="text-slate-400">{formatRelativeTime(log.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2. USERS */}
        {tab === 'users' && (
          <div className="space-y-4">
            <input
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search users by name, email, or phone..."
              className="w-full max-w-md rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm"
            />
            {usersQ.isLoading ? (
              <LoadingSkeleton rows={4} />
            ) : (
              <div className="space-y-3">
                {(usersQ.data?.users || []).map((u: { id: string; name: string; email: string; role: string; accountStatus: string; reputation: { completedExchanges: number; cancelledExchanges: number } }) => (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
                  >
                    <div>
                      <p className="text-sm font-bold text-navy-900">
                        {u.name} <span className="text-xs font-normal text-slate-500">({u.role})</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {u.email} · Status: <strong>{u.accountStatus}</strong> ·{' '}
                        {u.reputation.completedExchanges} done / {u.reputation.cancelledExchanges} cancelled
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {u.accountStatus !== 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => handleUserStatus(u.id, 'ACTIVE')}
                          className="rounded-xl bg-fresh-500 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Reactivate
                        </button>
                      )}
                      {u.accountStatus === 'ACTIVE' && u.role !== 'ADMIN' && (
                        <button
                          type="button"
                          onClick={() => handleUserStatus(u.id, 'SUSPENDED')}
                          className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Suspend
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. VERIFICATIONS */}
        {tab === 'verifications' && (
          <div className="space-y-3">
            {verifQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (verifQ.data?.submissions || []).length === 0 ? (
              <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">
                No identity verification submissions found.
              </p>
            ) : (
              verifQ.data.submissions.map((s: {
                _id: string;
                type?: string;
                documentType: string;
                documentLast4: string;
                status: string;
                reviewerNotes?: string;
                userId?: {
                  name: string;
                  email: string;
                  phone?: string;
                  boundUpiId?: string;
                  verifiedLegalName?: string;
                  verificationStatus?: { phoneVerified?: boolean; emailVerified?: boolean };
                };
                kycSummary?: {
                  legalName?: string;
                  maskedAadhaar?: string;
                  maskedPan?: string;
                  kycProvider?: string;
                  hasDocumentAsset?: boolean;
                  hasPanAsset?: boolean;
                  hasSelfieAsset?: boolean;
                };
              }) => (
                <div
                  key={s._id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-navy-900">
                        {s.kycSummary?.legalName || s.userId?.name || 'User'} · {s.documentType} (****{s.documentLast4})
                      </p>
                      <p className="text-xs text-slate-600">
                        Phone: <strong>{s.userId?.phone || 'N/A'}</strong>{' '}
                        ({s.userId?.verificationStatus?.phoneVerified ? 'Verified' : 'Unverified'}) · Email:{' '}
                        <strong>{s.userId?.email || 'N/A'}</strong>{' '}
                        ({s.userId?.verificationStatus?.emailVerified ? 'Verified' : 'Unverified'})
                      </p>
                      {s.kycSummary && (
                        <p className="text-xs font-semibold text-electric-700">
                          Legal Name: {s.kycSummary.legalName || s.userId?.verifiedLegalName || 'N/A'} · Aadhaar: {s.kycSummary.maskedAadhaar || 'N/A'} · PAN: {s.kycSummary.maskedPan || 'N/A'}
                          {s.userId?.boundUpiId ? ` · Bound UPI: ${s.userId.boundUpiId}` : ''} · Engine: {s.kycSummary.kycProvider || 'N/A'}
                        </p>
                      )}
                      <p className="text-xs text-slate-500">
                        Status: <strong>{s.status}</strong>
                      </p>
                      {s.reviewerNotes && (
                        <p className="mt-0.5 text-[11px] text-slate-500">{s.reviewerNotes}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {s.type === 'FULL_KYC' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEncryptedAsset(s._id, 'document')}
                            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-navy-900"
                          >
                            View Aadhaar
                          </button>
                          {(s.kycSummary?.hasPanAsset ?? true) && (
                            <button
                              type="button"
                              onClick={() => handleOpenEncryptedAsset(s._id, 'pan')}
                              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-navy-900"
                            >
                              View PAN Doc
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenEncryptedAsset(s._id, 'selfie')}
                            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-navy-900"
                          >
                            View Selfie
                          </button>
                        </>
                      )}
                      {s.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={reviewingSubmissionId === s._id}
                            onClick={() => handleReviewKyc(s._id, 'APPROVED')}
                            className="rounded-xl bg-fresh-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                          >
                            {reviewingSubmissionId === s._id ? 'Approving...' : 'Approve'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingSubmissionId(s._id);
                              setRejectReasonText('');
                              setRejectReasonErr('');
                            }}
                            className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {rejectingSubmissionId === s._id && s.status === 'PENDING' && (
                    <div className="mt-3.5 space-y-2.5 rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5">
                      <p className="text-xs font-bold text-rose-900">
                        Specify Exact Rejection Reason (shown directly to user):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Aadhaar photo blurry or unreadable',
                          'PAN card photo blurry or number mismatch',
                          'Live selfie does not match ID photo',
                          'Name does not match Aadhaar card',
                          'Phone screen / printed / edited photo detected',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setRejectReasonText(preset);
                              setRejectReasonErr('');
                            }}
                            className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <textarea
                        rows={2}
                        value={rejectReasonText}
                        onChange={(e) => {
                          setRejectReasonText(e.target.value);
                          if (rejectReasonErr) setRejectReasonErr('');
                        }}
                        placeholder="Type specific rejection reason (e.g. Aadhaar back/front glare hai, PAN clear capture karo)..."
                        className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs text-navy-900 outline-none focus:border-rose-500"
                      />
                      {rejectReasonErr && (
                        <p className="text-[11px] font-semibold text-rose-700">{rejectReasonErr}</p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={reviewingSubmissionId === s._id}
                          onClick={() => handleReviewKyc(s._id, 'REJECTED', rejectReasonText)}
                          className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {reviewingSubmissionId === s._id ? 'Rejecting...' : 'Confirm Reject & Notify User'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingSubmissionId(null);
                            setRejectReasonText('');
                            setRejectReasonErr('');
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* 4. REQUESTS */}
        {tab === 'requests' && (
          <div className="space-y-3">
            {requestsQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              (requestsQ.data?.requests || []).map((r: { _id: string; direction: string; amount: number; status: string; areaLabel: string; searchRadiusKm: number; userId?: { name: string } }) => (
                <div
                  key={r._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
                >
                  <div>
                    <p className="text-sm font-bold text-navy-900">
                      {r.userId?.name || 'User'} · {r.direction} · {formatINR(r.amount)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {r.areaLabel} ({r.searchRadiusKm} km)
                    </p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-navy-900">
                    {r.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {/* 5. MATCHES */}
        {tab === 'matches' && (
          <div className="space-y-3">
            {matchesQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              (matchesQ.data?.matches || []).map((m: { _id: string; agreedAmount: number; distanceKm: number; status: string; requesterId?: { name: string }; receiverId?: { name: string } }) => (
                <div
                  key={m._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-soft"
                >
                  <div>
                    <p className="text-sm font-bold text-navy-900">
                      {m.requesterId?.name} ↔ {m.receiverId?.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatINR(m.agreedAmount)} · ~{m.distanceKm} km
                    </p>
                  </div>
                  <span className="rounded-full bg-electric-50 px-3 py-1 text-xs font-bold text-electric-700">
                    {m.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {/* 6. REPORTS & DISPUTES */}
        {tab === 'reports' && (
          <div className="space-y-6">
            {reportsQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              <>
                <div className="space-y-3">
                  <h2 className="text-sm font-bold uppercase text-slate-500">
                    Cyber Fraud Complaints &amp; 2-Sided Review
                  </h2>
                  {(reportsQ.data?.complaints || []).length === 0 ? (
                    <p className="rounded-2xl bg-white p-4 text-xs text-slate-500">
                      No AI cyber fraud complaints logged.
                    </p>
                  ) : (
                    (reportsQ.data?.complaints || []).map(
                      (c: {
                        _id: string;
                        complaintCode: string;
                        disputedAmount?: number;
                        utrCounterProof?: string;
                        status: string;
                        resolutionDecision?: string;
                        summary: string;
                        evidenceSnapshot?: {
                          reporterName?: string;
                          accusedName?: string;
                          accusedPhone?: string;
                        };
                      }) => (
                        <div
                          key={c._id}
                          className="space-y-2 rounded-2xl border border-amber-200 bg-white p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-extrabold text-navy-900">
                              {c.complaintCode} · {formatINR(c.disputedAmount || 0)} ({c.status})
                            </p>
                          </div>
                          <p className="text-xs text-slate-600">
                            Reporter: <strong>{c.evidenceSnapshot?.reporterName}</strong> vs Accused:{' '}
                            <strong>{c.evidenceSnapshot?.accusedName || 'Unknown'}</strong> (
                            {c.evidenceSnapshot?.accusedPhone || 'N/A'})
                          </p>
                          {c.utrCounterProof && (
                            <p className="rounded-xl bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">
                              Counterparty Submitted UTR on Record: {c.utrCounterProof}
                            </p>
                          )}
                          <p className="text-xs text-slate-600">{c.summary}</p>
                          {c.status !== 'RESOLVED' ? (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleResolveComplaint(c._id, 'CONFIRM_SCAM_BAN')
                                }
                                className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                              >
                                Confirm Scam: Ban &amp; Blacklist Accused
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleResolveComplaint(c._id, 'FALSE_CLAIM_REJECTED')
                                }
                                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                              >
                                Reject False Claim &amp; Penalize Reporter
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs font-bold text-slate-500">
                              Verdict: {c.resolutionDecision}
                            </p>
                          )}
                        </div>
                      )
                    )
                  )}
                </div>

                <div className="space-y-3">
                  <h2 className="text-sm font-bold uppercase text-slate-500">Disputed Exchanges</h2>
                  {(reportsQ.data?.disputes || []).length === 0 ? (
                    <p className="rounded-2xl bg-white p-4 text-xs text-slate-500">No disputes.</p>
                  ) : (
                    (reportsQ.data?.disputes || []).map((d: { _id: string; exchangeCode: string; agreedAmount: number; disputeStatus: string; disputeReason?: string }) => (
                      <div
                        key={d._id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-white p-4"
                      >
                        <div>
                          <p className="text-sm font-bold text-navy-900">
                            {d.exchangeCode} · {formatINR(d.agreedAmount)} ({d.disputeStatus})
                          </p>
                          <p className="text-xs text-slate-600">{d.disputeReason}</p>
                        </div>
                        {d.disputeStatus !== 'RESOLVED' && (
                          <button
                            type="button"
                            onClick={() => handleResolveDispute(d._id)}
                            className="rounded-xl bg-navy-900 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Mark Resolved
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-3">
                  <h2 className="text-sm font-bold uppercase text-slate-500">User Reports</h2>
                  {(reportsQ.data?.reports || []).map((r: { _id: string; reason: string; description: string; status: string; reportedUserId?: { name: string } }) => (
                    <div
                      key={r._id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"
                    >
                      <div>
                        <p className="text-sm font-bold text-navy-900">
                          {r.reason} · Against {r.reportedUserId?.name || 'User'} ({r.status})
                        </p>
                        <p className="text-xs text-slate-600">{r.description}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleUpdateReport(r._id, 'RESOLVED')}
                          className="rounded-xl bg-fresh-500 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateReport(r._id, 'DISMISSED')}
                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* 7. SUSPICIOUS ACTIVITY */}
        {tab === 'suspicious' && (
          <div className="space-y-5">
            {suspiciousQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              <>
                <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-extrabold text-navy-900">
                    Flagged Accounts & Repeated Cancellations
                  </h2>
                  {(suspiciousQ.data?.flaggedUsers || []).length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No flagged accounts detected.</p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {suspiciousQ.data.flaggedUsers.map((u: { id: string; name: string; suspiciousFlagsCount: number; reputation: { cancelledExchanges: number; disputedExchanges: number } }) => (
                        <div
                          key={u.id}
                          className="flex items-center justify-between rounded-xl bg-amber-50/70 px-3 py-2 text-xs"
                        >
                          <span className="font-bold text-navy-900">{u.name}</span>
                          <span className="text-amber-900">
                            Flags: {u.suspiciousFlagsCount} · Cancelled:{' '}
                            {u.reputation.cancelledExchanges} · Disputes:{' '}
                            {u.reputation.disputedExchanges}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 8. ANALYTICS */}
        {tab === 'analytics' && (
          <div>
            {analyticsQ.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-extrabold text-navy-900">Core Match Metrics</h2>
                  <div className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Match Success Rate</span>
                      <strong>{analyticsQ.data.matchSuccessRate}%</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Avg. Time to Accept</span>
                      <strong>{analyticsQ.data.avgMatchingTimeSeconds}s</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Repeat Exchanger Retention</span>
                      <strong>{analyticsQ.data.repeatUserRetentionPercent}%</strong>
                    </div>
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-extrabold text-navy-900">Requests by Direction</h2>
                  <div className="mt-4 space-y-2 text-sm">
                    {(analyticsQ.data.requestsByDirection || []).map((d: { _id: string; count: number; totalAmount: number }) => (
                      <div key={d._id} className="flex justify-between">
                        <span className="text-slate-600">{d._id}</span>
                        <strong>
                          {d.count} ({formatINR(d.totalAmount)})
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-extrabold text-navy-900">Top Geographic Demand</h2>
                  <div className="mt-4 space-y-2 text-xs">
                    {(analyticsQ.data.areaDemand || []).map((a: { _id: string; count: number }) => (
                      <div key={a._id} className="flex justify-between">
                        <span className="text-slate-600">{a._id}</span>
                        <strong>{a.count} requests</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 9. SYSTEM SETTINGS */}
        {tab === 'settings' && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
              <h2 className="text-sm font-extrabold text-navy-900">Active Platform Defaults</h2>
              {settingsQ.data && (
                <pre className="mt-3 overflow-x-auto rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                  {JSON.stringify(settingsQ.data.defaults, null, 2)}
                </pre>
              )}
            </div>

            <form
              onSubmit={handleSaveSetting}
              className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-soft"
            >
              <h2 className="text-sm font-extrabold text-navy-900">Update Setting Override</h2>
              <input
                value={settingKey}
                onChange={(e) => setSettingKey(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <textarea
                rows={3}
                value={settingVal}
                onChange={(e) => setSettingVal(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
              />
              <button
                type="submit"
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
              >
                Save Setting
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
