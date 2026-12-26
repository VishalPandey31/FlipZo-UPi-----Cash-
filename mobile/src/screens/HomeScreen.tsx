import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  notifyMatchFoundState,
  openOfferPickerPopup,
  subscribeIncomingOffersCount,
  subscribeMatchFound,
  triggerDispatchPopup,
} from '../components/LiveMatchPopupModal';
import { NativeMapCanvas, NativeMapMode } from '../components/NativeMapCanvas';
import { RapidoSearchingBar } from '../components/RapidoSearchingBar';
import { MAPBOX_PUBLIC_TOKEN, resolveMediaUrl } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatINR } from '../theme/colors';
import { CandidateMatch, ExchangeDirection, NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

const DRAWER_PEEK_HEIGHT = 54;

export function HomeScreen({
  navigation,
}: {
  navigation: { navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const isFocused = useIsFocused();
  const { height: screenHeight } = useWindowDimensions();
  const { user, patchUserLocally } = useAuth();
  const { coords, areaLabel: liveAreaLabel, locating, gpsError, refreshCurrentGps, setManualLocation } =
    useLiveLocation();
  const { socket, connected } = useSocket();

  const [direction, setDirection] = useState<ExchangeDirection>('CASH_TO_UPI');
  const [amount, setAmount] = useState('1000');
  const [radiusKm, setRadiusKm] = useState(5);
  const [customKmInput, setCustomKmInput] = useState('5');

  useEffect(() => {
    void SecureStore.getItemAsync('flipzo_pref_radius_km')
      .then((val) => {
        const parsed = Number(val);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 250) {
          setRadiusKm(parsed);
          setCustomKmInput(String(parsed));
        }
      })
      .catch(() => undefined);
  }, []);
  const [areaLabel, setAreaLabel] = useState(liveAreaLabel || 'Detecting GPS...');
  const manualLabelEditedRef = useRef(false);
  const lastDashboardSyncRef = useRef(0);
  const togglingAvailabilityRef = useRef(false);
  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  const toggleAnim = useRef(new Animated.Value(user?.isAvailable ? 1 : 0)).current;
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [broadcasts, setBroadcasts] = useState<RapidoBroadcastItem[]>([]);
  const [onlinePeers, setOnlinePeers] = useState<NearbyOnlinePeer[]>([]);
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [activeMatches, setActiveMatches] = useState<
    Array<{ id: string; agreedAmount: number; direction: string; status: string; counterparty: { name: string } }>
  >([]);
  const [recentExchanges, setRecentExchanges] = useState<
    Array<{ id: string; exchangeCode: string; agreedAmount: number; completionStatus: string; counterparty?: { name: string } | null }>
  >([]);
  const [incomingCount, setIncomingCount] = useState(0);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [nearbyCount, setNearbyCount] = useState(0);
  const [activeRequest, setActiveRequest] = useState<{
    id: string;
    amount: number;
    direction: string;
    searchRadiusKm?: number;
    areaLabel?: string;
    createdAt?: string;
  } | null>(null);
  const [matchFound, setMatchFound] = useState(false);
  const [readyOffersCount, setReadyOffersCount] = useState(0);
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_PUBLIC_TOKEN);
  const [homeMapMode, setHomeMapMode] = useState<NativeMapMode>('google');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Smooth Blinkit-style Pull-Up Bottom Sheet (60fps native translateY driver)
  const drawerMaxHeight = Math.max(420, Math.round(screenHeight * 0.72));
  const collapsedOffset = Math.max(240, drawerMaxHeight - DRAWER_PEEK_HEIGHT);
  const translateY = useRef(new Animated.Value(collapsedOffset)).current;
  const drawerExpandedRef = useRef(false);
  const [drawerExpanded, setDrawerExpanded] = useState(false);

  useEffect(() => {
    translateY.setValue(drawerExpandedRef.current ? 0 : collapsedOffset);
  }, [collapsedOffset, translateY]);

  const setDrawerOpen = useCallback(
    (open: boolean) => {
      drawerExpandedRef.current = open;
      setDrawerExpanded(open);
      Animated.timing(translateY, {
        toValue: open ? 0 : collapsedOffset,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [collapsedOffset, translateY]
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
        onPanResponderMove: (_, g) => {
          const base = drawerExpandedRef.current ? 0 : collapsedOffset;
          const next = Math.max(0, Math.min(collapsedOffset, base + g.dy));
          translateY.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          if (g.vy < -0.35 || g.dy < -60) {
            setDrawerOpen(true);
          } else if (g.vy > 0.35 || g.dy > 60) {
            setDrawerOpen(false);
          } else {
            setDrawerOpen(drawerExpandedRef.current);
          }
        },
      }),
    [collapsedOffset, setDrawerOpen, translateY]
  );

  useEffect(() => {
    if (!manualLabelEditedRef.current && liveAreaLabel) {
      setAreaLabel(liveAreaLabel);
    }
  }, [liveAreaLabel]);

  const loadDashboardAndBroadcasts = useCallback(
    async (
      lat?: number,
      lng?: number,
      force = false,
      radiusOverrideKm?: number,
      onlineOverride?: boolean
    ) => {
      const now = Date.now();
      if (!force && now - lastDashboardSyncRef.current < 3500) return;
      lastDashboardSyncRef.current = now;
      const effectiveOnline = onlineOverride !== undefined ? onlineOverride : Boolean(user?.isAvailable);
      try {
        const useLat = lat ?? coords?.lat;
        const useLng = lng ?? coords?.lng;
        const effectiveKm = radiusOverrideKm ?? radiusKm;
        const qsParts: string[] = [`radiusKm=${effectiveKm}`];
        if (useLat !== undefined && useLng !== undefined) {
          qsParts.push(`lat=${useLat}`, `lng=${useLng}`);
        }
        const q = `?${qsParts.join('&')}`;
        const [dashRes, reqRes, bcRes] = await Promise.all([
          api.get('/users/dashboard'),
          effectiveOnline ? api.get('/requests/active').catch(() => null) : Promise.resolve(null),
          effectiveOnline
            ? api.get(`/requests/nearby-broadcasts${q}`).catch(() => null)
            : Promise.resolve(null),
        ]);
        const dash = dashRes.data?.data || {};
        setActiveMatches(dash.activeMatches || []);
        setRecentExchanges(dash.recentExchanges || []);
        setIncomingCount(Number(dash.incomingInvitationsCount || 0));
        setUnreadAlerts(Number(dash.unreadNotificationsCount || 0));
        setNearbyCount(effectiveOnline ? Number(dash.nearbyEligibleCount || 0) : 0);

        if (!effectiveOnline) {
          setActiveRequest(null);
          setOnlinePeers([]);
          setBroadcasts([]);
          setErr('');
          return;
        }

        setActiveRequest(reqRes?.data?.data?.request || null);
        const actPeers = (reqRes?.data?.data?.nearbyPeers || []) as NearbyOnlinePeer[];
        const bcPeers = (bcRes?.data?.data?.onlinePeers || []) as NearbyOnlinePeer[];
        setOnlinePeers(actPeers.length > 0 ? actPeers : bcPeers);
        setBroadcasts(bcRes?.data?.data?.broadcasts || []);
        setErr('');
      } catch {
        // Ignore transient refresh failure
      }
    },
    [coords?.lat, coords?.lng, radiusKm, user?.isAvailable]
  );

  useEffect(() => {
    const unsubFound = subscribeMatchFound(setMatchFound);
    const unsubOffers = subscribeIncomingOffersCount(setReadyOffersCount);
    return () => {
      unsubFound();
      unsubOffers();
    };
  }, []);

  useEffect(() => {
    void loadDashboardAndBroadcasts();
  }, [loadDashboardAndBroadcasts]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboardAndBroadcasts();
    }, [loadDashboardAndBroadcasts])
  );

  useEffect(() => {
    if (!mapboxToken) {
      void api
        .get('/maps/tile-config')
        .then((res) => {
          const tok = res.data?.data?.mapboxToken as string | undefined;
          if (tok) setMapboxToken(tok);
        })
        .catch(() => undefined);
    }
  }, [mapboxToken]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      void loadDashboardAndBroadcasts();
    };
    const onBroadcastClosed = (d: { requestId?: string }) => {
      if (d?.requestId) {
        setBroadcasts((prev) => prev.filter((b) => b.requestId !== d.requestId));
      }
      void loadDashboardAndBroadcasts();
    };
    const onRadiusUpdated = (d: { requestId?: string; searchRadiusKm?: number }) => {
      if (typeof d?.searchRadiusKm === 'number' && d.searchRadiusKm >= 1) {
        const nextKm = Math.min(250, Math.round(d.searchRadiusKm));
        setRadiusKm(nextKm);
        setCustomKmInput(String(nextKm));
        void SecureStore.setItemAsync('flipzo_pref_radius_km', String(nextKm)).catch(() => undefined);
        setMsg(`🤖 FlipZo AI expanded your live radar to ${nextKm} km!`);
        void loadDashboardAndBroadcasts(coordsRef.current?.lat, coordsRef.current?.lng, true, nextKm, true);
      }
    };
    socket.on('rapido:broadcast_request', onAlert);
    socket.on('broadcast:offer_received', onAlert);
    socket.on('broadcast:closed', onBroadcastClosed);
    socket.on('search:radius-updated', onRadiusUpdated);
    socket.on('nearby:compatible_request', onAlert);
    socket.on('peer:location_updated', onAlert);
    socket.on('match:invitation', onAlert);
    socket.on('match:accepted', onAlert);
    socket.on('match:rejected', onAlert);
    socket.on('match:cancelled', onAlert);
    socket.on('request:expired', onAlert);
    return () => {
      socket.off('rapido:broadcast_request', onAlert);
      socket.off('broadcast:offer_received', onAlert);
      socket.off('broadcast:closed', onBroadcastClosed);
      socket.off('search:radius-updated', onRadiusUpdated);
      socket.off('nearby:compatible_request', onAlert);
      socket.off('peer:location_updated', onAlert);
      socket.off('match:invitation', onAlert);
      socket.off('match:accepted', onAlert);
      socket.off('match:rejected', onAlert);
      socket.off('match:cancelled', onAlert);
      socket.off('request:expired', onAlert);
    };
  }, [loadDashboardAndBroadcasts, socket]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(''), 4500);
    return () => clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    if (!err) return;
    const t = setTimeout(() => setErr(''), 6500);
    return () => clearTimeout(t);
  }, [err]);

  useEffect(() => {
    if (!isFocused) return;
    const timer = setInterval(() => {
      void loadDashboardAndBroadcasts();
    }, 20000);
    return () => clearInterval(timer);
  }, [isFocused, loadDashboardAndBroadcasts]);

  const toggleAvailability = async () => {
    if (togglingAvailabilityRef.current) return;
    const prevVal = Boolean(user?.isAvailable);
    const nextVal = !prevVal;
    togglingAvailabilityRef.current = true;

    // 0ms optimistic flip + smooth spring animation & haptic feedback
    patchUserLocally({ isAvailable: nextVal });
    setErr('');
    void Haptics.impactAsync(
      nextVal ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Medium
    ).catch(() => undefined);

    if (nextVal) {
      setMsg('⚡ You are ONLINE! Searching start karne ke liye amount chuno ya 1-Tap dabao!');
    } else {
      setActiveRequest(null);
      setBroadcasts([]);
      setOnlinePeers([]);
      notifyMatchFoundState(false);
      setMatchFound(false);
      setDrawerOpen(false);
      setMsg('🌙 Offline Mode ON · Searching & live radar paused.');
    }

    try {
      const res = await api.patch('/profile', { isAvailable: nextVal }, { timeout: 10000 });
      const serverUser = res.data?.data?.user as { isAvailable?: boolean } | undefined;
      if (serverUser && typeof serverUser.isAvailable === 'boolean') {
        patchUserLocally({ isAvailable: serverUser.isAvailable });
      }
      if (nextVal) {
        void loadDashboardAndBroadcasts(coords?.lat, coords?.lng, true, undefined, true);
      }
    } catch (e) {
      // Rollback cleanly if server update failed
      patchUserLocally({ isAvailable: prevVal });
      setErr(getApiErrorMessage(e));
    } finally {
      togglingAvailabilityRef.current = false;
    }
  };

  const handleCreateRequest = async (overrideAmount?: number, overrideDir?: ExchangeDirection) => {
    if (!user?.isAvailable) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      setErr('Pehle Online toggle ON karein! Offline mode me searching band rehti hai.');
      return;
    }
    const targetAmount = overrideAmount ?? Number(amount);
    const targetDirection = overrideDir ?? direction;
    if (overrideAmount) setAmount(String(overrideAmount));
    if (overrideDir) setDirection(overrideDir);
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const live = coords || (await refreshCurrentGps(false));
      if (!live) {
        setErr('Enable GPS location permission to broadcast your exchange request.');
        return;
      }
      const res = await api.post('/requests', {
        direction: targetDirection,
        amount: targetAmount,
        latitude: live.lat,
        longitude: live.lng,
        areaLabel: areaLabel.trim() || 'Live GPS Spot',
        searchRadiusKm: radiusKm,
      });
      const createdReq = res.data.data.request as {
        id: string;
        amount: number;
        direction: string;
        searchRadiusKm?: number;
        areaLabel?: string;
        createdAt?: string;
      };
      const candidates = (res.data.data.candidates || []) as CandidateMatch[];
      const telemetry = res.data.data.dispatchTelemetry as { nearbyAlertedCount?: number } | undefined;
      const totalReached = candidates.length + Number(telemetry?.nearbyAlertedCount || 0);
      setActiveRequest(createdReq);
      setNearbyCount(totalReached);
      setDrawerOpen(false);
      if (candidates.length > 0) {
        const best = candidates[0];
        notifyMatchFoundState(true);
        setMatchFound(true);
        triggerDispatchPopup({
          kind: 'COMPATIBLE_MATCH',
          targetRequestId: best.requestId,
          requesterRequestId: createdReq.id,
          peer: best.user,
          direction: best.direction,
          amount: best.agreedAmount,
          distanceKm: best.distanceKm,
          etaMinutes: best.etaMinutes,
          matchScore: best.matchScore,
          areaLabel: best.areaLabel,
        });
        setMsg(`Match Found! ${best.user.name} (${best.distanceKm.toFixed(1)} km away) ready to review.`);
      } else {
        notifyMatchFoundState(false);
        setMatchFound(false);
        setMsg(
          totalReached > 0
            ? `Broadcasted (${radiusKm} km)! ${totalReached} online peer(s) pinged on radar!`
            : `Live (${radiusKm} km)! Waiting for online peers — expand KM in Studio for wider reach.`
        );
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleExpandRadiusHome = async (nextKm: number) => {
    const clamped = Math.max(1, Math.min(250, Math.round(nextKm)));
    setRadiusKm(clamped);
    setCustomKmInput(String(clamped));
    void SecureStore.setItemAsync('flipzo_pref_radius_km', String(clamped)).catch(() => undefined);
    if (!activeRequest) {
      await loadDashboardAndBroadcasts(coords?.lat, coords?.lng, true, clamped);
      setMsg(`Search radius set to ${clamped} km!`);
      return;
    }
    try {
      await api.patch(`/requests/${activeRequest.id}/radius`, { searchRadiusKm: clamped });
      setActiveRequest({ ...activeRequest, searchRadiusKm: clamped });
      await loadDashboardAndBroadcasts(coords?.lat, coords?.lng, true, clamped);
      setMsg(`Search radius expanded to ${clamped} km!`);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const handleCancelRequest = async () => {
    if (!activeRequest) return;
    const prevReq = activeRequest;
    setActiveRequest(null);
    notifyMatchFoundState(false);
    setMatchFound(false);
    setMsg('Active searching request cancelled.');
    try {
      await api.delete(`/requests/${prevReq.id}`);
    } catch (e) {
      setActiveRequest(prevReq);
      setErr(getApiErrorMessage(e));
    }
  };

  const handleAcceptBroadcast = async (requestId: string) => {
    setErr('');
    try {
      const live = coords || (await refreshCurrentGps(false));
      const res = await api.post(`/requests/${requestId}/accept-broadcast`, {
        ...(live ? { latitude: live.lat, longitude: live.lng } : {}),
        areaLabel: areaLabel.trim() || 'Meetup Area',
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const matchId = res.data.data.match.id as string;
      navigation.navigate('MatchRoom', { matchId });
    } catch (e) {
      setErr(getApiErrorMessage(e));
    }
  };

  const completedCount = user?.reputation?.completedExchanges ?? 0;
  const probationActive = Boolean(user?.verificationStatus?.identityVerified && completedCount < 3);
  const activeMatchId = activeMatches[0]?.id || null;
  const kycStepCount =
    (user?.verificationStatus?.phoneVerified ? 1 : 0) +
    (user?.verificationStatus?.emailVerified ? 1 : 0) +
    (user?.verificationStatus?.identityVerified ? 1 : 0);
  const avatarUrl = resolveMediaUrl(user?.profileImage);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.profileImage]);

  const isOnline = Boolean(user?.isAvailable);
  const totalNearby = broadcasts.length + onlinePeers.length;

  useEffect(() => {
    Animated.spring(toggleAnim, {
      toValue: isOnline ? 1 : 0,
      speed: 24,
      bounciness: 5,
      useNativeDriver: false,
    }).start();
  }, [isOnline, toggleAnim]);

  const toggleBgColor = toggleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['#475569', '#10B981'],
  });
  const knobTranslateX = toggleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 62],
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Blinkit-Style Clean Top Bar */}
      <View style={styles.topHeader}>
        <Pressable onPress={() => void toggleAvailability()} hitSlop={8}>
          <Animated.View style={[styles.onlineSwitchTrack, { backgroundColor: toggleBgColor }]}>
            <Animated.View
              style={[
                styles.onlineSwitchKnob,
                { transform: [{ translateX: knobTranslateX }] },
              ]}
            >
              <View
                style={[
                  styles.knobInnerDot,
                  { backgroundColor: isOnline ? '#10B981' : '#94A3B8' },
                ]}
              />
            </Animated.View>
            <View style={[styles.switchLabelWrap, isOnline ? { paddingLeft: 10, paddingRight: 30 } : { paddingLeft: 32, paddingRight: 10 }]}>
              <Text style={styles.onlinePillText}>{isOnline ? 'Online' : 'Offline'}</Text>
            </View>
          </Animated.View>
        </Pressable>

        <View style={styles.headerRight}>
          <Pressable onPress={() => navigation.navigate('SafetyHelp')} style={styles.roundActionBtn}>
            <Ionicons name="shield-checkmark" size={18} color="#DC2626" />
          </Pressable>
          <Pressable onPress={() => navigation.navigate('AiConcierge')} style={styles.roundActionBtn}>
            <Ionicons name="help-circle-outline" size={20} color="#0F172A" />
          </Pressable>
          <Pressable onPress={() => navigation.navigate('Notifications')} style={styles.roundActionBtn}>
            <Ionicons name="notifications-outline" size={18} color="#0F172A" />
            {unreadAlerts > 0 ? (
              <View style={styles.badgeDot}>
                <Text style={styles.badgeDotText}>{unreadAlerts > 9 ? '9+' : unreadAlerts}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable onPress={() => navigation.navigate('Profile')} style={styles.avatarBtn}>
            {avatarUrl && !avatarFailed ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.avatarImg}
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <Text style={styles.avatarInitial}>{(user?.name?.[0] || 'F').toUpperCase()}</Text>
            )}
          </Pressable>
        </View>
      </View>

      {/* Blinkit Amber Action Strip for Pending KYC or Active Match */}
      {kycStepCount < 3 ? (
        <Pressable onPress={() => navigation.navigate('VerificationGate')} style={styles.amberBanner}>
          <View style={styles.amberIconWrap}>
            <Ionicons name="card-outline" size={16} color="#78350F" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.amberTitle}>Submit Aadhaar &amp; PAN KYC ({kycStepCount}/3)</Text>
            <Text style={styles.amberSub} numberOfLines={1}>
              Verify identity &amp; selfie to unlock instant peer swaps
            </Text>
          </View>
          <View style={styles.amberActionBtn}>
            <Text style={styles.amberActionText}>Submit</Text>
          </View>
        </Pressable>
      ) : activeMatchId ? (
        <Pressable
          onPress={() => navigation.navigate('MatchRoom', { matchId: activeMatchId })}
          style={styles.activeBannerBar}
        >
          <Ionicons name="swap-horizontal" size={16} color="#FFF" />
          <Text style={styles.activeBannerText}>Active Meetup in Progress · Tap to open Room →</Text>
        </Pressable>
      ) : probationActive ? (
        <View style={styles.capBanner}>
          <Ionicons name="shield-outline" size={14} color={Colors.primaryDark} />
          <Text style={styles.capBannerText}>
            New Account Safety Cap: First 3 exchanges capped at ₹3,000 ({completedCount}/3 done)
          </Text>
        </View>
      ) : null}

      {/* Fullscreen Live Map Workspace */}
      <View style={styles.mapStage}>
        {coords ? (
          <NativeMapCanvas
            centerLat={coords.lat}
            centerLng={coords.lng}
            radiusKm={activeRequest?.searchRadiusKm || radiusKm}
            mode={homeMapMode}
            mapboxToken={mapboxToken}
            peers={isOnline ? broadcasts : []}
            onlinePeers={isOnline ? onlinePeers : []}
            interactive={isFocused}
            scanning={isOnline && Boolean(activeRequest)}
            matchFound={isOnline && matchFound}
            showRadarSweep={isOnline}
            offlinePaused={!isOnline}
            fullBleed
            onRecenterPress={() => {
              manualLabelEditedRef.current = false;
              void refreshCurrentGps(true, true);
            }}
            recenterBottomOffset={!isOnline ? 178 : activeRequest ? 212 : 216}
            onSelectPeer={(p) =>
              triggerDispatchPopup({
                kind: 'BROADCAST_REQUEST',
                requestId: p.requestId,
                peer: p.requester,
                direction: p.direction,
                amount: p.amount,
                distanceKm: p.distanceKm,
                etaMinutes: p.etaMinutes,
                areaLabel: p.areaLabel,
                note: p.note,
              })
            }
            onSelectMapPoint={(lat, lng) => {
              manualLabelEditedRef.current = true;
              void setManualLocation(lat, lng);
            }}
          />
        ) : (
          <View style={styles.gpsWaitStage}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={styles.gpsWaitTitle}>
              {gpsError || 'Locking your live GPS radar...'}
            </Text>
            <Pressable
              onPress={() => void refreshCurrentGps(true, true)}
              style={styles.gpsRetryBtn}
            >
              <Text style={styles.gpsRetryText}>{locating ? 'Locating...' : 'Detect My Location'}</Text>
            </Pressable>
          </View>
        )}

        {/* Toast Messages Over Top of Map */}
        {err ? (
          <View style={styles.floatErr}>
            <Text style={styles.floatErrText}>{err}</Text>
          </View>
        ) : msg ? (
          <View style={styles.floatOk}>
            <Text style={styles.floatOkText}>{msg}</Text>
          </View>
        ) : null}

        {/* Blinkit Floating Bottom Info Card Over Map */}
        <View style={[styles.floatingBottomCardWrap, { bottom: DRAWER_PEEK_HEIGHT + 12 }]}>
          {!isOnline ? (
            <View style={styles.offlineHeroCard}>
              <View style={styles.offlineHeroHeader}>
                <View style={styles.offlineMoonCircle}>
                  <Ionicons name="moon" size={20} color="#FDE68A" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.offlineHeroTitle}>Aap Abhi Offline Hain</Text>
                  <Text style={styles.offlineHeroSub}>
                    Searching paused hai. Online hote hi aap live radar par aa jaoge aur nearby peers dhundh paoge!
                  </Text>
                </View>
              </View>
              <Pressable onPress={() => void toggleAvailability()} style={styles.goOnlineCtaBtn}>
                <Ionicons name="flash" size={16} color="#FFF" />
                <Text style={styles.goOnlineCtaText}>Go Online &amp; Start Searching →</Text>
              </Pressable>
            </View>
          ) : activeRequest ? (
            <RapidoSearchingBar
              amount={activeRequest.amount}
              direction={activeRequest.direction}
              areaLabel={activeRequest.areaLabel || areaLabel}
              radiusKm={activeRequest.searchRadiusKm || radiusKm}
              createdAt={activeRequest.createdAt}
              matchFound={matchFound || readyOffersCount > 0}
              nearbyCount={nearbyCount}
              readyOffersCount={readyOffersCount}
              onOpenOfferPicker={openOfferPickerPopup}
              onFindCandidates={() =>
                navigation.navigate('LiveMap', {
                  focusActiveSearch: true,
                  preferredMode: homeMapMode,
                  radiusKm: activeRequest.searchRadiusKm || radiusKm,
                })
              }
              onExpandRadius={handleExpandRadiusHome}
              onCancel={handleCancelRequest}
            />
          ) : (
            <View style={styles.quickOnlineCard}>
              <View style={styles.quickOnlineTop}>
                <Pressable onPress={() => setDrawerOpen(true)} style={styles.zoneLogoBox}>
                  <Text style={styles.zoneLogoText}>FlipZo</Text>
                </Pressable>
                <Pressable onPress={() => setDrawerOpen(true)} style={{ flex: 1 }}>
                  <Text style={styles.zoneTitle} numberOfLines={1}>
                    {areaLabel}
                  </Text>
                  <Text style={styles.zoneSub} numberOfLines={1}>
                    {connected
                      ? `● ${totalNearby} online nearby (${radiusKm} km) · ₹0 Fee`
                      : 'Syncing live radar...'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    setDirection(direction === 'CASH_TO_UPI' ? 'UPI_TO_CASH' : 'CASH_TO_UPI')
                  }
                  style={styles.dirFlipPill}
                >
                  <Ionicons name="swap-horizontal" size={12} color={Colors.primaryDark} />
                  <Text style={styles.dirFlipText}>
                    {direction === 'CASH_TO_UPI' ? 'Cash→UPI' : 'UPI→Cash'}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.quickRadiusRow}>
                <Text style={styles.quickTapHint}>Range:</Text>
                {[5, 25, 50, 100].map((km) => (
                  <Pressable
                    key={km}
                    onPress={() => void handleExpandRadiusHome(km)}
                    style={[styles.quickKmChip, radiusKm === km && styles.quickKmChipActive]}
                  >
                    <Text
                      style={[
                        styles.quickKmText,
                        radiusKm === km && { color: '#FFF' },
                      ]}
                    >
                      {km}km
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.quickTapRow}>
                <Text style={styles.quickTapHint}>⚡ 1-Tap Search:</Text>
                {[500, 1000, 2000].map((amt) => (
                  <Pressable
                    key={amt}
                    onPress={() => void handleCreateRequest(amt)}
                    disabled={busy}
                    style={styles.quickAmtChip}
                  >
                    <Text style={styles.quickAmtText}>₹{amt}</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => setDrawerOpen(true)} style={styles.quickMoreChip}>
                  <Text style={styles.quickMoreText}>Studio ↑</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>

        {/* Outside-sheet Backdrop: tap anywhere above/outside drawer to collapse back to full map */}
        {drawerExpanded ? (
          <Pressable
            onPress={() => setDrawerOpen(false)}
            style={styles.drawerBackdrop}
          />
        ) : null}

        {/* Draggable / Tappable Pull-Up Bottom Sheet ("^" Up / "v" Down Arrow!) */}
        <Animated.View
          style={[
            styles.drawerContainer,
            {
              height: drawerMaxHeight + 48,
              bottom: -48,
              paddingBottom: 48,
              transform: [{ translateY }],
            },
          ]}
        >
          {/* Handle Bar with Blinkit Chevron Arrow */}
          <View {...panResponder.panHandlers} style={styles.drawerHandleArea}>
            <Pressable
              onPress={() => setDrawerOpen(!drawerExpanded)}
              style={styles.drawerHandleInner}
            >
              <Ionicons
                name={drawerExpanded ? 'chevron-down' : 'chevron-up'}
                size={22}
                color="#64748B"
              />
              {!drawerExpanded ? (
                <Text style={styles.drawerPeekLabel}>
                  Quick Swap Studio · {radiusKm} km · Matches ({activeMatches.length})
                </Text>
              ) : (
                <Text style={styles.drawerPeekLabel}>Pull down to see Full Map</Text>
              )}
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.drawerScroll}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Quick Swap Studio */}
            <View style={styles.studioCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.studioTitle}>Quick Swap Studio</Text>
                <Pressable
                  onPress={() => {
                    setDrawerOpen(false);
                    navigation.navigate('CreateRequest', {
                      direction,
                      amount: Number(amount) || 1000,
                    });
                  }}
                  style={styles.studioFullBtn}
                >
                  <Text style={styles.studioFullText}>
                    {activeRequest ? 'View Active Request →' : '5-Step Flow →'}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.dirRow}>
                {[
                  { id: 'CASH_TO_UPI' as const, label: 'Give Cash → Get UPI' },
                  { id: 'UPI_TO_CASH' as const, label: 'Pay UPI → Get Cash' },
                ].map((d) => (
                  <Pressable
                    key={d.id}
                    onPress={() => setDirection(d.id)}
                    style={[styles.studioDirPill, direction === d.id && styles.studioDirActive]}
                  >
                    <Text style={[styles.studioDirText, direction === d.id && { color: Colors.primaryDark }]}>
                      {d.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.studioLabel}>Amount (INR)</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {['500', '1000', '2000', '5000'].map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() => setAmount(preset)}
                    style={[styles.studioPreset, amount === preset && styles.studioPresetActive]}
                  >
                    <Text style={[styles.studioPresetText, amount === preset && { color: Colors.primaryDark }]}>
                      ₹{preset}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                keyboardType="number-pad"
                placeholder="1000"
                placeholderTextColor="#C4B5FD"
                style={styles.studioInput}
              />

              <Text style={styles.studioLabel}>
                Area Label &amp; Manual KM Radius ({radiusKm} km · up to 250 km)
              </Text>
              <TextInput
                value={areaLabel}
                onChangeText={(txt) => {
                  manualLabelEditedRef.current = true;
                  setAreaLabel(txt);
                  if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                  if (txt.trim().length >= 2) {
                    searchDebounceRef.current = setTimeout(() => {
                      void api
                        .get(
                          `/maps/search?q=${encodeURIComponent(txt.trim())}${
                            coords ? `&lat=${coords.lat}&lng=${coords.lng}` : ''
                          }`
                        )
                        .then((res) => setPlaceSuggestions((res.data?.data?.places || []).slice(0, 3)))
                        .catch(() => setPlaceSuggestions([]));
                    }, 320);
                  } else {
                    setPlaceSuggestions([]);
                  }
                }}
                placeholder="e.g. Nalasopara / Vikhroli / Andheri"
                placeholderTextColor="#C4B5FD"
                style={styles.studioInput}
              />

              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {[2, 5, 10, 25, 50, 100].map((r) => (
                  <Pressable
                    key={r}
                    onPress={() => void handleExpandRadiusHome(r)}
                    style={[
                      styles.studioRadPill,
                      { paddingVertical: 7 },
                      radiusKm === r && styles.studioPresetActive,
                    ]}
                  >
                    <Text style={[styles.studioPresetText, radiusKm === r && { color: Colors.primaryDark }]}>
                      {r}km
                    </Text>
                  </Pressable>
                ))}
                <TextInput
                  value={customKmInput}
                  onChangeText={(txt) => setCustomKmInput(txt.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  placeholder="KM"
                  placeholderTextColor="#C4B5FD"
                  maxLength={3}
                  style={[
                    styles.studioInput,
                    { width: 58, paddingVertical: 6, paddingHorizontal: 8, textAlign: 'center', fontSize: 12 },
                  ]}
                />
                <Pressable
                  onPress={() => {
                    const n = Number(customKmInput);
                    if (Number.isFinite(n) && n >= 1) void handleExpandRadiusHome(n);
                  }}
                  style={[styles.studioRadPill, { paddingVertical: 7, backgroundColor: '#FFF' }]}
                >
                  <Text style={[styles.studioPresetText, { color: Colors.primaryDark }]}>Set km</Text>
                </Pressable>
              </View>

              {placeSuggestions.length > 0 && (
                <View style={{ backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: 12, overflow: 'hidden' }}>
                  {placeSuggestions.map((p) => (
                    <Pressable
                      key={`${p.label}-${p.latitude}`}
                      onPress={() => {
                        manualLabelEditedRef.current = true;
                        setAreaLabel(p.label);
                        setPlaceSuggestions([]);
                        void setManualLocation(p.latitude, p.longitude, p.label);
                      }}
                      style={{ paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#EDE9FE' }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.navy }} numberOfLines={1}>
                        {p.label}
                      </Text>
                      <Text style={{ fontSize: 10, color: Colors.textMuted }} numberOfLines={1}>
                        {p.placeName}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {!isOnline ? (
                <Pressable onPress={() => void toggleAvailability()} style={styles.studioCtaBtn}>
                  <Text style={styles.studioCtaText}>⚡ Go Online First to Start Searching →</Text>
                </Pressable>
              ) : activeRequest ? (
                <Pressable onPress={() => setDrawerOpen(false)} style={styles.studioCtaBtn}>
                  <Text style={styles.studioCtaText}>View Live Blinking Radar on Map →</Text>
                </Pressable>
              ) : (
                <Pressable onPress={() => void handleCreateRequest()} disabled={busy} style={styles.studioCtaBtn}>
                  {busy ? (
                    <ActivityIndicator color={Colors.primaryDark} />
                  ) : (
                    <Text style={styles.studioCtaText}>Find Nearby Matches (Live Radar) →</Text>
                  )}
                </Pressable>
              )}
            </View>

            {/* Map Style Toggle */}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable
                onPress={() => setHomeMapMode('google')}
                style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, homeMapMode === 'google' && styles.radPillActive]}
              >
                <Text style={[styles.radText, homeMapMode === 'google' && { color: '#FFF' }]}>Google Maps</Text>
              </Pressable>
              <Pressable
                onPress={() => setHomeMapMode('radar')}
                style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, (homeMapMode === 'radar' || homeMapMode === 'streets') && styles.radPillActive]}
              >
                <Text style={[styles.radText, (homeMapMode === 'radar' || homeMapMode === 'streets') && { color: '#FFF' }]}>
                  Tactical Radar
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setHomeMapMode('satellite')}
                style={[styles.radPill, { flex: 1, paddingVertical: 8, alignItems: 'center' }, homeMapMode === 'satellite' && styles.radPillActive]}
              >
                <Text style={[styles.radText, homeMapMode === 'satellite' && { color: '#FFF' }]}>Satellite</Text>
              </Pressable>
            </View>

            {/* Quick Shortcuts */}
            <View style={styles.quickGrid}>
              {[
                { label: '5-Step Create', icon: 'add-circle' as const, onPress: () => { setDrawerOpen(false); navigation.navigate('CreateRequest', { direction, amount: Number(amount) || 1000 }); } },
                { label: `Incoming${incomingCount ? ` (${incomingCount})` : ''}`, icon: 'mail-unread' as const, onPress: () => { setDrawerOpen(false); navigation.navigate('Matches'); } },
                { label: 'Full Map', icon: 'map' as const, onPress: () => { setDrawerOpen(false); navigation.navigate('LiveMap', { radiusKm }); } },
                { label: 'Safety First', icon: 'shield-checkmark' as const, onPress: () => { setDrawerOpen(false); navigation.navigate('SafetyHelp'); } },
              ].map((item) => (
                <Pressable key={item.label} onPress={item.onPress} style={styles.quickCell}>
                  <Ionicons name={item.icon} size={18} color={Colors.primary} />
                  <Text style={styles.quickCellLabel} numberOfLines={1}>{item.label}</Text>
                </Pressable>
              ))}
            </View>

            {/* Active Matches Summary */}
            <Pressable
              onPress={() => {
                setDrawerOpen(false);
                navigation.navigate('Matches');
              }}
              style={styles.activeCountCard}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.onlineTitle}>Active Matches</Text>
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{activeMatches.length}</Text>
                </View>
              </View>
              <Text style={styles.mapLink}>View All ›</Text>
            </Pressable>

            {/* Nearby Requests List */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Nearby Requests ({broadcasts.length})</Text>
              <Pressable onPress={() => { setDrawerOpen(false); navigation.navigate('LiveMap', { radiusKm }); }}>
                <Text style={styles.mapLink}>Open Full Map →</Text>
              </Pressable>
            </View>

            {broadcasts.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ionicons name="radio-outline" size={26} color="#94A3B8" />
                <Text style={styles.emptyText}>
                  No nearby peer requests within {radiusKm} km right now. Increase KM radius above to scan wider!
                </Text>
              </View>
            ) : (
              broadcasts.map((b) => (
                <View key={b.requestId} style={styles.bcCard}>
                  <View style={styles.bcTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.bcName}>
                        {b.requester.verifiedLegalName || b.requester.name} · {formatINR(b.amount)}
                      </Text>
                      <Text style={styles.bcSub}>
                        {b.direction === 'CASH_TO_UPI' ? 'Has Cash -> Wants UPI' : 'Has UPI -> Wants Cash'} ·{' '}
                        {b.distanceKm.toFixed(1)} km (~{b.etaMinutes} min)
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => handleAcceptBroadcast(b.requestId)}
                      style={styles.acceptBtn}
                    >
                      <Text style={styles.acceptText}>Accept</Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}

            {/* Recent Exchanges Activity */}
            {recentExchanges.length > 0 && (
              <View style={styles.card}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.cardTitle}>Recent Activity</Text>
                  <Pressable onPress={() => { setDrawerOpen(false); navigation.navigate('Matches'); }}>
                    <Text style={styles.mapLink}>View All →</Text>
                  </Pressable>
                </View>
                {recentExchanges.slice(0, 3).map((rec) => (
                  <View key={rec.id} style={styles.recentRow}>
                    <Text style={styles.bcName}>
                      {rec.counterparty?.name || 'Verified Peer'} · {formatINR(rec.agreedAmount)}
                    </Text>
                    <Text style={styles.mapLink}>{rec.completionStatus}</Text>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        </Animated.View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  onlineSwitchTrack: {
    width: 96,
    height: 34,
    borderRadius: 99,
    justifyContent: 'center',
    position: 'relative',
    padding: 3,
    elevation: 2,
  },
  onlineSwitchKnob: {
    position: 'absolute',
    left: 3,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  knobInnerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  switchLabelWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlinePillText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '900',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  roundActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  avatarBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#EDE9FE',
  },
  avatarImg: { width: 36, height: 36 },
  avatarInitial: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  badgeDot: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: Colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeDotText: { color: '#FFF', fontSize: 9, fontWeight: '900' },
  amberBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FDE047',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  amberIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: 'rgba(120, 53, 15, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  amberTitle: { fontSize: 13, fontWeight: '900', color: '#1E293B' },
  amberSub: { fontSize: 11, fontWeight: '600', color: '#475569' },
  amberActionBtn: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  amberActionText: { fontSize: 12, fontWeight: '900', color: '#1E293B' },
  activeBannerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#059669',
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  activeBannerText: { color: '#FFF', fontSize: 12, fontWeight: '900' },
  capBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  capBannerText: { flex: 1, fontSize: 11, fontWeight: '700', color: Colors.primaryDark },
  mapStage: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  gpsWaitStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 24,
    backgroundColor: '#F5F3FF',
  },
  gpsWaitTitle: { fontSize: 13, fontWeight: '800', color: Colors.navy, textAlign: 'center' },
  gpsRetryBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  gpsRetryText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  floatErr: {
    position: 'absolute',
    top: 102,
    left: 14,
    right: 14,
    backgroundColor: 'rgba(254, 242, 242, 0.96)',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    zIndex: 25,
    elevation: 6,
  },
  floatErrText: { fontSize: 12, fontWeight: '700', color: Colors.danger, textAlign: 'center' },
  floatOk: {
    position: 'absolute',
    top: 102,
    left: 14,
    right: 14,
    backgroundColor: 'rgba(236, 253, 245, 0.96)',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    zIndex: 25,
    elevation: 6,
  },
  floatOkText: { fontSize: 12, fontWeight: '700', color: '#047857', textAlign: 'center' },
  floatingBottomCardWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
  offlineHeroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 20,
    padding: 14,
    gap: 10,
    elevation: 10,
    shadowColor: '#0F172A',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    borderWidth: 1,
    borderColor: '#334155',
  },
  offlineHeroHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  offlineMoonCircle: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineHeroTitle: { fontSize: 15, fontWeight: '900', color: '#FFFFFF' },
  offlineHeroSub: { fontSize: 11, color: '#CBD5E1', lineHeight: 15, marginTop: 2 },
  goOnlineCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: '#10B981',
    borderRadius: 14,
    paddingVertical: 11,
  },
  goOnlineCtaText: { fontSize: 13, fontWeight: '900', color: '#FFFFFF' },
  quickOnlineCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
    elevation: 9,
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  quickOnlineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dirFlipPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  dirFlipText: { fontSize: 11, fontWeight: '900', color: Colors.primaryDark },
  quickRadiusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickKmChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickKmChipActive: {
    backgroundColor: Colors.primaryDark,
    borderColor: Colors.primaryDark,
  },
  quickKmText: { fontSize: 10, fontWeight: '900', color: Colors.navy },
  quickTapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickTapHint: { fontSize: 11, fontWeight: '800', color: Colors.textMuted },
  quickAmtChip: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  quickAmtText: { fontSize: 11, fontWeight: '900', color: '#FFF' },
  quickMoreChip: {
    marginLeft: 'auto',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  quickMoreText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  blinkitZoneCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    elevation: 8,
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  zoneLogoBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#6D28D9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoneLogoText: { color: '#FFF', fontSize: 11, fontWeight: '900', letterSpacing: -0.2 },
  zoneTitle: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  zoneSub: { fontSize: 11, fontWeight: '600', color: Colors.textMuted, marginTop: 2 },
  zoneDist: { fontSize: 11, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  youHereBtn: { alignItems: 'center', gap: 3 },
  youHereCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  youHereLabel: { fontSize: 10, fontWeight: '800', color: '#2563EB' },
  drawerBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.24)',
    zIndex: 28,
  },
  drawerContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    elevation: 20,
    zIndex: 30,
    shadowColor: '#0F172A',
    shadowOpacity: 0.22,
    shadowRadius: 14,
    borderTopWidth: 1,
    borderColor: '#EDE9FE',
  },
  drawerHandleArea: {
    height: DRAWER_PEEK_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  drawerHandleInner: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    gap: 1,
  },
  drawerPeekLabel: { fontSize: 11, fontWeight: '800', color: '#475569' },
  drawerScroll: { padding: 14, gap: 12, paddingBottom: 42 },
  studioCard: {
    backgroundColor: '#5B21B6',
    borderRadius: 22,
    padding: 16,
    gap: 10,
  },
  studioTitle: { fontSize: 17, fontWeight: '900', color: '#FFF' },
  studioFullBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  studioFullText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
  dirRow: { flexDirection: 'row', gap: 8 },
  studioDirPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
  },
  studioDirActive: { backgroundColor: '#FFF' },
  studioDirText: { fontSize: 11, fontWeight: '800', color: '#EDE9FE' },
  studioLabel: { fontSize: 11, fontWeight: '700', color: '#DDD6FE', marginTop: 2 },
  studioPreset: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
  },
  studioPresetActive: { backgroundColor: '#FFF' },
  studioPresetText: { fontSize: 12, fontWeight: '800', color: '#FFF' },
  studioRadPill: {
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  studioInput: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#FFF',
  },
  studioCtaBtn: {
    marginTop: 4,
    backgroundColor: '#FFF',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  studioCtaText: { color: Colors.primaryDark, fontSize: 14, fontWeight: '900' },
  radPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#F8FAFC',
  },
  radPillActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  radText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  quickGrid: { flexDirection: 'row', gap: 8 },
  quickCell: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  quickCellLabel: { fontSize: 10, fontWeight: '800', color: Colors.navy },
  activeCountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  onlineTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  countBadge: {
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 99,
  },
  countBadgeText: { fontSize: 13, fontWeight: '900', color: Colors.primaryDark },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  mapLink: { fontSize: 12, fontWeight: '800', color: Colors.primary },
  card: {
    backgroundColor: '#F8FAFC',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    gap: 8,
  },
  cardTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  emptyCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  emptyText: { fontSize: 12, color: Colors.textMuted, textAlign: 'center' },
  bcCard: {
    backgroundColor: '#FFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  bcTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bcName: { fontSize: 14, fontWeight: '800', color: Colors.navy },
  bcSub: { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  acceptBtn: { backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 11 },
  acceptText: { color: '#FFF', fontSize: 12, fontWeight: '800' },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
});
