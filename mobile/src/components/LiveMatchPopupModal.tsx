import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { navigationRef } from '../../App';
import { resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { CandidateMatch, ExchangeDirection, PublicUser } from '../types';

export type DispatchPopupPayload =
  | {
      kind: 'BROADCAST_REQUEST';
      requestId: string;
      peer: PublicUser;
      direction: ExchangeDirection;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      areaLabel?: string;
      note?: string;
    }
  | {
      kind: 'COMPATIBLE_MATCH';
      targetRequestId: string;
      requesterRequestId: string;
      peer: PublicUser;
      direction: ExchangeDirection;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      matchScore?: number;
      areaLabel?: string;
    }
  | {
      kind: 'MATCH_INVITATION';
      matchId: string;
      peer: PublicUser;
      direction: ExchangeDirection;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      matchScore?: number;
      areaLabel?: string;
    }
  | {
      kind: 'MATCH_ACCEPTED';
      matchId: string;
      peer?: PublicUser;
      direction?: ExchangeDirection;
      amount: number;
      distanceKm?: number;
      etaMinutes?: number;
      areaLabel?: string;
      exchangeCode?: string;
    };

type MatchFoundListener = (found: boolean) => void;
const foundListeners = new Set<MatchFoundListener>();
let popupOpener: ((p: DispatchPopupPayload) => void) | null = null;
let popupDismissHook: (() => void) | null = null;

export function dismissActiveDispatchPopup(): void {
  popupDismissHook?.();
}

export function subscribeMatchFound(cb: MatchFoundListener): () => void {
  foundListeners.add(cb);
  return () => {
    foundListeners.delete(cb);
  };
}

export function notifyMatchFoundState(found: boolean): void {
  foundListeners.forEach((fn) => fn(found));
}

export function triggerDispatchPopup(payload: DispatchPopupPayload): void {
  notifyMatchFoundState(true);
  popupOpener?.(payload);
}

export function LiveMatchPopupModal() {
  const { isAuthenticated, user, kycPromptVisible } = useAuth();
  const { socket } = useSocket();
  const [popup, setPopup] = useState<DispatchPopupPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const dismissedKeysRef = useRef<Set<string>>(new Set());

  const isRouteBlockedForPopup = useCallback(() => {
    if (kycPromptVisible) return true;
    if (!navigationRef.isReady()) return false;
    const currentRoute = navigationRef.getCurrentRoute()?.name;
    return (
      currentRoute === 'VerificationGate' ||
      currentRoute === 'MatchRoom' ||
      currentRoute === 'Settings' ||
      currentRoute === 'AdminConsole'
    );
  }, [kycPromptVisible]);

  const showPopup = useCallback((next: DispatchPopupPayload) => {
    if (isRouteBlockedForPopup()) return;
    if (
      !user?.isAvailable &&
      (next.kind === 'BROADCAST_REQUEST' || next.kind === 'COMPATIBLE_MATCH')
    ) {
      return;
    }
    const key =
      next.kind === 'BROADCAST_REQUEST'
        ? `bc:${next.requestId}`
        : next.kind === 'COMPATIBLE_MATCH'
          ? `cm:${next.targetRequestId}`
          : next.kind === 'MATCH_INVITATION'
            ? `inv:${next.matchId}`
            : `acc:${next.matchId}`;
    if (dismissedKeysRef.current.has(key)) return;
    setErr('');
    setAvatarFailed(false);
    setPopup(next);
    notifyMatchFoundState(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  }, [isRouteBlockedForPopup, user?.isAvailable]);

  useEffect(() => {
    popupOpener = showPopup;
    popupDismissHook = () => setPopup(null);
    return () => {
      if (popupOpener === showPopup) popupOpener = null;
      popupDismissHook = null;
    };
  }, [showPopup]);

  useEffect(() => {
    if (kycPromptVisible) {
      setPopup(null);
    }
  }, [kycPromptVisible]);

  // Real-time Socket.IO Listeners (Rapido / Uber / Blinkit dispatch events)
  useEffect(() => {
    if (!socket || !isAuthenticated) return;

    const onBroadcast = (d: {
      requestId: string;
      requester: PublicUser;
      direction: ExchangeDirection;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      areaLabel?: string;
      note?: string;
    }) => {
      if (!d?.requestId || !d?.requester) return;
      if (d.requester.id === user?.id) return;
      showPopup({
        kind: 'BROADCAST_REQUEST',
        requestId: d.requestId,
        peer: d.requester,
        direction: d.direction,
        amount: d.amount,
        distanceKm: d.distanceKm,
        etaMinutes: d.etaMinutes,
        areaLabel: d.areaLabel,
        note: d.note,
      });
    };

    const onCompatible = (d: {
      requestId: string;
      requesterRequestId?: string;
      requester?: PublicUser;
      direction: ExchangeDirection;
      agreedAmount?: number;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      matchScore?: number;
      areaLabel?: string;
    }) => {
      if (!d?.requestId || !d?.requesterRequestId || !d?.requester) return;
      if (d.requester.id === user?.id) return;
      showPopup({
        kind: 'COMPATIBLE_MATCH',
        targetRequestId: d.requestId,
        requesterRequestId: d.requesterRequestId,
        peer: d.requester,
        direction: d.direction,
        amount: d.agreedAmount || d.amount,
        distanceKm: d.distanceKm,
        etaMinutes: d.etaMinutes,
        matchScore: d.matchScore,
        areaLabel: d.areaLabel,
      });
    };

    const onInvitation = (d: {
      matchId: string;
      requester: PublicUser;
      direction: ExchangeDirection;
      agreedAmount: number;
      distanceKm: number;
      etaMinutes?: number;
      matchScore?: number;
      areaLabel?: string;
    }) => {
      if (!d?.matchId || !d?.requester) return;
      showPopup({
        kind: 'MATCH_INVITATION',
        matchId: d.matchId,
        peer: d.requester,
        direction: d.direction,
        amount: d.agreedAmount,
        distanceKm: d.distanceKm,
        etaMinutes: d.etaMinutes,
        matchScore: d.matchScore,
        areaLabel: d.areaLabel,
      });
    };

    const onAccepted = (d: {
      matchId: string;
      counterparty?: PublicUser;
      direction?: ExchangeDirection;
      agreedAmount: number;
      distanceKm?: number;
      etaMinutes?: number;
      areaLabel?: string;
      exchangeCode?: string;
    }) => {
      if (!d?.matchId) return;
      showPopup({
        kind: 'MATCH_ACCEPTED',
        matchId: d.matchId,
        peer: d.counterparty,
        direction: d.direction,
        amount: d.agreedAmount,
        distanceKm: d.distanceKm,
        etaMinutes: d.etaMinutes,
        areaLabel: d.areaLabel,
        exchangeCode: d.exchangeCode,
      });
    };

    socket.on('rapido:broadcast_request', onBroadcast);
    socket.on('nearby:compatible_request', onCompatible);
    socket.on('match:invitation', onInvitation);
    socket.on('match:accepted', onAccepted);
    return () => {
      socket.off('rapido:broadcast_request', onBroadcast);
      socket.off('nearby:compatible_request', onCompatible);
      socket.off('match:invitation', onInvitation);
      socket.off('match:accepted', onAccepted);
    };
  }, [isAuthenticated, showPopup, socket, user?.id]);

  // 5s Smart Background Dispatch Fallback (catches invitations, compatible matches & nearby broadcasts on both phones)
  useEffect(() => {
    if (!isAuthenticated) return;
    const poll = async () => {
      if (popup || isRouteBlockedForPopup()) return;
      try {
        const [invRes, reqRes, bcRes] = await Promise.all([
          api.get('/matches/invitations').catch(() => null),
          api.get('/requests/active').catch(() => null),
          user?.isAvailable ? api.get('/requests/nearby-broadcasts').catch(() => null) : Promise.resolve(null),
        ]);
        const invites = (invRes?.data?.data?.invitations || []) as Array<{
          id: string;
          role: string;
          agreedAmount: number;
          distanceKm: number;
          matchScore?: number;
          direction: ExchangeDirection;
          requester: PublicUser;
        }>;
        const incomingInv = invites.find((i) => i.role === 'RECEIVER');
        if (incomingInv) {
          showPopup({
            kind: 'MATCH_INVITATION',
            matchId: incomingInv.id,
            peer: incomingInv.requester,
            direction: incomingInv.direction,
            amount: incomingInv.agreedAmount,
            distanceKm: incomingInv.distanceKm,
            matchScore: incomingInv.matchScore,
          });
          return;
        }

        const activeReq = reqRes?.data?.data?.request as { id?: string } | null;
        const candidates = (reqRes?.data?.data?.candidates || []) as CandidateMatch[];
        if (activeReq?.id && candidates.length > 0) {
          const best = candidates[0];
          showPopup({
            kind: 'COMPATIBLE_MATCH',
            targetRequestId: best.requestId,
            requesterRequestId: activeReq.id,
            peer: best.user,
            direction: best.direction,
            amount: best.agreedAmount,
            distanceKm: best.distanceKm,
            etaMinutes: best.etaMinutes,
            matchScore: best.matchScore,
            areaLabel: best.areaLabel,
          });
          return;
        }

        const broadcasts = (bcRes?.data?.data?.broadcasts || []) as Array<{
          requestId: string;
          requester: PublicUser;
          direction: ExchangeDirection;
          amount: number;
          distanceKm: number;
          etaMinutes?: number;
          areaLabel?: string;
          note?: string;
        }>;
        if (broadcasts.length > 0) {
          const b = broadcasts[0];
          if (b.requester?.id && b.requester.id !== user?.id) {
            showPopup({
              kind: 'BROADCAST_REQUEST',
              requestId: b.requestId,
              peer: b.requester,
              direction: b.direction,
              amount: b.amount,
              distanceKm: b.distanceKm,
              etaMinutes: b.etaMinutes,
              areaLabel: b.areaLabel,
              note: b.note,
            });
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    const initialDelay = setTimeout(() => void poll(), 3500);
    const timer = setInterval(() => void poll(), 15000);
    return () => {
      clearTimeout(initialDelay);
      clearInterval(timer);
    };
  }, [isAuthenticated, isRouteBlockedForPopup, popup, showPopup, user?.id, user?.isAvailable]);

  const dismissKey = (p: DispatchPopupPayload) => {
    const key =
      p.kind === 'BROADCAST_REQUEST'
        ? `bc:${p.requestId}`
        : p.kind === 'COMPATIBLE_MATCH'
          ? `cm:${p.targetRequestId}`
          : p.kind === 'MATCH_INVITATION'
            ? `inv:${p.matchId}`
            : `acc:${p.matchId}`;
    dismissedKeysRef.current.add(key);
  };

  const handleDecline = async () => {
    if (!popup || busy) return;
    setBusy(true);
    setErr('');
    try {
      dismissKey(popup);
      if (popup.kind === 'BROADCAST_REQUEST') {
        await api.post(`/requests/${popup.requestId}/reject-broadcast`).catch(() => undefined);
      } else if (popup.kind === 'MATCH_INVITATION') {
        await api.post(`/matches/${popup.matchId}/reject`).catch(() => undefined);
      } else if (popup.kind === 'MATCH_ACCEPTED') {
        await api
          .post(`/matches/${popup.matchId}/cancel`, { reason: 'Declined on match popup' })
          .catch(() => undefined);
      }
      setPopup(null);
      notifyMatchFoundState(false);
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async () => {
    if (!popup || busy) return;
    setBusy(true);
    setErr('');
    try {
      if (popup.kind === 'BROADCAST_REQUEST') {
        let gps: { latitude?: number; longitude?: number } = {};
        try {
          const perm = await Location.getForegroundPermissionsAsync();
          if (perm.granted) {
            const pos = await Location.getLastKnownPositionAsync();
            if (pos) gps = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          }
        } catch {
          // Optional GPS
        }
        const res = await api.post(`/requests/${popup.requestId}/accept-broadcast`, {
          ...gps,
          areaLabel: popup.areaLabel || 'Meetup Area',
        });
        const matchId = res.data.data.match.id as string;
        dismissKey(popup);
        setPopup(null);
        if (navigationRef.isReady()) {
          navigationRef.navigate('MatchRoom', { matchId });
        }
      } else if (popup.kind === 'COMPATIBLE_MATCH') {
        const res = await api.post('/matching/invite', {
          requesterRequestId: popup.requesterRequestId,
          targetRequestId: popup.targetRequestId,
        });
        const matchObj = res.data?.data?.match as { id?: string; status?: string } | undefined;
        dismissKey(popup);
        setPopup(null);
        if (navigationRef.isReady()) {
          if (matchObj?.id && matchObj?.status === 'ACCEPTED') {
            navigationRef.navigate('MatchRoom', { matchId: matchObj.id });
          } else {
            navigationRef.navigate('CreateRequest');
          }
        }
      } else if (popup.kind === 'MATCH_INVITATION') {
        await api.post(`/matches/${popup.matchId}/accept`);
        const matchId = popup.matchId;
        dismissKey(popup);
        setPopup(null);
        if (navigationRef.isReady()) {
          navigationRef.navigate('MatchRoom', { matchId });
        }
      } else if (popup.kind === 'MATCH_ACCEPTED') {
        const matchId = popup.matchId;
        dismissKey(popup);
        setPopup(null);
        if (navigationRef.isReady()) {
          navigationRef.navigate('MatchRoom', { matchId });
        }
      }
    } catch (e) {
      const errCode = axios.isAxiosError(e)
        ? (e.response?.data as { error?: { code?: string } } | undefined)?.error?.code
        : undefined;
      if (errCode === 'KYC_GATE_INCOMPLETE') {
        dismissKey(popup);
        setPopup(null);
        return;
      }
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!popup) return null;

  const peer = popup.peer;
  const peerName = peer?.verifiedLegalName || peer?.name || 'Verified FlipZo Peer';
  const peerAvatarUrl = resolveMediaUrl(peer?.profileImage);
  const kycOk = Boolean(peer?.verificationStatus?.identityVerified);
  const kycLevel = peer?.verificationStatus?.level || (kycOk ? 'VERIFIED' : 'BASIC');
  const matchScoreText =
    'matchScore' in popup && typeof popup.matchScore === 'number'
      ? `${Math.round(popup.matchScore)}% Match`
      : null;
  const completedSwaps = peer?.reputation?.completedExchanges ?? 0;
  const distText =
    popup.distanceKm !== undefined ? `${popup.distanceKm.toFixed(1)} km away` : 'Nearby verified zone';
  const rawEta =
    popup.etaMinutes !== undefined
      ? popup.etaMinutes
      : popup.distanceKm !== undefined
        ? Math.max(2, Math.round(popup.distanceKm * 12))
        : 0;
  const etaText =
    rawEta > 0
      ? rawEta >= 60
        ? `~${Math.floor(rawEta / 60)}h ${rawEta % 60}m transit`
        : popup.distanceKm !== undefined && popup.distanceKm > 3
          ? `~${rawEta} min away`
          : `~${rawEta} min walk`
      : '';

  const badgeTitle =
    popup.kind === 'MATCH_ACCEPTED'
      ? '🎉 MATCH CONFIRMED!'
      : popup.kind === 'MATCH_INVITATION'
        ? '🤝 NEW MATCH INVITATION'
        : '⚡ NEW MATCH FOUND';

  const acceptLabel =
    popup.kind === 'MATCH_ACCEPTED'
      ? 'Open Match Room →'
      : popup.kind === 'COMPATIBLE_MATCH'
        ? 'Accept & Send Invite'
        : 'Accept Match';

  const declineLabel = popup.kind === 'MATCH_ACCEPTED' ? 'Decline (Cancel)' : 'Decline';

  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) void handleDecline();
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badgeTitle}</Text>
          </View>

          <View style={styles.peerRow}>
            {peerAvatarUrl && !avatarFailed ? (
              <Image
                source={{ uri: peerAvatarUrl }}
                style={styles.avatarImg}
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarInitial}>{peerName[0]?.toUpperCase() || 'F'}</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.peerName} numberOfLines={1}>
                  {peerName}
                </Text>
                {kycOk ? <Ionicons name="shield-checkmark" size={16} color="#059669" /> : null}
                <View style={[styles.kycPill, !kycOk && { backgroundColor: '#FEF3C7' }]}>
                  <Text style={[styles.kycPillText, !kycOk && { color: '#92400E' }]}>
                    {kycOk ? 'KYC Verified' : kycLevel}
                  </Text>
                </View>
              </View>
              <View style={styles.statsRow}>
                <View style={styles.starChip}>
                  <Ionicons name="star" size={12} color="#D97706" />
                  <Text style={styles.starText}>{peer?.reputation?.score?.toFixed(1) || '5.0'}</Text>
                </View>
                <Text style={styles.statText}>{completedSwaps} swaps completed</Text>
                {matchScoreText ? (
                  <View style={styles.scoreBadge}>
                    <Text style={styles.scoreBadgeText}>{matchScoreText}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.detailsGrid}>
            <View style={styles.detailTile}>
              <Text style={styles.detailLabel}>Exchange Amount</Text>
              <Text style={styles.detailVal}>{formatINR(popup.amount)}</Text>
            </View>
            <View style={styles.detailTile}>
              <Text style={styles.detailLabel}>Distance &amp; ETA</Text>
              <Text style={styles.detailVal}>
                {distText} {etaText ? `(${etaText})` : ''}
              </Text>
            </View>
          </View>

          <View style={styles.metaStrip}>
            <Ionicons name="swap-horizontal" size={15} color={Colors.primary} />
            <Text style={styles.metaText}>
              {popup.direction === 'CASH_TO_UPI'
                ? 'Peer gives Physical Cash ↔ UPI'
                : 'Peer sends UPI ↔ Physical Cash'}
              {popup.areaLabel ? ` · ${popup.areaLabel}` : ''}
            </Text>
          </View>

          {err ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{err}</Text>
            </View>
          ) : null}

          <View style={styles.btnRow}>
            <Pressable onPress={() => void handleDecline()} disabled={busy} style={styles.declineBtn}>
              <Text style={styles.declineText}>{declineLabel}</Text>
            </Pressable>
            <Pressable onPress={() => void handleAccept()} disabled={busy} style={styles.acceptBtn}>
              {busy ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.acceptText}>{acceptLabel}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 10, 40, 0.72)',
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 26,
  },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 26,
    padding: 20,
    gap: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
  },
  badgeText: { fontSize: 11, fontWeight: '900', color: '#065F46' },
  peerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarImg: { width: 58, height: 58, borderRadius: 29, borderWidth: 2, borderColor: '#DDD6FE' },
  avatarFallback: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { color: '#FFF', fontSize: 22, fontWeight: '900' },
  peerName: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  kycPill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  kycPillText: { fontSize: 10, fontWeight: '800', color: '#065F46' },
  scoreBadge: {
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  scoreBadgeText: { fontSize: 10, fontWeight: '900', color: Colors.primaryDark },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 },
  starChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  starText: { fontSize: 11, fontWeight: '900', color: '#92400E' },
  statText: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
  detailsGrid: { flexDirection: 'row', gap: 10 },
  detailTile: {
    flex: 1,
    backgroundColor: '#F5F3FF',
    borderRadius: 14,
    padding: 11,
    gap: 2,
  },
  detailLabel: { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  detailVal: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FAFAFF',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  metaText: { flex: 1, fontSize: 12, fontWeight: '700', color: Colors.navy },
  errBox: { backgroundColor: Colors.dangerBg, borderRadius: 12, padding: 10 },
  errText: { fontSize: 12, fontWeight: '700', color: Colors.danger },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 2 },
  declineBtn: {
    flex: 1,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  declineText: { fontSize: 14, fontWeight: '900', color: Colors.danger },
  acceptBtn: {
    flex: 1.5,
    backgroundColor: '#10B981',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  acceptText: { fontSize: 14, fontWeight: '900', color: '#FFF' },
});
