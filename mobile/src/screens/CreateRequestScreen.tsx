import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { notifyMatchFoundState, triggerDispatchPopup } from '../components/LiveMatchPopupModal';
import { NativeMapCanvas } from '../components/NativeMapCanvas';
import { RapidoSearchingBar } from '../components/RapidoSearchingBar';
import { MAPBOX_PUBLIC_TOKEN } from '../config/env';
import { useAuth } from '../context/AuthContext';
import { useLiveLocation } from '../context/LocationContext';
import { useSocket } from '../context/SocketContext';
import { api, getApiErrorMessage } from '../services/api';
import { Colors, formatDistanceCompact, formatINR, formatUserRating } from '../theme/colors';
import { CandidateMatch, ExchangeDirection, NearbyOnlinePeer } from '../types';

const PRESET_AMOUNTS = [500, 1000, 2000, 5000, 10000];
const RADIUS_OPTIONS = [2, 5, 10, 25, 50, 100];
const EXPIRY_OPTIONS = [15, 30, 60];

export function CreateRequestScreen({
  route,
  navigation,
}: {
  route?: { params?: { direction?: ExchangeDirection; amount?: number } };
  navigation: { goBack: () => void; navigate: (screen: string, params?: Record<string, unknown>) => void };
}) {
  const { user, refreshUser } = useAuth();
  const isOnline = Boolean(user?.isAvailable);
  const { coords: globalCoords, areaLabel: globalAreaLabel } = useLiveLocation();
  const { socket } = useSocket();

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [direction, setDirection] = useState<ExchangeDirection>(
    route?.params?.direction || 'CASH_TO_UPI'
  );
  const [amount, setAmount] = useState(
    route?.params?.amount && route.params.amount >= 100 ? String(route.params.amount) : '1000'
  );
  const [allowPartial, setAllowPartial] = useState(false);
  const [minPartialAmount, setMinPartialAmount] = useState('500');
  const [note, setNote] = useState('');

  const [radiusKm, setRadiusKm] = useState(5);
  const [expiryMinutes, setExpiryMinutes] = useState(30);
  const [areaLabel, setAreaLabel] = useState(globalAreaLabel || user?.currentAreaLabel || 'Live GPS Spot');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(() => {
    if (globalCoords) return globalCoords;
    const c = user?.currentLocation?.coordinates;
    if (c && c.length === 2 && (c[0] !== 0 || c[1] !== 0)) {
      return { lat: c[1], lng: c[0] };
    }
    return null;
  });

  useEffect(() => {
    if (globalCoords && !coords) {
      setCoords(globalCoords);
      if (globalAreaLabel) setAreaLabel(globalAreaLabel);
    }
  }, [coords, globalAreaLabel, globalCoords]);

  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);

  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [activeCreatedAt, setActiveCreatedAt] = useState<string | undefined>(undefined);
  const [candidates, setCandidates] = useState<CandidateMatch[]>([]);
  const [nearbyPeers, setNearbyPeers] = useState<NearbyOnlinePeer[]>([]);
  const [invitedIds, setInvitedIds] = useState<string[]>([]);

  const [busy, setBusy] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');

  const detectGps = useCallback(async () => {
    setGpsBusy(true);
    setErr('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setErr('Enable GPS location permission or search your meetup area below.');
        return null;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const live = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setCoords(live);
      try {
        const rev = await api.get(`/maps/reverse?lat=${live.lat}&lng=${live.lng}`);
        const label = rev.data?.data?.areaLabel as string | undefined;
        if (label) setAreaLabel(label);
      } catch {
        // Optional reverse geocode
      }
      return live;
    } catch (e) {
      setErr(getApiErrorMessage(e));
      return null;
    } finally {
      setGpsBusy(false);
    }
  }, []);

  const loadActiveAndMatches = useCallback(async () => {
    try {
      const res = await api.get('/requests/active');
      const data = res.data?.data as {
        request?: {
          id: string;
          amount: number;
          direction: ExchangeDirection;
          searchRadiusKm: number;
          areaLabel: string;
          createdAt?: string;
        } | null;
        candidates?: CandidateMatch[];
        nearbyPeers?: NearbyOnlinePeer[];
      };
      if (data?.request?.id) {
        setActiveRequestId(data.request.id);
        setActiveCreatedAt(data.request.createdAt);
        setAmount(String(data.request.amount));
        setDirection(data.request.direction);
        setRadiusKm(data.request.searchRadiusKm);
        if (data.request.areaLabel) setAreaLabel(data.request.areaLabel);
        setCandidates(data.candidates || []);
        setNearbyPeers(data.nearbyPeers || []);
        setStep(5);
      } else {
        setActiveRequestId(null);
        setActiveCreatedAt(undefined);
      }
    } catch {
      // Ignore transient poll error
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!coords) void detectGps();
      void loadActiveAndMatches();
    }, [coords, detectGps, loadActiveAndMatches])
  );

  useEffect(() => {
    if (!socket || step !== 5) return;
    const refresh = () => void loadActiveAndMatches();
    socket.on('match:accepted', refresh);
    socket.on('rapido:broadcast_request', refresh);
    socket.on('nearby:compatible_request', refresh);
    socket.on('peer:location_updated', refresh);
    return () => {
      socket.off('match:accepted', refresh);
      socket.off('rapido:broadcast_request', refresh);
      socket.off('nearby:compatible_request', refresh);
      socket.off('peer:location_updated', refresh);
    };
  }, [loadActiveAndMatches, socket, step]);

  const handlePlaceSearch = async (text: string) => {
    setPlaceQuery(text);
    if (text.trim().length < 2) {
      setPlaceSuggestions([]);
      return;
    }
    setSearchingPlaces(true);
    try {
      const q = encodeURIComponent(text.trim());
      const geo = coords ? `&lat=${coords.lat}&lng=${coords.lng}` : '';
      const res = await api.get(`/maps/search?q=${q}${geo}`);
      setPlaceSuggestions(res.data?.data?.places || []);
    } catch {
      setPlaceSuggestions([]);
    } finally {
      setSearchingPlaces(false);
    }
  };

  const broadcastRequest = async () => {
    setErr('');
    setNotice('');
    if (!isOnline) {
      setErr('Aap abhi Offline hain! Searching start karne ke liye pehle Go Online dabayein.');
      return;
    }
    const numAmt = Number(amount);
    if (!Number.isFinite(numAmt) || numAmt < 100 || numAmt > 50000) {
      setErr('Amount must be between ₹100 and ₹50,000.');
      return;
    }
    setBusy(true);
    try {
      const live = coords || (await detectGps());
      if (!live) {
        setErr('GPS or area selection is required to locate nearby verified peers.');
        return;
      }
      const res = await api.post('/requests', {
        direction,
        amount: numAmt,
        allowPartial,
        ...(allowPartial ? { minPartialAmount: Math.min(numAmt, Math.max(100, Number(minPartialAmount) || 500)) } : {}),
        latitude: live.lat,
        longitude: live.lng,
        areaLabel: areaLabel.trim() || 'Live GPS Spot',
        searchRadiusKm: radiusKm,
        expiryMinutes,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      const createdReqId = res.data.data.request.id as string;
      const createdTs = res.data.data.request.createdAt as string | undefined;
      const foundCandidates = (res.data.data.candidates || []) as CandidateMatch[];
      setActiveRequestId(createdReqId);
      setActiveCreatedAt(createdTs);
      setCandidates(foundCandidates);
      await loadActiveAndMatches();
      setStep(5);
      if (foundCandidates.length > 0) {
        const best = foundCandidates[0];
        notifyMatchFoundState(true);
        triggerDispatchPopup({
          kind: 'COMPATIBLE_MATCH',
          targetRequestId: best.requestId,
          requesterRequestId: createdReqId,
          peer: best.user,
          direction: best.direction,
          amount: best.agreedAmount,
          distanceKm: best.distanceKm,
          etaMinutes: best.etaMinutes,
          matchScore: best.matchScore,
          areaLabel: best.areaLabel,
        });
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sendInvite = async (targetRequestId: string) => {
    if (!activeRequestId) return;
    setErr('');
    setBusy(true);
    try {
      await api.post('/matching/invite', {
        requesterRequestId: activeRequestId,
        targetRequestId,
      });
      setInvitedIds((prev) => [...prev, targetRequestId]);
      setNotice('Match invitation sent! Waiting for peer to accept.');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const expandRadius = async (newRadius: number) => {
    if (!activeRequestId) return;
    setErr('');
    setBusy(true);
    try {
      await api.patch(`/requests/${activeRequestId}/radius`, { searchRadiusKm: newRadius });
      setRadiusKm(newRadius);
      await loadActiveAndMatches();
      setNotice(`Search radius expanded to ${newRadius} km!`);
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancelActive = async () => {
    if (!activeRequestId) return;
    setBusy(true);
    try {
      await api.delete(`/requests/${activeRequestId}`);
      setActiveRequestId(null);
      setCandidates([]);
      setStep(1);
      setNotice('Request cancelled.');
    } catch (e) {
      setErr(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => (step > 1 && step < 5 ? setStep((step - 1) as 1 | 2 | 3 | 4) : navigation.goBack())} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={20} color={Colors.navy} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>Create Request</Text>
          <Text style={styles.topSub}>Step {step} of 5 · Ranked Peer Matchmaking</Text>
        </View>
      </View>

      {/* 5-Step Progress Indicator */}
      <View style={styles.stepBar}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => {
              if (n <= step && step < 5) setStep(n as 1 | 2 | 3 | 4 | 5);
            }}
            style={styles.stepDotWrap}
          >
            <View style={[styles.stepDot, step >= n && styles.stepDotActive, step === n && styles.stepDotCurrent]}>
              <Text style={[styles.stepDotText, step >= n && { color: '#FFF' }]}>{n}</Text>
            </View>
            {n < 5 ? <View style={[styles.stepLine, step > n && styles.stepLineActive]} /> : null}
          </Pressable>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {err ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{err}</Text>
          </View>
        ) : null}
        {notice ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}

        {step === 1 && (
          <View style={styles.card}>
            <Text style={styles.heading}>What do you have?</Text>
            <Text style={styles.sub}>Choose what you hold so we match opposite-side verified peers nearby.</Text>

            <View style={{ flexDirection: 'row', gap: 12, marginVertical: 4 }}>
              <Pressable
                onPress={() => setDirection('CASH_TO_UPI')}
                style={[styles.squareDirCard, direction === 'CASH_TO_UPI' && styles.squareCashActive]}
              >
                <View style={[styles.dirIcon, { backgroundColor: '#DCFCE7' }]}>
                  <Ionicons name="cash" size={28} color="#059669" />
                </View>
                <Text style={styles.squareDirTitle}>Cash</Text>
                <Text style={styles.squareDirSub}>(Give Cash)</Text>
              </Pressable>

              <Pressable
                onPress={() => setDirection('UPI_TO_CASH')}
                style={[styles.squareDirCard, direction === 'UPI_TO_CASH' && styles.bigDirActive]}
              >
                <View style={[styles.dirIcon, { backgroundColor: '#EDE9FE' }]}>
                  <Text style={{ fontSize: 14, fontWeight: '900', color: Colors.primary }}>UPI</Text>
                </View>
                <Text style={styles.squareDirTitle}>UPI</Text>
                <Text style={styles.squareDirSub}>(Give UPI)</Text>
              </Pressable>
            </View>

            <Pressable onPress={() => setStep(2)} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Next →</Text>
            </Pressable>
          </View>
        )}

        {step === 2 && (
          <View style={styles.card}>
            <Text style={styles.heading}>How much INR?</Text>
            <Text style={styles.sub}>Pick a preset or enter custom amount (₹100 – ₹50,000).</Text>

            <View style={styles.presetGrid}>
              {PRESET_AMOUNTS.map((amt) => (
                <Pressable
                  key={amt}
                  onPress={() => setAmount(String(amt))}
                  style={[styles.chip, Number(amount) === amt && styles.chipActive]}
                >
                  <Text style={[styles.chipText, Number(amount) === amt && { color: '#FFF' }]}>
                    {formatINR(amt)}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>Custom Amount (₹)</Text>
            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="number-pad"
              placeholder="1000"
              style={styles.input}
            />

            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchTitle}>Allow Partial Matches</Text>
                <Text style={styles.switchSub}>Match with peers carrying slightly less than full amount</Text>
              </View>
              <Switch
                value={allowPartial}
                onValueChange={setAllowPartial}
                trackColor={{ false: '#CBD5E1', true: '#C4B5FD' }}
                thumbColor={allowPartial ? Colors.primary : '#F8FAFC'}
              />
            </View>

            {allowPartial && (
              <>
                <Text style={styles.label}>Minimum Partial Amount (₹)</Text>
                <TextInput
                  value={minPartialAmount}
                  onChangeText={setMinPartialAmount}
                  keyboardType="number-pad"
                  placeholder="500"
                  style={styles.input}
                />
              </>
            )}

            <Text style={styles.label}>Meetup Note (Optional — no phone/UPI IDs)</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="e.g. Prefer ₹500 notes at Metro Gate 2"
              style={styles.input}
            />

            <View style={styles.rowGap}>
              <Pressable onPress={() => setStep(1)} style={styles.secondaryBtn}>
                <Text style={styles.secondaryText}>← Back</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const n = Number(amount);
                  if (!Number.isFinite(n) || n < 100 || n > 50000) {
                    setErr('Enter an amount between ₹100 and ₹50,000.');
                    return;
                  }
                  setErr('');
                  setStep(3);
                }}
                style={[styles.primaryBtn, { flex: 1 }]}
              >
                <Text style={styles.primaryBtnText}>Next: Location &amp; Radius →</Text>
              </Pressable>
            </View>
          </View>
        )}

        {step === 3 && (
          <View style={styles.card}>
            <Text style={styles.heading}>Location &amp; Search Radius</Text>
            <Text style={styles.sub}>Only approximate zone is shown publicly until both parties accept.</Text>

            <Pressable onPress={detectGps} disabled={gpsBusy} style={styles.gpsBtn}>
              <Ionicons name="locate" size={18} color={Colors.primary} />
              <Text style={styles.gpsBtnText}>
                {gpsBusy ? 'Detecting Live GPS...' : coords ? `GPS Active (${areaLabel})` : 'Detect Live GPS'}
              </Text>
            </Pressable>

            <Text style={styles.label}>Search Landmark / Area</Text>
            <TextInput
              value={placeQuery}
              onChangeText={handlePlaceSearch}
              placeholder="Search metro station, mall, locality..."
              style={styles.input}
            />
            {searchingPlaces ? <ActivityIndicator color={Colors.primary} /> : null}
            {placeSuggestions.slice(0, 4).map((p) => (
              <Pressable
                key={`${p.label}-${p.latitude}`}
                onPress={() => {
                  setCoords({ lat: p.latitude, lng: p.longitude });
                  setAreaLabel(p.label);
                  setPlaceQuery(p.label);
                  setPlaceSuggestions([]);
                }}
                style={styles.placeItem}
              >
                <Ionicons name="location-outline" size={16} color={Colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.placeName}>{p.label}</Text>
                  <Text style={styles.placeSub} numberOfLines={1}>{p.placeName}</Text>
                </View>
              </Pressable>
            ))}

            <Text style={styles.label}>Selected Area Label</Text>
            <TextInput value={areaLabel} onChangeText={setAreaLabel} style={styles.input} />

            <Text style={styles.label}>Search Radius (Presets or Custom 1–250 km)</Text>
            <View style={styles.presetGrid}>
              {RADIUS_OPTIONS.map((r) => (
                <Pressable
                  key={r}
                  onPress={() => setRadiusKm(r)}
                  style={[styles.chip, radiusKm === r && styles.chipActive]}
                >
                  <Text style={[styles.chipText, radiusKm === r && { color: '#FFF' }]}>{r} km</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={String(radiusKm)}
              onChangeText={(txt) => {
                const n = Number(txt.replace(/[^0-9]/g, ''));
                if (Number.isFinite(n)) setRadiusKm(Math.max(1, Math.min(250, n)));
              }}
              keyboardType="number-pad"
              placeholder="Custom km (e.g. 80 or 120)"
              style={[styles.input, { marginTop: 4 }]}
            />

            <Text style={styles.label}>Request Expiry</Text>
            <View style={styles.presetGrid}>
              {EXPIRY_OPTIONS.map((m) => (
                <Pressable
                  key={m}
                  onPress={() => setExpiryMinutes(m)}
                  style={[styles.chip, expiryMinutes === m && styles.chipActive]}
                >
                  <Text style={[styles.chipText, expiryMinutes === m && { color: '#FFF' }]}>{m} min</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.rowGap}>
              <Pressable onPress={() => setStep(2)} style={styles.secondaryBtn}>
                <Text style={styles.secondaryText}>← Back</Text>
              </Pressable>
              <Pressable onPress={() => setStep(4)} style={[styles.primaryBtn, { flex: 1 }]}>
                <Text style={styles.primaryBtnText}>Next: Review Request →</Text>
              </Pressable>
            </View>
          </View>
        )}

        {step === 4 && (
          <View style={styles.card}>
            <Text style={styles.heading}>Review &amp; Broadcast</Text>
            <View style={styles.summaryBox}>
              <Text style={styles.sumRow}>
                Direction: <Text style={styles.sumVal}>{direction === 'CASH_TO_UPI' ? 'Give Cash → Get UPI' : 'Pay UPI → Get Cash'}</Text>
              </Text>
              <Text style={styles.sumRow}>
                Amount: <Text style={styles.sumVal}>{formatINR(Number(amount) || 0)}</Text>
              </Text>
              <Text style={styles.sumRow}>
                Partial Match: <Text style={styles.sumVal}>{allowPartial ? `Yes (min ${formatINR(Number(minPartialAmount) || 500)})` : 'Exact only'}</Text>
              </Text>
              <Text style={styles.sumRow}>
                Meetup Zone: <Text style={styles.sumVal}>{areaLabel} ({radiusKm} km radius)</Text>
              </Text>
              <Text style={styles.sumRow}>
                Valid For: <Text style={styles.sumVal}>{expiryMinutes} minutes</Text>
              </Text>
            </View>

            <View style={styles.rowGap}>
              <Pressable onPress={() => setStep(3)} style={styles.secondaryBtn}>
                <Text style={styles.secondaryText}>← Edit</Text>
              </Pressable>
              {!isOnline ? (
                <Pressable
                  onPress={() => {
                    void api
                      .patch('/profile', { isAvailable: true })
                      .then(() => refreshUser())
                      .then(() => setNotice('⚡ You are Online! Ab Find & Broadcast Match dabayein!'));
                  }}
                  style={[styles.primaryBtn, { flex: 1, backgroundColor: '#10B981' }]}
                >
                  <Text style={styles.primaryBtnText}>⚡ Go Online to Search →</Text>
                </Pressable>
              ) : (
                <Pressable onPress={broadcastRequest} disabled={busy} style={[styles.primaryBtn, { flex: 1 }]}>
                  {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryBtnText}>Find &amp; Broadcast Match</Text>}
                </Pressable>
              )}
            </View>
          </View>
        )}

        {step === 5 && (
          <View style={{ gap: 12 }}>
            <RapidoSearchingBar
              amount={Number(amount) || 1000}
              direction={direction}
              areaLabel={areaLabel}
              radiusKm={radiusKm}
              createdAt={activeCreatedAt}
              matchFound={candidates.length > 0}
              nearbyCount={candidates.length}
              onFindCandidates={() => navigation.navigate('LiveMap', { focusActiveSearch: true, preferredMode: 'google', radiusKm })}
              onExpandRadius={expandRadius}
              onCancel={cancelActive}
            />
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.heading}>Live Google Radar ({candidates.length} matches)</Text>
                <Pressable onPress={() => navigation.navigate('LiveMap', { preferredMode: 'google' })}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: Colors.primary }}>Full Screen →</Text>
                </Pressable>
              </View>
              <NativeMapCanvas
                centerLat={coords?.lat || 19.076}
                centerLng={coords?.lng || 72.8777}
                radiusKm={radiusKm}
                mode="google"
                mapboxToken={MAPBOX_PUBLIC_TOKEN}
                peers={candidates.map((c) => ({
                  requestId: c.requestId,
                  headline: `${formatINR(c.agreedAmount)} nearby`,
                  message: `${c.distanceKm.toFixed(1)} km away`,
                  requester: c.user,
                  direction: c.direction,
                  amount: c.agreedAmount,
                  distanceKm: c.distanceKm,
                  etaMinutes: c.etaMinutes ?? Math.max(2, Math.round(c.distanceKm * 12)),
                  areaLabel: c.areaLabel,
                  approximateLocation: c.approximateLocation,
                  expiresAt: c.expiresAt,
                }))}
                onlinePeers={nearbyPeers}
                height={200}
                interactive={false}
                scanning={Boolean(activeRequestId)}
                matchFound={candidates.length > 0}
              />
            </View>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.heading}>Live Ranked Matches ({candidates.length})</Text>
                <Pressable onPress={loadActiveAndMatches}>
                  <Ionicons name="refresh" size={20} color={Colors.primary} />
                </Pressable>
              </View>
              <Text style={styles.sub}>
                Broadcasting {formatINR(Number(amount) || 0)} near {areaLabel} ({radiusKm} km)
              </Text>

              <View style={[styles.presetGrid, { marginTop: 6 }]}>
                {[10, 25, 50, 100, 150].map((r) => (
                  <Pressable key={r} onPress={() => expandRadius(r)} style={styles.chip}>
                    <Text style={styles.chipText}>Expand {r}km</Text>
                  </Pressable>
                ))}
                <Pressable onPress={cancelActive} style={[styles.chip, { borderColor: '#FECACA', backgroundColor: '#FEF2F2' }]}>
                  <Text style={[styles.chipText, { color: Colors.danger }]}>Cancel Request</Text>
                </Pressable>
              </View>
            </View>

            {candidates.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.emptyTitle}>No instant ranked candidates yet</Text>
                <Text style={styles.sub}>
                  Your request is live for nearby verified peers. Expand radius or ask FlipZo AI Concierge for help.
                </Text>
                <Pressable onPress={() => navigation.navigate('AiConcierge')} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>Ask FlipZo AI Concierge</Text>
                </Pressable>
              </View>
            ) : (
              candidates.map((c) => {
                const invited = invitedIds.includes(c.requestId);
                return (
                  <View key={c.requestId} style={styles.card}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.candName}>{c.user.verifiedLegalName || c.user.name}</Text>
                      <View style={styles.scorePill}>
                        <Text style={styles.scoreText}>Match {Math.round(c.matchScore)}%</Text>
                      </View>
                    </View>
                    <Text style={styles.sub}>
                      {formatINR(c.agreedAmount)} · {formatDistanceCompact(c.distanceKm)} · ★ {formatUserRating(c.user.reputation)} · {c.areaLabel}
                    </Text>
                    <Pressable
                      disabled={invited || busy}
                      onPress={() => sendInvite(c.requestId)}
                      style={[styles.primaryBtn, invited && { backgroundColor: Colors.success }]}
                    >
                      <Text style={styles.primaryBtnText}>{invited ? 'Invitation Sent ✓' : 'Send Match Invitation'}</Text>
                    </Pressable>
                  </View>
                );
              })
            )}

            {nearbyPeers.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.heading}>Online Verified Peers Nearby ({nearbyPeers.length})</Text>
                {nearbyPeers.map((p) => (
                  <View key={p.user.id} style={styles.peerRow}>
                    <Text style={styles.placeName}>{p.user.name}</Text>
                    <Text style={styles.placeSub}>
                      {formatDistanceCompact(p.distanceKm)} · {p.areaLabel}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.card,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backBtn: { padding: 6, borderRadius: 10, backgroundColor: Colors.primarySoft },
  topTitle: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  topSub: { fontSize: 12, fontWeight: '600', color: Colors.textMuted },
  stepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    backgroundColor: Colors.card,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  stepDotWrap: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  stepDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: { backgroundColor: Colors.primary },
  stepDotCurrent: { borderWidth: 2, borderColor: '#C4B5FD' },
  stepDotText: { fontSize: 11, fontWeight: '900', color: Colors.textMuted },
  stepLine: { flex: 1, height: 2, backgroundColor: '#E2E8F0', marginHorizontal: 4 },
  stepLineActive: { backgroundColor: Colors.primary },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  card: {
    backgroundColor: Colors.card,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 10,
  },
  heading: { fontSize: 17, fontWeight: '900', color: Colors.navy },
  sub: { fontSize: 12, fontWeight: '600', color: Colors.textMuted, lineHeight: 17 },
  bigDirCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: '#FAFAFF',
  },
  bigDirActive: { borderColor: Colors.primary, backgroundColor: Colors.primarySoft },
  squareDirCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 22,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: '#FAFAFF',
    gap: 6,
  },
  squareCashActive: { borderColor: '#10B981', backgroundColor: '#ECFDF5' },
  squareDirTitle: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  squareDirSub: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
  dirIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dirTitle: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  dirDesc: { fontSize: 11, fontWeight: '600', color: Colors.textMuted, marginTop: 2 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FAFAFF',
  },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 12, fontWeight: '800', color: Colors.navy },
  label: { fontSize: 12, fontWeight: '800', color: Colors.navy, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    backgroundColor: '#FAFAFF',
    color: Colors.navy,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  switchTitle: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  switchSub: { fontSize: 11, color: Colors.textMuted },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primarySoft,
    paddingVertical: 11,
    borderRadius: 14,
  },
  gpsBtnText: { fontSize: 13, fontWeight: '800', color: Colors.primaryDark },
  placeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  placeName: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  placeSub: { fontSize: 11, color: Colors.textMuted },
  summaryBox: { backgroundColor: '#FAFAFF', borderRadius: 14, padding: 12, gap: 6 },
  sumRow: { fontSize: 13, color: Colors.textMuted, fontWeight: '600' },
  sumVal: { color: Colors.navy, fontWeight: '800' },
  rowGap: { flexDirection: 'row', gap: 10, marginTop: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  primaryBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  secondaryBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: Colors.navy, fontSize: 13, fontWeight: '800' },
  candName: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  scorePill: { backgroundColor: '#DCFCE7', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  scoreText: { fontSize: 11, fontWeight: '900', color: '#065F46' },
  peerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  emptyTitle: { fontSize: 15, fontWeight: '900', color: Colors.navy },
  errBox: { backgroundColor: '#FEF2F2', borderRadius: 12, padding: 12 },
  errText: { color: Colors.danger, fontSize: 12, fontWeight: '700' },
  okBox: { backgroundColor: '#DCFCE7', borderRadius: 12, padding: 12 },
  okText: { color: '#065F46', fontSize: 12, fontWeight: '700' },
});
