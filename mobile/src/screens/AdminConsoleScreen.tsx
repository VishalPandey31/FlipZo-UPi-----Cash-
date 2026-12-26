import { Ionicons } from '@expo/vector-icons';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE_URL } from '../config/env';
import { api, getAccessToken, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { downloadAndOpenComplaintPdf } from '../utils/complaintPdf';

interface KycSubmission {
  _id: string;
  status: string;
  userId?: {
    _id?: string;
    name?: string;
    phone?: string;
    email?: string;
    accountStatus?: 'ACTIVE' | 'SUSPENDED' | 'BANNED';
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
  reviewerNotes?: string;
  createdAt: string;
}

interface ComplaintItem {
  id: string;
  complaintCode: string;
  reasonCode: string;
  description: string;
  status: string;
  disputedAmount?: number;
  createdAt?: string;
  reporterName?: string;
  reporterPhone?: string;
  reporterEmail?: string;
  accusedName?: string;
  accusedPhone?: string;
  exchangeCode?: string;
  meetupArea?: string;
  pdfUrl?: string;
}

interface AdminUserItem {
  id: string;
  name: string;
  verifiedLegalName?: string;
  email?: string;
  phone: string;
  role: 'USER' | 'ADMIN' | 'SUPPORT';
  isAvailable: boolean;
  accountStatus: 'ACTIVE' | 'SUSPENDED' | 'BANNED';
  verificationStatus?: {
    emailVerified?: boolean;
    phoneVerified?: boolean;
    identityVerified?: boolean;
    liveSelfieVerified?: boolean;
    level?: string;
  };
  createdAt?: string;
}

export function AdminConsoleScreen({ navigation }: { navigation: { goBack: () => void } }) {
  const [tab, setTab] = useState<'overview' | 'users' | 'kyc' | 'complaints'>('overview');
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'verified' | 'blocked'>('all');
  const [userSearch, setUserSearch] = useState('');
  const [usersList, setUsersList] = useState<AdminUserItem[]>([]);
  const [overview, setOverview] = useState<{
    registeredUsers?: number;
    activeUsers?: number;
    pendingVerifications?: number;
    reportedDisputes?: number;
    openReports?: number;
    activeMatches?: number;
  } | null>(null);
  const [submissions, setSubmissions] = useState<KycSubmission[]>([]);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [complaintSearch, setComplaintSearch] = useState('');
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [preview, setPreview] = useState<{
    title: string;
    loading: boolean;
    imageUri?: string;
    error?: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadAdmin = useCallback(async () => {
    setErr('');
    try {
      const [ovRes, kycRes, compRes, usersRes] = await Promise.allSettled([
        api.get('/admin/overview'),
        api.get('/admin/verifications'),
        api.get('/admin/complaints'),
        api.get('/admin/users?limit=50'),
      ]);
      const errors: string[] = [];
      if (ovRes.status === 'fulfilled') {
        setOverview(ovRes.value.data?.data?.metrics || null);
      } else {
        errors.push(getApiErrorMessage(ovRes.reason));
      }
      if (usersRes.status === 'fulfilled') {
        setUsersList(usersRes.value.data?.data?.users || []);
      } else {
        errors.push(getApiErrorMessage(usersRes.reason));
      }
      if (kycRes.status === 'fulfilled') {
        const rawList: KycSubmission[] = kycRes.value.data?.data?.submissions || [];
        const seen = new Set<string>();
        setSubmissions(
          rawList.filter((item) => {
            const uid = item.userId?._id;
            if (!uid) return true;
            if (seen.has(uid)) return false;
            seen.add(uid);
            return true;
          })
        );
      } else {
        errors.push(getApiErrorMessage(kycRes.reason));
      }
      if (compRes.status === 'fulfilled') {
        setComplaints(compRes.value.data?.data?.complaints || []);
      } else {
        errors.push(getApiErrorMessage(compRes.reason));
      }
      if (errors.length > 0) setErr(errors[0]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAdmin();
    setRefreshing(false);
  };

  const reviewKyc = async (id: string, status: 'APPROVED' | 'REJECTED') => {
    if (busyId) return;
    if (status === 'REJECTED' && rejectReason.trim().length < 5) {
      setErr('Enter a specific rejection reason (min 5 characters).');
      return;
    }
    setErr('');
    setMsg('');
    setBusyId(id);
    try {
      await api.patch(`/admin/verifications/${id}`, {
        status,
        reviewerNotes:
          status === 'APPROVED'
            ? 'Approved via FlipZo Mobile Admin Console.'
            : rejectReason.trim(),
      });
      setRejectTargetId(null);
      setRejectReason('');
      setMsg(`KYC ${status.toLowerCase()}.`);
      await loadAdmin();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const toggleBlockUser = (targetUserId: string, label: string, currentStatus?: string) => {
    if (busyId) return;
    const isBlocked = currentStatus === 'BANNED' || currentStatus === 'SUSPENDED';
    Alert.alert(
      isBlocked ? `Unblock ${label}?` : `Block ${label}?`,
      isBlocked
        ? 'This user will regain access to FlipZo and matchmaking.'
        : 'This user will immediately be blocked from logging in, KYC, and trading.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: isBlocked ? 'Unblock User' : 'Block User',
          style: isBlocked ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              setErr('');
              setMsg('');
              setBusyId(targetUserId);
              try {
                await api.patch(`/admin/users/${targetUserId}/status`, {
                  accountStatus: isBlocked ? 'ACTIVE' : 'BANNED',
                  reason: isBlocked
                    ? 'Unblocked by Admin via KYC console.'
                    : 'Blocked by Admin via KYC console.',
                });
                setMsg(isBlocked ? `${label} unblocked.` : `${label} blocked.`);
                await loadAdmin();
              } catch (e) {
                setErr(getApiErrorMessage(e));
              } finally {
                setBusyId(null);
              }
            })();
          },
        },
      ]
    );
  };

  const openAsset = async (
    submissionId: string,
    kind: 'document' | 'pan' | 'selfie',
    label: string
  ) => {
    setPreview({ title: label, loading: true });
    const token = await getAccessToken();
    if (!token) {
      setPreview({
        title: label,
        loading: false,
        error: 'Admin session expired. Sign in again to view encrypted KYC photos.',
      });
      return;
    }

    const url = `${API_BASE_URL}/verification/kyc-asset/${submissionId}/${kind}`;
    const baseDir = LegacyFileSystem.cacheDirectory || LegacyFileSystem.documentDirectory;
    if (!baseDir) {
      setPreview({
        title: label,
        loading: false,
        error: 'Device storage unavailable for previewing encrypted KYC media.',
      });
      return;
    }

    try {
      const destUri = `${baseDir}kyc-${submissionId}-${kind}-${Date.now()}.img`;
      const dl = await LegacyFileSystem.downloadAsync(url, destUri, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (dl.status >= 200 && dl.status < 300) {
        setPreview({ title: label, loading: false, imageUri: dl.uri });
        return;
      }

      let errMsg = `Could not load ${label} (HTTP ${dl.status}).`;
      try {
        const raw = await LegacyFileSystem.readAsStringAsync(dl.uri);
        const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
        errMsg = parsed?.error?.message || parsed?.message || errMsg;
      } catch {
        // Fallback to HTTP status message
      }
      setPreview({ title: label, loading: false, error: errMsg });
    } catch {
      setPreview({
        title: label,
        loading: false,
        error: 'Network error while fetching encrypted KYC photo. Please try again.',
      });
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return usersList.filter((u) => {
      if (userFilter === 'active' && !(u.accountStatus === 'ACTIVE' && u.isAvailable)) {
        return false;
      }
      if (userFilter === 'verified' && !u.verificationStatus?.identityVerified) {
        return false;
      }
      if (
        userFilter === 'blocked' &&
        u.accountStatus !== 'BANNED' &&
        u.accountStatus !== 'SUSPENDED'
      ) {
        return false;
      }
      if (!q) return true;
      return [u.name, u.verifiedLegalName, u.phone, u.email, u.role]
        .filter(Boolean)
        .some((f) => String(f).toLowerCase().includes(q));
    });
  }, [userFilter, userSearch, usersList]);

  const filteredComplaints = useMemo(() => {
    const q = complaintSearch.trim().toLowerCase();
    if (!q) return complaints;
    return complaints.filter((c) =>
      [
        c.complaintCode,
        c.reasonCode,
        c.description,
        c.reporterName,
        c.reporterPhone,
        c.reporterEmail,
        c.accusedName,
        c.accusedPhone,
        c.exchangeCode,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q))
    );
  }, [complaintSearch, complaints]);

  const handleDownloadPdf = async (c: ComplaintItem) => {
    setDownloadingPdfId(c.id);
    try {
      await downloadAndOpenComplaintPdf(c.pdfUrl || c.id, c.complaintCode);
    } catch (e) {
      Alert.alert('PDF Download Failed', getApiErrorMessage(e));
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const resolveComplaint = async (
    complaintId: string,
    decision: 'CONFIRM_SCAM_BAN' | 'FALSE_CLAIM_REJECTED'
  ) => {
    setErr('');
    try {
      await api.post(`/admin/complaints/${complaintId}/resolve`, {
        decision,
        adminNotes: `Resolved via FlipZo Mobile Admin (${decision})`,
      });
      setMsg(`Complaint resolved (${decision}).`);
      await loadAdmin();
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Admin Dashboard</Text>
          {overview ? (
            <Text style={styles.sub}>
              Users: {overview.registeredUsers ?? 0} · Pending KYC: {overview.pendingVerifications ?? 0}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.tabRow}>
        <Pressable
          onPress={() => setTab('overview')}
          style={[styles.tabPill, tab === 'overview' && styles.tabPillActive]}
        >
          <Text style={[styles.tabText, tab === 'overview' && { color: '#FFF' }]}>Overview</Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('users')}
          style={[styles.tabPill, tab === 'users' && styles.tabPillActive]}
        >
          <Text style={[styles.tabText, tab === 'users' && { color: '#FFF' }]}>
            Users ({usersList.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('kyc')}
          style={[styles.tabPill, tab === 'kyc' && styles.tabPillActive]}
        >
          <Text style={[styles.tabText, tab === 'kyc' && { color: '#FFF' }]}>
            KYC ({submissions.filter((s) => s.status === 'PENDING').length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('complaints')}
          style={[styles.tabPill, tab === 'complaints' && styles.tabPillActive]}
        >
          <Text style={[styles.tabText, tab === 'complaints' && { color: '#FFF' }]}>
            Reports ({complaints.length})
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        {err ? <Text style={styles.errText}>{err}</Text> : null}
        {msg ? <Text style={styles.okText}>{msg}</Text> : null}

        {loading ? (
          <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 40 }} />
        ) : tab === 'overview' ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                onPress={() => {
                  setUserFilter('all');
                  setTab('users');
                }}
                style={[styles.kpiTile, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
              >
                <View style={styles.kpiTopRow}>
                  <Text style={styles.kpiLabel}>Total Users</Text>
                  <Ionicons name="chevron-forward" size={14} color="#059669" />
                </View>
                <Text style={styles.kpiValue}>{overview?.registeredUsers ?? 0}</Text>
                <Text style={styles.kpiHint}>Tap to view all</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setUserFilter('active');
                  setTab('users');
                }}
                style={[styles.kpiTile, { backgroundColor: '#F5F3FF', borderColor: '#DDD6FE' }]}
              >
                <View style={styles.kpiTopRow}>
                  <Text style={styles.kpiLabel}>Active Today</Text>
                  <Ionicons name="chevron-forward" size={14} color={Colors.primary} />
                </View>
                <Text style={styles.kpiValue}>{overview?.activeUsers ?? 0}</Text>
                <Text style={styles.kpiHint}>Tap to view online</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              {[
                { label: 'Pending KYC', val: overview?.pendingVerifications ?? 0 },
                { label: 'Disputes', val: overview?.reportedDisputes ?? 0 },
                { label: 'Open Reports', val: overview?.openReports ?? 0 },
                { label: 'Active Matches', val: overview?.activeMatches ?? 0 },
              ].map((row, idx) => (
                <View key={row.label} style={[styles.kpiRow, idx > 0 && styles.kpiRowBorder]}>
                  <Text style={styles.cardTitle}>{row.label}</Text>
                  <Text style={styles.kpiRowVal}>{row.val}</Text>
                </View>
              ))}
            </View>

            <Pressable onPress={() => setTab('kyc')} style={styles.reviewKycBtn}>
              <Text style={styles.reviewKycText}>Review KYC →</Text>
            </Pressable>
          </View>
        ) : tab === 'users' ? (
          <View style={{ gap: 12 }}>
            <View style={styles.searchBarWrap}>
              <Ionicons name="search" size={16} color="#64748B" />
              <TextInput
                value={userSearch}
                onChangeText={setUserSearch}
                placeholder="Search users by name, phone, email..."
                placeholderTextColor="#94A3B8"
                style={styles.searchInput}
              />
              {userSearch ? (
                <Pressable onPress={() => setUserSearch('')}>
                  <Ionicons name="close-circle" size={17} color="#94A3B8" />
                </Pressable>
              ) : null}
            </View>

            <View style={styles.filterRow}>
              {[
                { key: 'all' as const, label: `All (${usersList.length})` },
                {
                  key: 'active' as const,
                  label: `Active (${usersList.filter((u) => u.accountStatus === 'ACTIVE' && u.isAvailable).length})`,
                },
                {
                  key: 'verified' as const,
                  label: `KYC OK (${usersList.filter((u) => u.verificationStatus?.identityVerified).length})`,
                },
                {
                  key: 'blocked' as const,
                  label: `Blocked (${usersList.filter((u) => u.accountStatus !== 'ACTIVE').length})`,
                },
              ].map((chip) => (
                <Pressable
                  key={chip.key}
                  onPress={() => setUserFilter(chip.key)}
                  style={[styles.filterPill, userFilter === chip.key && styles.filterPillActive]}
                >
                  <Text
                    style={[
                      styles.filterPillText,
                      userFilter === chip.key && { color: '#FFF' },
                    ]}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {filteredUsers.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.meta}>No users match this filter.</Text>
              </View>
            ) : (
              filteredUsers.map((u) => {
                const isBlocked = u.accountStatus !== 'ACTIVE';
                const kycDone = Boolean(u.verificationStatus?.identityVerified);
                const displayName = u.verifiedLegalName || u.name;
                return (
                  <View key={u.id} style={styles.card}>
                    <View style={styles.cardHead}>
                      <Text style={styles.cardTitle}>{displayName}</Text>
                      <View style={styles.chipRow}>
                        {u.role !== 'USER' ? (
                          <Text style={styles.roleChip}>{u.role}</Text>
                        ) : null}
                        <Text style={u.isAvailable && !isBlocked ? styles.onlineChip : styles.offlineChip}>
                          {isBlocked ? 'BLOCKED' : u.isAvailable ? 'ONLINE' : 'OFFLINE'}
                        </Text>
                        <Text style={kycDone ? styles.kycOkChip : styles.kycNoChip}>
                          {kycDone ? 'KYC OK' : 'NO KYC'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.meta}>
                      {u.phone || 'No phone'}
                      {u.email ? ` · ${u.email}` : ''}
                    </Text>
                    <Text style={styles.meta}>
                      Phone OTP: {u.verificationStatus?.phoneVerified ? 'Yes' : 'No'} · Gmail OTP:{' '}
                      {u.verificationStatus?.emailVerified ? 'Yes' : 'No'}
                      {u.createdAt ? ` · Joined ${new Date(u.createdAt).toLocaleDateString()}` : ''}
                    </Text>
                    {u.role !== 'ADMIN' ? (
                      <Pressable
                        onPress={() => void toggleBlockUser(u.id, displayName, u.accountStatus)}
                        disabled={busyId === u.id}
                        style={isBlocked ? styles.unblockBtn : styles.blockBtn}
                      >
                        <Ionicons
                          name={isBlocked ? 'lock-open-outline' : 'ban-outline'}
                          size={15}
                          color="#FFF"
                        />
                        <Text style={styles.btnText}>
                          {busyId === u.id
                            ? 'Updating...'
                            : isBlocked
                              ? 'Unblock User'
                              : 'Block User'}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        ) : tab === 'kyc' ? (
          submissions.map((s) => {
            const targetUid = s.userId?._id;
            const userLabel = s.kycSummary?.legalName || s.userId?.name || 'User';
            const isBlocked =
              s.userId?.accountStatus === 'BANNED' || s.userId?.accountStatus === 'SUSPENDED';

            return (
              <View key={s._id} style={styles.card}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle}>{userLabel}</Text>
                  <View style={styles.chipRow}>
                    {isBlocked ? <Text style={styles.blockedChip}>BLOCKED</Text> : null}
                    <Text style={styles.statusChip}>{s.status}</Text>
                  </View>
                </View>
              <Text style={styles.meta}>
                {s.userId?.phone || ''} · {s.userId?.email || ''}
              </Text>
              <Text style={styles.meta}>
                Aadhaar: {s.kycSummary?.maskedAadhaar || 'N/A'} · PAN: {s.kycSummary?.maskedPan || 'N/A'}
              </Text>

              <View style={styles.assetRow}>
                {s.kycSummary?.hasDocumentAsset && (
                  <Pressable
                    onPress={() => void openAsset(s._id, 'document', 'Aadhaar Photo')}
                    style={styles.assetBtn}
                  >
                    <Text style={styles.assetBtnText}>Aadhaar Photo</Text>
                  </Pressable>
                )}
                {s.kycSummary?.hasPanAsset && (
                  <Pressable
                    onPress={() => void openAsset(s._id, 'pan', 'PAN Photo')}
                    style={styles.assetBtn}
                  >
                    <Text style={styles.assetBtnText}>PAN Photo</Text>
                  </Pressable>
                )}
                {s.kycSummary?.hasSelfieAsset && (
                  <Pressable
                    onPress={() => void openAsset(s._id, 'selfie', 'Live Selfie')}
                    style={styles.assetBtn}
                  >
                    <Text style={styles.assetBtnText}>Live Selfie</Text>
                  </Pressable>
                )}
              </View>

              {(s.status === 'PENDING' || s.status === 'APPROVED') && (
                <>
                  {rejectTargetId === s._id && (
                    <TextInput
                      value={rejectReason}
                      onChangeText={setRejectReason}
                      placeholder="Enter specific reason (e.g. Blurry PAN or name mismatch)"
                      style={styles.input}
                    />
                  )}
                  <View style={styles.actionRow}>
                    {s.status === 'PENDING' && (
                      <Pressable
                        onPress={() => void reviewKyc(s._id, 'APPROVED')}
                        disabled={busyId === s._id}
                        style={styles.approveBtn}
                      >
                        <Text style={styles.btnText}>Approve KYC</Text>
                      </Pressable>
                    )}
                    {rejectTargetId === s._id ? (
                      <Pressable
                        onPress={() => void reviewKyc(s._id, 'REJECTED')}
                        disabled={busyId === s._id}
                        style={styles.rejectBtn}
                      >
                        <Text style={styles.btnText}>Confirm Reject</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() => {
                          setRejectTargetId(s._id);
                          setRejectReason('');
                        }}
                        style={styles.rejectBtn}
                      >
                        <Text style={styles.btnText}>
                          {s.status === 'APPROVED' ? 'Revoke & Reject KYC' : 'Reject'}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </>
              )}

              {targetUid ? (
                <Pressable
                  onPress={() => void toggleBlockUser(targetUid, userLabel, s.userId?.accountStatus)}
                  disabled={busyId === targetUid}
                  style={isBlocked ? styles.unblockBtn : styles.blockBtn}
                >
                  <Ionicons
                    name={isBlocked ? 'lock-open-outline' : 'ban-outline'}
                    size={15}
                    color="#FFF"
                  />
                  <Text style={styles.btnText}>
                    {busyId === targetUid
                      ? 'Updating...'
                      : isBlocked
                        ? 'Unblock User'
                        : 'Block User'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            );
          })
        ) : (
          <View style={{ gap: 12 }}>
            <View style={styles.searchBarWrap}>
              <Ionicons name="search" size={16} color="#64748B" />
              <TextInput
                value={complaintSearch}
                onChangeText={setComplaintSearch}
                placeholder="Search by victim name, phone, accused, case ID..."
                placeholderTextColor="#94A3B8"
                style={styles.searchInput}
              />
              {complaintSearch ? (
                <Pressable onPress={() => setComplaintSearch('')}>
                  <Ionicons name="close-circle" size={17} color="#94A3B8" />
                </Pressable>
              ) : null}
            </View>

            {filteredComplaints.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.meta}>
                  {complaintSearch ? 'No complaints match your search.' : 'No active fraud complaints right now.'}
                </Text>
              </View>
            ) : (
              filteredComplaints.map((c) => (
                <View key={c.id} style={styles.card}>
                  <View style={styles.cardHead}>
                    <Text style={styles.cardTitle}>
                      {c.complaintCode} · {c.reasonCode}
                    </Text>
                    <Text style={styles.statusChip}>{c.status}</Text>
                  </View>
                  {c.createdAt ? (
                    <Text style={styles.meta}>
                      Filed: {new Date(c.createdAt).toLocaleString()}
                      {c.exchangeCode ? ` · ${c.exchangeCode}` : ''}
                    </Text>
                  ) : null}
                  <Text style={styles.meta}>
                    Victim: {c.reporterName || 'FlipZo User'}
                    {c.reporterPhone ? ` (${c.reporterPhone})` : ''}
                    {c.reporterEmail ? ` · ${c.reporterEmail}` : ''}
                  </Text>
                  <Text style={styles.meta}>
                    Accused: {c.accusedName || 'Under Investigation'}
                    {c.accusedPhone ? ` (${c.accusedPhone})` : ''}
                    {c.disputedAmount ? ` · Amount: ${formatINR(c.disputedAmount)}` : ''}
                  </Text>
                  <Text style={[styles.meta, { color: Colors.navy, fontWeight: '600' }]}>
                    Query: {c.description}
                  </Text>

                  <Pressable
                    onPress={() => void handleDownloadPdf(c)}
                    disabled={downloadingPdfId === c.id}
                    style={styles.pdfDownloadBtn}
                  >
                    <Ionicons name="document-text-outline" size={15} color="#FFF" />
                    <Text style={styles.btnText}>
                      {downloadingPdfId === c.id ? 'Downloading PDF...' : 'Download Case Dossier PDF'}
                    </Text>
                  </Pressable>

                  {c.status !== 'RESOLVED' && (
                    <View style={styles.actionRow}>
                      <Pressable
                        onPress={() => void resolveComplaint(c.id, 'CONFIRM_SCAM_BAN')}
                        style={styles.rejectBtn}
                      >
                        <Text style={styles.btnText}>Ban Accused</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void resolveComplaint(c.id, 'FALSE_CLAIM_REJECTED')}
                        style={styles.approveBtn}
                      >
                        <Text style={styles.btnText}>Reject Fake Claim</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>

      <Modal visible={Boolean(preview)} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{preview?.title || 'KYC Document'}</Text>
            <Pressable onPress={() => setPreview(null)} hitSlop={10}>
              <Ionicons name="close-circle" size={34} color="#FFF" />
            </Pressable>
          </View>

          {preview?.loading ? (
            <View style={styles.modalStateCard}>
              <ActivityIndicator size="large" color="#FFF" />
              <Text style={styles.modalStateText}>Decrypting & loading {preview.title}...</Text>
            </View>
          ) : preview?.error ? (
            <View style={styles.modalStateCard}>
              <Ionicons name="alert-circle-outline" size={40} color="#FCA5A5" />
              <Text style={styles.modalStateTitle}>Photo Unavailable</Text>
              <Text style={styles.modalStateText}>{preview.error}</Text>
            </View>
          ) : preview?.imageUri ? (
            <Image
              source={{ uri: preview.imageUri }}
              style={styles.previewImg}
              resizeMode="contain"
              onError={() =>
                setPreview((prev) =>
                  prev
                    ? {
                        ...prev,
                        loading: false,
                        imageUri: undefined,
                        error: 'Downloaded KYC file could not be decoded as an image. Ask user to re-submit KYC.',
                      }
                    : null
                )
              }
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  title: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  sub: { fontSize: 11, color: Colors.textMuted },
  tabRow: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: '#FFF' },
  tabPill: { flex: 1, paddingVertical: 9, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center' },
  tabPillActive: { backgroundColor: Colors.primary },
  tabText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  scroll: { padding: 14, gap: 12, paddingBottom: 32 },
  errText: { backgroundColor: Colors.dangerBg, color: Colors.danger, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  okText: { backgroundColor: Colors.successBg, color: Colors.success, padding: 10, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 14, gap: 8, borderWidth: 1, borderColor: Colors.border },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontSize: 14, fontWeight: '900', color: Colors.navy },
  statusChip: { fontSize: 10, fontWeight: '900', color: Colors.primaryDark, backgroundColor: Colors.primaryLight, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 99 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  blockedChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#991B1B',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
  },
  meta: { fontSize: 12, color: Colors.textMuted },
  assetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  assetBtn: { backgroundColor: '#F1F5F9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  assetBtnText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, color: Colors.navy },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  approveBtn: { flex: 1, backgroundColor: '#10B981', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  rejectBtn: { flex: 1, backgroundColor: '#E11D48', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  blockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 2,
  },
  unblockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 2,
  },
  btnText: { color: '#FFF', fontWeight: '800', fontSize: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.94)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  modalHeader: {
    position: 'absolute',
    top: 48,
    left: 20,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#FFF' },
  previewImg: { width: '100%', height: '75%' },
  modalStateCard: {
    maxWidth: 340,
    backgroundColor: 'rgba(30,41,59,0.95)',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  modalStateTitle: { fontSize: 15, fontWeight: '900', color: '#FFF' },
  modalStateText: { fontSize: 13, color: '#E2E8F0', textAlign: 'center', lineHeight: 19 },
  kpiTile: { flex: 1, borderRadius: 18, padding: 16, borderWidth: 1, gap: 4 },
  kpiTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kpiLabel: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
  kpiValue: { fontSize: 24, fontWeight: '900', color: Colors.navy },
  kpiHint: { fontSize: 10, fontWeight: '700', color: Colors.textMuted },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterPillActive: { backgroundColor: Colors.navy, borderColor: Colors.navy },
  filterPillText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  roleChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#6D28D9',
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  onlineChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#065F46',
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  offlineChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#475569',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  kycOkChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#047857',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  kycNoChip: {
    fontSize: 10,
    fontWeight: '900',
    color: '#B45309',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  kpiRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  kpiRowBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  kpiRowVal: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  reviewKycBtn: { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  reviewKycText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  searchInput: { flex: 1, fontSize: 13, color: Colors.navy, paddingVertical: 2 },
  pdfDownloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 4,
  },
});
