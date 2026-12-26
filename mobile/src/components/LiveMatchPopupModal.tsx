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
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { navigationRef } from '../../App';
import { resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, formatUserRating } from '../theme/colors';
import { BroadcastOfferItem, CandidateMatch, ExchangeDirection, PublicUser } from '../types';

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
      kind: 'OFFER_WAITING';
      matchId: string;
      requestId: string;
      peer?: PublicUser;
      direction: ExchangeDirection;
      amount: number;
      distanceKm: number;
      etaMinutes?: number;
      areaLabel?: string;
    }
  | {
      kind: 'OFFER_PICKER';
      requestId: string;
      amount: number;
      direction: ExchangeDirection;
      offers: BroadcastOfferItem[];
    }
  | {
      kind: 'BROADCAST_TAKEN';
      requestId: string;
      reason: string;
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
type OffersCountListener = (count: number) => void;

const foundListeners = new Set<MatchFoundListener>();
const offerCountListeners = new Set<OffersCountListener>();
let popupOpener: ((p: DispatchPopupPayload) => void) | null = null;
let popupDismissHook: (() => void) | null = null;
let offerPickerOpener: (() => void) | null = null;

export function dismissActiveDispatchPopup(): void {
  popupDismissHook?.();
}

export function subscribeMatchFound(cb: MatchFoundListener): () => void {
  foundListeners.add(cb);
  return () => {
    foundListeners.delete(cb);
  };
}

export function subscribeIncomingOffersCount(cb: OffersCountListener): () => void {
  offerCountListeners.add(cb);
  return () => {
    offerCountListeners.delete(cb);
  };
}

export function notifyMatchFoundState(found: boolean): void {
  foundListeners.forEach((fn) => fn(found));
}

export function triggerDispatchPopup(payload: DispatchPopupPayload): void {
  notifyMatchFoundState(true);
  popupOpener?.(payload);
}

export function openOfferPickerPopup(): void {
  offerPickerOpener?.();
}

function PeerMiniAvatar({
  uri,
  name,
  size = 44,
}: {
  uri?: string | null;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const resolved = resolveMediaUrl(uri);
  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (resolved && !failed) {
    return (
      <Image
        source={{ uri: resolved }}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 2,
          borderColor: '#DDD6FE',
        }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: Colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: '#FFF', fontSize: Math.round(size * 0.38), fontWeight: '900' }}>
        {(name[0] || 'F').toUpperCase()}
      </Text>
    </View>
  );
}

export function LiveMatchPopupModal() {
  const { isAuthenticated, user, kycPromptVisible } = useAuth();
  const { coords } = useLiveLocation();
  const { socket, connected } = useSocket();
  const [popup, setPopup] = useState<DispatchPopupPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickingMatchId, setPickingMatchId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [incomingOffers, setIncomingOffers] = useState<BroadcastOfferItem[]>([]);

  const dismissedKeysRef = useRef<Set<string>>(new Set());
  const offerIdsRef = useRef<Set<string>>(new Set());
  const incomingOffersRef = useRef<BroadcastOfferItem[]>([]);
  const minimizedOfferCountRef = useRef<number>(0);
  const waitingMatchRef = useRef<{ matchId: string; requestId: string } | null>(null);

  useEffect(() => {
    incomingOffersRef.current = incomingOffers;
    offerIdsRef.current = new Set(incomingOffers.map((o) => o.matchId));
    offerCountListeners.forEach((fn) => fn(incomingOffers.length));
  }, [incomingOffers]);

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

  const keyForPayload = (next: DispatchPopupPayload): string => {
    if (next.kind === 'BROADCAST_REQUEST') return `bc:${next.requestId}`;
    if (next.kind === 'OFFER_WAITING') return `wait:${next.requestId}:${next.matchId}`;
    if (next.kind === 'OFFER_PICKER') return `picker:${next.requestId}`;
    if (next.kind === 'BROADCAST_TAKEN') return `taken:${next.requestId}`;
    if (next.kind === 'COMPATIBLE_MATCH') return `cm:${next.targetRequestId}`;
    if (next.kind === 'MATCH_INVITATION') return `inv:${next.matchId}`;
    return `acc:${next.matchId}`;
  };

  const showPopup = useCallback(
    (next: DispatchPopupPayload) => {
      if (isRouteBlockedForPopup() && next.kind !== 'BROADCAST_TAKEN') return;
      if (
        !user?.isAvailable &&
        (next.kind === 'BROADCAST_REQUEST' || next.kind === 'COMPATIBLE_MATCH')
      ) {
        return;
      }
      if (next.kind === 'OFFER_WAITING') {
        waitingMatchRef.current = { matchId: next.matchId, requestId: next.requestId };
      }
      const key = keyForPayload(next);
      if (next.kind !== 'OFFER_PICKER' && next.kind !== 'BROADCAST_TAKEN' && dismissedKeysRef.current.has(key)) {
        return;
      }
      setErr('');
      setAvatarFailed(false);
      setPopup(next);
      notifyMatchFoundState(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    },
    [isRouteBlockedForPopup, user?.isAvailable]
  );

  useEffect(() => {
    popupOpener = showPopup;
    popupDismissHook = () => setPopup(null);
    offerPickerOpener = () => {
      const list = incomingOffersRef.current;
      if (list.length > 0) {
        showPopup({
          kind: 'OFFER_PICKER',
          requestId: list[0].requestId,
          amount: list[0].amount,
          direction: list[0].direction,
          offers: list,
        });
      }
    };
    return () => {
      if (popupOpener === showPopup) popupOpener = null;
      popupDismissHook = null;
      offerPickerOpener = null;
    };
  }, [showPopup]);

  useEffect(() => {
    if (kycPromptVisible) {
      setPopup(null);
    }
  }, [kycPromptVisible]);

  // Real-time Socket.IO Listeners (Rapido / Uber / inDrive Offer-Picker events)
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

    const onOfferReceived = (offer: BroadcastOfferItem) => {
      if (!offer?.matchId || !offer?.peer) return;
      offerIdsRef.current.add(offer.matchId);
      setIncomingOffers((prev) => {
        const filtered = prev.filter((o) => o.matchId !== offer.matchId && o.peer.id !== offer.peer.id);
        const updated = [...filtered, offer].sort(
          (a, b) => a.distanceKm - b.distanceKm || b.matchScore - a.matchScore
        );
        if (!isRouteBlockedForPopup()) {
          setErr('');
          setPopup({
            kind: 'OFFER_PICKER',
            requestId: offer.requestId,
            amount: offer.amount,
            direction: offer.direction,
            offers: updated,
          });
          notifyMatchFoundState(true);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        }
        return updated;
      });
    };

    const onBroadcastClosed = (d: {
      requestId: string;
      winningMatchId?: string;
      winnerUserId?: string;
      takenByOther?: boolean;
      reason?: string;
    }) => {
      if (!d?.requestId) return;
      dismissedKeysRef.current.add(`bc:${d.requestId}`);
      setIncomingOffers((prev) => prev.filter((o) => o.requestId !== d.requestId));

      const isWinnerMe = d.winnerUserId && user?.id && d.winnerUserId === user.id;
      const wasWaitingThis = waitingMatchRef.current?.requestId === d.requestId;
      if (wasWaitingThis) {
        waitingMatchRef.current = null;
      }

      setPopup((curr) => {
        const matchesThisBroadcast =
          curr &&
          ((curr.kind === 'BROADCAST_REQUEST' && curr.requestId === d.requestId) ||
            (curr.kind === 'OFFER_WAITING' && curr.requestId === d.requestId) ||
            (curr.kind === 'OFFER_PICKER' && curr.requestId === d.requestId));

        if (!matchesThisBroadcast || isWinnerMe) return curr;

        setTimeout(() => {
          setPopup((latest) =>
            latest?.kind === 'BROADCAST_TAKEN' && latest.requestId === d.requestId ? null : latest
          );
        }, 2500);

        return {
          kind: 'BROADCAST_TAKEN',
          requestId: d.requestId,
          reason: d.reason || 'Request matched with another nearby peer!',
        };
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
      if (offerIdsRef.current.has(d.matchId)) return;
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
      waitingMatchRef.current = null;
      setIncomingOffers([]);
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
    socket.on('broadcast:offer_received', onOfferReceived);
    socket.on('broadcast:closed', onBroadcastClosed);
    socket.on('nearby:compatible_request', onCompatible);
    socket.on('match:invitation', onInvitation);
    socket.on('match:accepted', onAccepted);
    return () => {
      socket.off('rapido:broadcast_request', onBroadcast);
      socket.off('broadcast:offer_received', onOfferReceived);
      socket.off('broadcast:closed', onBroadcastClosed);
      socket.off('nearby:compatible_request', onCompatible);
      socket.off('match:invitation', onInvitation);
      socket.off('match:accepted', onAccepted);
    };
  }, [isAuthenticated, isRouteBlockedForPopup, showPopup, socket, user?.id]);

  // Smart Background Dispatch Fallback (uses Socket.IO primarily; polls at 12s when connected, 7s otherwise)
  const latestCoordsRef = useRef(coords);
  latestCoordsRef.current = coords;

  useEffect(() => {
    if (!isAuthenticated) return;
    const poll = async () => {
      try {
        const curCoords = latestCoordsRef.current;
        const bcQuery = curCoords
          ? `?lat=${curCoords.lat}&lng=${curCoords.lng}`
          : '';
        const [invRes, reqRes, bcRes] = await Promise.all([
          api.get('/matches/invitations').catch(() => null),
          api.get('/requests/active').catch(() => null),
          user?.isAvailable
            ? api.get(`/requests/nearby-broadcasts${bcQuery}`).catch(() => null)
            : Promise.resolve(null),
        ]);

        const activeReq = reqRes?.data?.data?.request as {
          id?: string;
          amount?: number;
          direction?: ExchangeDirection;
        } | null;
        const freshOffers = (reqRes?.data?.data?.incomingOffers || []) as BroadcastOfferItem[];
        setIncomingOffers(freshOffers);

        if (isRouteBlockedForPopup()) return;

        // Priority 1: Requester has responders waiting -> open / update OFFER_PICKER!
        if (activeReq?.id && freshOffers.length > 0) {
          if (popup?.kind === 'OFFER_PICKER') {
            setPopup({
              kind: 'OFFER_PICKER',
              requestId: activeReq.id,
              amount: activeReq.amount || freshOffers[0].amount,
              direction: activeReq.direction || freshOffers[0].direction,
              offers: freshOffers,
            });
            return;
          }
          if (!popup && freshOffers.length > minimizedOfferCountRef.current) {
            showPopup({
              kind: 'OFFER_PICKER',
              requestId: activeReq.id,
              amount: activeReq.amount || freshOffers[0].amount,
              direction: activeReq.direction || freshOffers[0].direction,
              offers: freshOffers,
            });
            return;
          }
        } else {
          minimizedOfferCountRef.current = 0;
        }

        if (popup) return;

        const invites = (invRes?.data?.data?.invitations || []) as Array<{
          id: string;
          role: string;
          agreedAmount: number;
          distanceKm: number;
          matchScore?: number;
          direction: ExchangeDirection;
          requester: PublicUser;
        }>;
        const offerIdSet = new Set(freshOffers.map((o) => o.matchId));
        const incomingInv = invites.find((i) => i.role === 'RECEIVER' && !offerIdSet.has(i.id));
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
        const freshBroadcast = broadcasts.find(
          (b) =>
            b.requester?.id &&
            b.requester.id !== user?.id &&
            !dismissedKeysRef.current.has(`bc:${b.requestId}`)
        );
        if (freshBroadcast) {
          showPopup({
            kind: 'BROADCAST_REQUEST',
            requestId: freshBroadcast.requestId,
            peer: freshBroadcast.requester,
            direction: freshBroadcast.direction,
            amount: freshBroadcast.amount,
            distanceKm: freshBroadcast.distanceKm,
            etaMinutes: freshBroadcast.etaMinutes,
            areaLabel: freshBroadcast.areaLabel,
            note: freshBroadcast.note,
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    const intervalMs = connected ? 12000 : 7000;
    const initialDelay = setTimeout(() => void poll(), 1800);
    const timer = setInterval(() => void poll(), intervalMs);
    return () => {
      clearTimeout(initialDelay);
      clearInterval(timer);
    };
  }, [connected, isAuthenticated, isRouteBlockedForPopup, popup, showPopup, user?.id, user?.isAvailable]);

  const dismissKey = (p: DispatchPopupPayload) => {
    dismissedKeysRef.current.add(keyForPayload(p));
  };

  const handleDecline = async () => {
    if (!popup || busy) return;
    setBusy(true);
    setErr('');
    try {
      dismissKey(popup);
      if (popup.kind === 'BROADCAST_REQUEST') {
        await api.post(`/requests/${popup.requestId}/reject-broadcast`).catch(() => undefined);
      } else if (popup.kind === 'OFFER_WAITING') {
        waitingMatchRef.current = null;
        await api.post(`/matches/${popup.matchId}/reject`).catch(() => undefined);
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
      if (popup.kind === 'OFFER_WAITING') {
        dismissKey(popup);
        setPopup(null);
        return;
      }
      if (popup.kind === 'BROADCAST_TAKEN') {
        setPopup(null);
        return;
      }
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
        const res = await api.post(`/requests/${popup.requestId}/respond-broadcast`, {
          ...gps,
          areaLabel: popup.areaLabel || 'Meetup Area',
        });
        const matchData = res.data.data.match as {
          id: string;
          distanceKm?: number;
          etaMinutes?: number;
        };
        dismissedKeysRef.current.add(`bc:${popup.requestId}`);
        waitingMatchRef.current = { matchId: matchData.id, requestId: popup.requestId };
        setPopup({
          kind: 'OFFER_WAITING',
          matchId: matchData.id,
          requestId: popup.requestId,
          peer: popup.peer,
          direction: popup.direction,
          amount: popup.amount,
          distanceKm: matchData.distanceKm ?? popup.distanceKm,
          etaMinutes: matchData.etaMinutes ?? popup.etaMinutes,
          areaLabel: popup.areaLabel,
        });
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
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
      if (errCode === 'REQUEST_ALREADY_MATCHED') {
        dismissedKeysRef.current.add(keyForPayload(popup));
        setPopup({
          kind: 'BROADCAST_TAKEN',
          requestId: popup.kind === 'BROADCAST_REQUEST' ? popup.requestId : '',
          reason: getApiErrorMessage(e),
        });
        return;
      }
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePickOffer = async (offer: BroadcastOfferItem) => {
    if (pickingMatchId) return;
    setPickingMatchId(offer.matchId);
    setErr('');
    try {
      await api.post(`/matches/${offer.matchId}/accept`);
      dismissedKeysRef.current.add(`picker:${offer.requestId}`);
      setIncomingOffers([]);
      minimizedOfferCountRef.current = 0;
      setPopup(null);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (navigationRef.isReady()) {
        navigationRef.navigate('MatchRoom', { matchId: offer.matchId });
      }
    } catch (e) {
      const errCode = axios.isAxiosError(e)
        ? (e.response?.data as { error?: { code?: string } } | undefined)?.error?.code
        : undefined;
      if (errCode === 'KYC_GATE_INCOMPLETE') {
        setPopup(null);
        return;
      }
      setErr(getApiErrorMessage(e));
    } finally {
      setPickingMatchId(null);
    }
  };

  const handleDismissOffer = async (offer: BroadcastOfferItem) => {
    setErr('');
    try {
      await api.post(`/matches/${offer.matchId}/reject`).catch(() => undefined);
      setIncomingOffers((prev) => {
        const next = prev.filter((o) => o.matchId !== offer.matchId);
        if (next.length === 0) {
          setPopup(null);
          notifyMatchFoundState(false);
        } else {
          setPopup({
            kind: 'OFFER_PICKER',
            requestId: offer.requestId,
            amount: offer.amount,
            direction: offer.direction,
            offers: next,
          });
        }
        return next;
      });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  if (!popup) return null;

  // Special Mode 1: Broadcast Taken / Claimed by Another Nearby Peer
  if (popup.kind === 'BROADCAST_TAKEN') {
    return (
      <Modal visible transparent animationType="fade" onRequestClose={() => setPopup(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { borderColor: '#FDE68A', backgroundColor: '#0F172A' }]}>
            <View style={[styles.badge, { backgroundColor: '#FEF3C7' }]}>
              <Text style={[styles.badgeText, { color: '#92400E' }]}>⚡ REQUEST TAKEN</Text>
            </View>
            <Text style={[styles.peerName, { color: '#FFF', fontSize: 16 }]}>
              Another Nearby Peer Selected
            </Text>
            <Text style={{ fontSize: 13, color: '#CBD5E1', lineHeight: 19 }}>
              {popup.reason}
            </Text>
            <Pressable
              onPress={() => setPopup(null)}
              style={[styles.acceptBtn, { flex: 0, backgroundColor: '#334155', paddingVertical: 12 }]}
            >
              <Text style={styles.acceptText}>Got It</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

  // Special Mode 2: Multi-Responder Picker for Requester (inDrive-style Peer Chooser)
  if (popup.kind === 'OFFER_PICKER') {
    const offersList = incomingOffers.length > 0 ? incomingOffers : popup.offers;
    return (
      <Modal
        visible
        transparent
        animationType="slide"
        onRequestClose={() => {
          minimizedOfferCountRef.current = offersList.length;
          setPopup(null);
        }}
      >
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <View style={[styles.badge, { backgroundColor: '#DCFCE7' }]}>
              <Text style={styles.badgeText}>
                ⚡ {offersList.length} READY PEER{offersList.length > 1 ? 'S' : ''} FOR {formatINR(popup.amount)}
              </Text>
            </View>
            <Text style={{ fontSize: 15, fontWeight: '900', color: Colors.navy }}>
              Choose 1 Verified Peer to Exchange With
            </Text>
            <Text style={{ fontSize: 12, color: Colors.textMuted, marginTop: -6 }}>
              Picking 1 peer locks the match and closes this popup for everyone else automatically.
            </Text>

            {err ? (
              <View style={styles.errBox}>
                <Text style={styles.errText}>{err}</Text>
              </View>
            ) : null}

            <ScrollView style={{ maxHeight: 330 }} contentContainerStyle={{ gap: 10 }}>
              {offersList.map((offer) => {
                const name = offer.peer.verifiedLegalName || offer.peer.name || 'Verified Peer';
                const kycVerified = Boolean(offer.peer.verificationStatus?.identityVerified);
                const busyThis = pickingMatchId === offer.matchId;
                return (
                  <View key={offer.matchId} style={styles.offerCard}>
                    <View style={styles.offerTop}>
                      <PeerMiniAvatar uri={offer.peer.profileImage} name={name} size={44} />
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                          <Text style={styles.offerName} numberOfLines={1}>
                            {name}
                          </Text>
                          {kycVerified ? (
                            <Ionicons name="shield-checkmark" size={14} color="#059669" />
                          ) : null}
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2, flexWrap: 'wrap' }}>
                          <Text style={styles.offerMeta}>
                            ★ {formatUserRating(offer.peer.reputation)} · {offer.peer.reputation?.completedExchanges || 0} swaps
                          </Text>
                          <View style={styles.scoreBadge}>
                            <Text style={styles.scoreBadgeText}>{Math.round(offer.matchScore)}% Match</Text>
                          </View>
                        </View>
                      </View>
                    </View>

                    <View style={styles.offerDistStrip}>
                      <Ionicons name="location" size={13} color={Colors.primaryDark} />
                      <Text style={styles.offerDistText} numberOfLines={1}>
                        {formatDistanceCompact(offer.distanceKm)} away (~{offer.etaMinutes} min) · {offer.areaLabel}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable
                        onPress={() => void handleDismissOffer(offer)}
                        disabled={Boolean(pickingMatchId)}
                        style={styles.offerSkipBtn}
                      >
                        <Text style={styles.offerSkipText}>Skip</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void handlePickOffer(offer)}
                        disabled={Boolean(pickingMatchId)}
                        style={styles.offerPickBtn}
                      >
                        {busyThis ? (
                          <ActivityIndicator size="small" color="#FFF" />
                        ) : (
                          <Text style={styles.offerPickText}>Pick &amp; Start Match →</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>

            <Pressable
              onPress={() => {
                minimizedOfferCountRef.current = offersList.length;
                setPopup(null);
              }}
              style={styles.waitMoreBtn}
            >
              <Text style={styles.waitMoreText}>Wait for More Peers / Minimize</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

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
    popup.kind === 'OFFER_WAITING'
      ? '⏳ OFFER SENT · WAITING FOR REQUESTER'
      : popup.kind === 'MATCH_ACCEPTED'
        ? '🎉 MATCH CONFIRMED!'
        : popup.kind === 'MATCH_INVITATION'
          ? '🤝 NEW MATCH INVITATION'
          : '⚡ NEW MATCH FOUND';

  const acceptLabel =
    popup.kind === 'OFFER_WAITING'
      ? 'Keep Browsing (Minimize)'
      : popup.kind === 'MATCH_ACCEPTED'
        ? 'Open Match Room →'
        : popup.kind === 'COMPATIBLE_MATCH'
          ? 'Accept & Send Invite'
          : popup.kind === 'BROADCAST_REQUEST'
            ? "I'm Ready · Send Offer →"
            : 'Accept Match';

  const declineLabel =
    popup.kind === 'OFFER_WAITING'
      ? 'Withdraw Offer'
      : popup.kind === 'MATCH_ACCEPTED'
        ? 'Decline (Cancel)'
        : 'Decline';

  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (busy) return;
        if (popup.kind === 'OFFER_WAITING') {
          setPopup(null);
        } else {
          void handleDecline();
        }
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View
            style={[
              styles.badge,
              popup.kind === 'OFFER_WAITING' && { backgroundColor: '#FEF3C7' },
            ]}
          >
            <Text
              style={[
                styles.badgeText,
                popup.kind === 'OFFER_WAITING' && { color: '#92400E' },
              ]}
            >
              {badgeTitle}
            </Text>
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
                  <Text style={styles.starText}>{formatUserRating(peer?.reputation)}</Text>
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

          {popup.kind === 'OFFER_WAITING' ? (
            <View style={styles.waitingStrip}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={styles.waitingStripText}>
                Waiting for {peerName.split(' ')[0]} to choose 1 peer. Match Room will open automatically once you're selected!
              </Text>
            </View>
          ) : null}

          {err ? (
            <View style={styles.errBox}>
              <Text style={styles.errText}>{err}</Text>
            </View>
          ) : null}

          <View style={styles.btnRow}>
            <Pressable onPress={() => void handleDecline()} disabled={busy} style={styles.declineBtn}>
              <Text style={styles.declineText}>{declineLabel}</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleAccept()}
              disabled={busy}
              style={[
                styles.acceptBtn,
                popup.kind === 'OFFER_WAITING' && { backgroundColor: Colors.primary },
              ]}
            >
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
  waitingStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  waitingStripText: { flex: 1, fontSize: 12, fontWeight: '700', color: Colors.primaryDark, lineHeight: 17 },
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
  declineText: { fontSize: 13, fontWeight: '900', color: Colors.danger },
  acceptBtn: {
    flex: 1.5,
    backgroundColor: '#10B981',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  acceptText: { fontSize: 13, fontWeight: '900', color: '#FFF' },
  offerCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  offerTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  offerName: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  offerMeta: { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  offerDistStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
  },
  offerDistText: { flex: 1, fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  offerSkipBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offerSkipText: { fontSize: 12, fontWeight: '800', color: Colors.danger },
  offerPickBtn: {
    flex: 1,
    backgroundColor: '#10B981',
    borderRadius: 11,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offerPickText: { fontSize: 12, fontWeight: '900', color: '#FFF' },
  waitMoreBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  waitMoreText: { fontSize: 12, fontWeight: '800', color: Colors.textMuted },
});
