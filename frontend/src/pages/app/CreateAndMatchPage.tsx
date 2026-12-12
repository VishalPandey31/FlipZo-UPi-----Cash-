import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Banknote,
  Bot,
  Compass,
  List,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Radar,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Star,
  XCircle,
} from 'lucide-react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';
import { NearbyMap } from '../../components/map/NearbyMap';
import { SelectedPeerActionCard } from '../../components/map/SelectedPeerActionCard';
import {
  DirectionBadge,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  VerificationBadge,
} from '../../components/ui/StateViews';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { api, getApiErrorMessage } from '../../lib/api';
import { formatINR, formatTimeRemaining } from '../../lib/format';
import {
  detectBrowserPosition,
  estimateWalkingMinutes,
  getInitialCenterForUser,
  getLocationDiagnosticMessage,
  getUserProfileLocation,
  haversineDistanceKmClient,
  readSavedLocation,
  reverseGeocodeArea,
  saveVerifiedLocation,
} from '../../lib/location';
import {
  CandidateMatch,
  DispatchTelemetry,
  ExchangeDirection,
  ExchangeRequestItem,
  NearbyOnlinePeer,
} from '../../types';

const PRESET_AREAS = [
  { label: 'Indiranagar 100ft Road, Bengaluru', lat: 12.9784, lng: 77.6412 },
  { label: 'Koramangala 4th Block, Bengaluru', lat: 12.9352, lng: 77.6271 },
  { label: 'MG Road Metro, Bengaluru', lat: 12.9756, lng: 77.6066 },
  { label: 'Connaught Place, New Delhi', lat: 28.6315, lng: 77.2167 },
  { label: 'Bandra West, Mumbai', lat: 19.0596, lng: 72.8295 },
];

type LiveStatus =
  | 'SEARCHING'
  | 'MATCH_FOUND'
  | 'WAITING_FOR_RESPONSE'
  | 'REQUEST_ACCEPTED'
  | 'NO_MATCHES_FOUND'
  | 'EXPIRED';

export function CreateAndMatchPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, setUser } = useAuth();
  const { socket } = useSocket();
  const initialLoc = getInitialCenterForUser(user, {
    lat: 12.9784,
    lng: 77.6412,
    areaLabel: 'Indiranagar 100ft Road, Bengaluru',
  });

  const initialDir =
    searchParams.get('direction') === 'UPI_TO_CASH' ? 'UPI_TO_CASH' : 'CASH_TO_UPI';
  const initialAmountParam = searchParams.get('amount');

  // Form state
  const [direction, setDirection] = useState<ExchangeDirection>(initialDir);
  const [amount, setAmount] = useState<string>(
    initialAmountParam && Number(initialAmountParam) >= 100 ? initialAmountParam : '1000'
  );
  const [radiusKm, setRadiusKm] = useState<number>(2);
  const [customRadius, setCustomRadius] = useState<string>('');
  const [allowPartial, setAllowPartial] = useState(false);
  const [minPartial, setMinPartial] = useState('500');
  const [expiryMinutes, setExpiryMinutes] = useState(30);
  const [note, setNote] = useState('');

  // Hydrate initial location from recent verified GPS or saved profile if available
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: initialLoc.lat,
    lng: initialLoc.lng,
  });
  const [areaLabel, setAreaLabel] = useState(initialLoc.areaLabel);
  const [locationPermission, setLocationPermission] = useState<
    'prompt' | 'granted' | 'denied' | 'detecting'
  >('prompt');
  const [locationSource, setLocationSource] = useState<'gps' | 'network' | 'manual'>('manual');
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [routePreview, setRoutePreview] = useState<{
    distanceKm: number;
    durationMinutes: number;
    routeCoordinates: Array<[number, number]>;
  } | null>(null);
  const autoLocatedRef = useRef(false);
  const areaLabelEditedManuallyRef = useRef(false);

  // Matching interaction state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [viewMode, setViewMode] = useState<'split' | 'list' | 'map'>('split');
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateMatch | null>(null);
  const [selectedOnlinePeer, setSelectedOnlinePeer] = useState<NearbyOnlinePeer | null>(null);
  const [livePeerCoords, setLivePeerCoords] = useState<
    Record<string, { approximateLocation: [number, number]; areaLabel?: string }>
  >({});
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [invitedRequestIds, setInvitedRequestIds] = useState<string[]>([]);
  const [waitingMatchId, setWaitingMatchId] = useState<string | null>(null);
  const [acceptedMatchId, setAcceptedMatchId] = useState<string | null>(null);
  const [scanElapsed, setScanElapsed] = useState(0);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [showAiConcierge, setShowAiConcierge] = useState(false);

  const {
    data: activeData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['active-request'],
    queryFn: async () => {
      const res = await api.get('/requests/active');
      return res.data.data as {
        request: ExchangeRequestItem | null;
        candidates: CandidateMatch[];
        nearbyPeers?: NearbyOnlinePeer[];
        dispatchTelemetry?: DispatchTelemetry;
      };
    },
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (!activeData?.request) {
      setScanElapsed(0);
      return;
    }
    const createdMs = new Date(activeData.request.createdAt).getTime();
    const updateTick = () => {
      setScanElapsed(Math.max(1, Math.floor((Date.now() - createdMs) / 1000)));
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    return () => clearInterval(timer);
  }, [activeData?.request]);

  useEffect(() => {
    if (!socket) return;

    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['active-request'] });
    };

    const onAccepted = (payload: { matchId: string }) => {
      setAcceptedMatchId(payload.matchId);
      setWaitingMatchId(null);
      refresh();
      setTimeout(() => navigate(`/app/match/${payload.matchId}`), 1200);
    };

    const onRejected = () => {
      setWaitingMatchId(null);
      setInvitedRequestIds([]);
      setActionMessage('The counterparty declined. Select another nearby match below.');
      refresh();
    };

    const onPeerLocationUpdated = (ev: {
      userId?: string;
      approximateLocation?: [number, number];
      areaLabel?: string;
    }) => {
      if (
        !ev?.userId ||
        !Array.isArray(ev.approximateLocation) ||
        ev.approximateLocation.length !== 2
      ) {
        return;
      }
      setLivePeerCoords((prev) => ({
        ...prev,
        [ev.userId!]: {
          approximateLocation: ev.approximateLocation!,
          areaLabel: ev.areaLabel,
        },
      }));
    };

    socket.on('nearby:compatible_request', refresh);
    socket.on('match:accepted', onAccepted);
    socket.on('match:rejected', onRejected);
    socket.on('request:expired', refresh);
    socket.on('peer:location_updated', onPeerLocationUpdated);

    return () => {
      socket.off('nearby:compatible_request', refresh);
      socket.off('match:accepted', onAccepted);
      socket.off('match:rejected', onRejected);
      socket.off('request:expired', refresh);
      socket.off('peer:location_updated', onPeerLocationUpdated);
    };
  }, [socket, queryClient, navigate]);

  const reverseReqIdRef = useRef(0);

  const resolveReadableArea = async (lat: number, lng: number, fallbackLabel: string) => {
    const reqId = ++reverseReqIdRef.current;
    try {
      const res = await api.get(`/maps/reverse?lat=${lat}&lng=${lng}`);
      if (reqId !== reverseReqIdRef.current) return;
      const label = res.data?.data?.areaLabel;
      if (label && label !== 'Selected GPS Area') {
        setAreaLabel(label);
        try {
          const raw = localStorage.getItem('flipzo_last_gps');
          if (raw) {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            localStorage.setItem('flipzo_last_gps', JSON.stringify({ ...parsed, areaLabel: label }));
          }
        } catch {
          // Ignore storage quota errors
        }
        return;
      }
    } catch {
      if (reqId !== reverseReqIdRef.current) return;
    }
    if (reqId === reverseReqIdRef.current) {
      setAreaLabel((prev) =>
        prev && prev !== 'Selected GPS Area' && prev !== 'Current GPS Area' ? prev : fallbackLabel
      );
    }
  };

  useEffect(() => {
    const trimmed = placeQuery.trim();
    if (trimmed.length < 2) {
      setPlaceSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingPlaces(true);
      try {
        const res = await api.get(
          `/maps/search?q=${encodeURIComponent(trimmed)}&lat=${coords.lat}&lng=${coords.lng}`
        );
        setPlaceSuggestions(res.data?.data?.places || []);
      } catch {
        setPlaceSuggestions([]);
      } finally {
        setSearchingPlaces(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [placeQuery, coords.lat, coords.lng]);

  useEffect(() => {
    if (!areaLabelEditedManuallyRef.current) return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return;
    const trimmed = areaLabel.trim();
    if (trimmed.length < 3) return;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/maps/search?q=${encodeURIComponent(trimmed)}`);
        const top = res.data?.data?.places?.[0] as
          | { latitude: number; longitude: number }
          | undefined;
        if (top && areaLabelEditedManuallyRef.current) {
          setCoords({ lat: top.latitude, lng: top.longitude });
          setLocationSource('manual');
        }
      } catch {
        // Ignore transient geocode lookup error while typing
      }
    }, 550);
    return () => clearTimeout(timer);
  }, [areaLabel]);

  useEffect(() => {
    const req = activeData?.request;
    if (!req || !selectedCandidate) {
      setRoutePreview(null);
      return;
    }
    let cancelled = false;
    api
      .get(
        `/maps/route?fromLat=${req.approximateLocation[1]}&fromLng=${req.approximateLocation[0]}&toLat=${selectedCandidate.approximateLocation[1]}&toLng=${selectedCandidate.approximateLocation[0]}&profile=walking`
      )
      .then((res) => {
        if (!cancelled && res.data?.data) {
          setRoutePreview(res.data.data);
        }
      })
      .catch(() => {
        if (!cancelled) setRoutePreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeData?.request, selectedCandidate]);

  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [locatingActiveGps, setLocatingActiveGps] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const watchIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation?.clearWatch) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const applyDetectedCoords = (nextLat: number, nextLng: number, acc: number, labelHint?: string) => {
    setGpsAccuracyMeters(acc);
    setCoords({ lat: nextLat, lng: nextLng });
    setLocationSource('gps');
    setLocationPermission('granted');
    areaLabelEditedManuallyRef.current = false;
    void resolveReadableArea(nextLat, nextLng, labelHint || 'Current GPS Area');
    saveVerifiedLocation({ lat: nextLat, lng: nextLng, accuracy: acc, source: 'gps' });
    socket?.emit('location:update', { latitude: nextLat, longitude: nextLng });
    void api
      .post('/users/location', { latitude: nextLat, longitude: nextLng })
      .catch(() => undefined);
  };

  const fallbackToApproxNetworkLocation = async (
    markDeniedOnUi: boolean,
    reason?: 'INSECURE_HTTP' | 'PERMISSION_DENIED' | 'UNAVAILABLE'
  ) => {
    const saved = readSavedLocation(12 * 60 * 60 * 1000);
    if (saved) {
      setCoords({ lat: saved.lat, lng: saved.lng });
      setGpsAccuracyMeters(saved.accuracy || null);
      setLocationSource(saved.source === 'manual' ? 'manual' : 'gps');
      setLocationPermission('granted');
      if (saved.areaLabel) setAreaLabel(saved.areaLabel);
      else void resolveReadableArea(saved.lat, saved.lng, 'Saved GPS Area');
      if (markDeniedOnUi && reason) setLocationNotice(getLocationDiagnosticMessage(reason));
      return;
    }

    const fromProfile = getUserProfileLocation(user);
    if (fromProfile) {
      setCoords({ lat: fromProfile.lat, lng: fromProfile.lng });
      setAreaLabel(fromProfile.areaLabel);
      setLocationSource('manual');
      setLocationPermission(markDeniedOnUi ? 'denied' : 'granted');
      if (markDeniedOnUi && reason) setLocationNotice(getLocationDiagnosticMessage(reason));
      return;
    }

    try {
      const res = await api.get('/maps/current-approx');
      const approx = res.data?.data;
      if (approx?.latitude && approx?.longitude) {
        setCoords({ lat: Number(approx.latitude), lng: Number(approx.longitude) });
        if (approx.areaLabel) {
          setAreaLabel(approx.areaLabel);
        }
        setLocationSource('network');
        setLocationPermission(markDeniedOnUi ? 'denied' : 'granted');
        if (markDeniedOnUi && reason) setLocationNotice(getLocationDiagnosticMessage(reason));
        return;
      }
    } catch {
      // Ignore fallback errors cleanly
    }
    if (markDeniedOnUi) {
      setLocationPermission('denied');
      if (reason) setLocationNotice(getLocationDiagnosticMessage(reason));
    }
  };

  const detectLocation = async (silent = false) => {
    setLocationPermission('detecting');
    if (!silent) setLocationNotice('');

    const res = await detectBrowserPosition();
    if (!res.ok) {
      await fallbackToApproxNetworkLocation(!silent, res.reason);
      return;
    }

    // Avoid overwriting accurate/manual pin on passive load with a coarse >3.5km ISP bounce
    if (res.accuracy > 3500) {
      const saved = readSavedLocation(30 * 60 * 1000);
      if (
        saved &&
        (saved.source === 'manual' || (typeof saved.accuracy === 'number' && saved.accuracy <= 2500))
      ) {
        setCoords({ lat: saved.lat, lng: saved.lng });
        setGpsAccuracyMeters(saved.accuracy || null);
        setLocationSource(saved.source === 'manual' ? 'manual' : 'gps');
        setLocationPermission('granted');
        if (saved.areaLabel) setAreaLabel(saved.areaLabel);
        else void resolveReadableArea(saved.lat, saved.lng, 'Current GPS Area');
        return;
      }
      if (!silent) {
        setLocationNotice(
          `Windows/Wi-Fi coarse location (~${Math.round(res.accuracy / 1000)} km) mila hai. Exact street ke liye upar Search me apna locality select karein.`
        );
      }
    }

    applyDetectedCoords(res.lat, res.lng, res.accuracy);
  };

  useEffect(() => {
    if (autoLocatedRef.current) return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return;
    autoLocatedRef.current = true;
    void detectLocation(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setActionMessage('');

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 100 || parsedAmount > 50000) {
      setSubmitError('Please enter a valid rupee amount between ₹100 and ₹50,000.');
      return;
    }

    const effectiveRadius = customRadius ? Number(customRadius) : radiusKm;
    if (!Number.isFinite(effectiveRadius) || effectiveRadius < 0.5 || effectiveRadius > 25) {
      setSubmitError('Search radius must be between 0.5 km and 25 km.');
      return;
    }

    setSubmitting(true);
    try {
      let submitLat = coords.lat;
      let submitLng = coords.lng;
      if (
        areaLabelEditedManuallyRef.current &&
        areaLabel.trim().length >= 3 &&
        !(typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
      ) {
        try {
          const geoRes = await api.get(`/maps/search?q=${encodeURIComponent(areaLabel.trim())}`);
          const top = geoRes.data?.data?.places?.[0] as
            | { latitude: number; longitude: number }
            | undefined;
          if (top) {
            submitLat = top.latitude;
            submitLng = top.longitude;
            setCoords({ lat: submitLat, lng: submitLng });
          }
        } catch {
          // Keep current coords if geocode fails
        }
      }

      await api.post('/requests', {
        direction,
        amount: parsedAmount,
        allowPartialMatch: allowPartial,
        minimumMatchAmount: allowPartial ? Number(minPartial) || 100 : parsedAmount,
        maximumMatchAmount: parsedAmount,
        latitude: submitLat,
        longitude: submitLng,
        areaLabel,
        searchRadiusKm: effectiveRadius,
        expiryMinutes,
        note,
      });
      await queryClient.invalidateQueries({ queryKey: ['active-request'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setSubmitError(getApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleExpandRadius = async (newRadius: number) => {
    if (!activeData?.request) return;
    setActionMessage('');
    try {
      await api.patch(`/requests/${activeData.request.id}/radius`, {
        searchRadiusKm: newRadius,
      });
      await queryClient.invalidateQueries({ queryKey: ['active-request'] });
    } catch (err) {
      setSubmitError(getApiErrorMessage(err));
    }
  };

  const updateActiveRequestLocation = async (
    lat: number,
    lng: number,
    label?: string,
    source: 'gps' | 'manual' = 'manual',
    accuracy?: number
  ) => {
    if (!activeData?.request) return;
    const cleanLat = Number(lat.toFixed(5));
    const cleanLng = Number(lng.toFixed(5));
    const resolvedLabel = label || (await reverseGeocodeArea(cleanLat, cleanLng, 'Live GPS Area'));
    await api.patch(`/requests/${activeData.request.id}/location`, {
      latitude: cleanLat,
      longitude: cleanLng,
      areaLabel: resolvedLabel,
    });
    socket?.emit('location:update', {
      latitude: cleanLat,
      longitude: cleanLng,
      areaLabel: resolvedLabel,
    });
    void api
      .post('/users/location', {
        latitude: cleanLat,
        longitude: cleanLng,
        areaLabel: resolvedLabel,
      })
      .then(() => {
        if (user) {
          setUser({
            ...user,
            currentLocation: { type: 'Point', coordinates: [cleanLng, cleanLat] },
            currentAreaLabel: resolvedLabel,
          });
        }
      })
      .catch(() => undefined);
    saveVerifiedLocation({
      lat: cleanLat,
      lng: cleanLng,
      areaLabel: resolvedLabel,
      accuracy,
      source,
    });
    setCoords({ lat: cleanLat, lng: cleanLng });
    setAreaLabel(resolvedLabel);
    setActionMessage(
      source === 'gps' && typeof accuracy === 'number' && accuracy > 3500
        ? `Wi-Fi/ISP coarse location (${resolvedLabel}, ~${Math.round(accuracy / 1000)} km). Exact street ke liye Search me area chunein.`
        : `Map & Search updated to ${resolvedLabel}.`
    );
    await queryClient.invalidateQueries({ queryKey: ['active-request'] });
  };

  const handleRecenterActiveToGps = async () => {
    if (!activeData?.request) return;
    setLocatingActiveGps(true);
    setActionMessage('Detecting live GPS location...');
    setSubmitError('');

    try {
      const pos = await detectBrowserPosition();
      if (pos.ok) {
        await updateActiveRequestLocation(pos.lat, pos.lng, undefined, 'gps', pos.accuracy);
        return;
      }

      const saved = readSavedLocation(12 * 60 * 60 * 1000);
      const profileLoc = getUserProfileLocation(user);
      const fallbackLoc = saved
        ? {
            lat: saved.lat,
            lng: saved.lng,
            areaLabel: saved.areaLabel || 'Saved Area',
          }
        : profileLoc;

      if (fallbackLoc) {
        await updateActiveRequestLocation(
          fallbackLoc.lat,
          fallbackLoc.lng,
          fallbackLoc.areaLabel,
          'manual',
          100
        );
        if (pos.reason === 'INSECURE_HTTP') {
          setActionMessage(
            `Saved area applied (${fallbackLoc.areaLabel}). HTTP (192.168...) par GPS blocked hai — Search se exact pin badal sakte ho.`
          );
        }
        return;
      }

      setActionMessage('');
      setSubmitError(getLocationDiagnosticMessage(pos.reason));
    } catch (err) {
      setActionMessage('');
      setSubmitError(getApiErrorMessage(err));
    } finally {
      setLocatingActiveGps(false);
    }
  };

  const handleCancelRequest = async () => {
    if (!activeData?.request) return;
    await api.delete(`/requests/${activeData.request.id}`);
    setWaitingMatchId(null);
    setInvitedRequestIds([]);
    await queryClient.invalidateQueries({ queryKey: ['active-request'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handleInvite = async (candidate: CandidateMatch) => {
    if (!activeData?.request) return;
    setInvitingId(candidate.requestId);
    setSubmitError('');
    setActionMessage('');
    try {
      const res = await api.post('/matching/invite', {
        requesterRequestId: activeData.request.id,
        targetRequestId: candidate.requestId,
      });
      setWaitingMatchId(res.data.data.match.id);
      setInvitedRequestIds((prev) =>
        prev.includes(candidate.requestId) ? prev : [...prev, candidate.requestId]
      );
      setActionMessage(
        `Invitation sent to ${candidate.user.name}. Waiting for them to accept...`
      );
    } catch (err) {
      setSubmitError(getApiErrorMessage(err));
    } finally {
      setInvitingId(null);
    }
  };

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const activeReq = activeData?.request;
  const rawCandidates = activeData?.candidates || [];
  const rawNearbyPeers = activeData?.nearbyPeers || [];
  const telemetry = activeData?.dispatchTelemetry;

  // LIVE MATCHING VIEW WHEN AN ACTIVE REQUEST EXISTS
  if (activeReq) {
    const centerLatLng: [number, number] = [
      activeReq.approximateLocation[1],
      activeReq.approximateLocation[0],
    ];

    const candidates: CandidateMatch[] = rawCandidates.map((c) => {
      const live = livePeerCoords[c.user.id];
      const coords = live?.approximateLocation || c.approximateLocation;
      const distKm =
        live || (Array.isArray(coords) && coords.length === 2)
          ? haversineDistanceKmClient(centerLatLng[0], centerLatLng[1], coords[1], coords[0])
          : c.distanceKm;
      return {
        ...c,
        approximateLocation: coords,
        areaLabel: live?.areaLabel || c.areaLabel,
        distanceKm: distKm,
        etaMinutes: estimateWalkingMinutes(distKm),
      };
    });

    const nearbyPeers: NearbyOnlinePeer[] = rawNearbyPeers.map((p) => {
      const live = livePeerCoords[p.user.id];
      const coords = live?.approximateLocation || p.approximateLocation;
      const distKm =
        live || (Array.isArray(coords) && coords.length === 2)
          ? haversineDistanceKmClient(centerLatLng[0], centerLatLng[1], coords[1], coords[0])
          : p.distanceKm;
      return {
        ...p,
        approximateLocation: coords,
        areaLabel: live?.areaLabel || p.areaLabel,
        distanceKm: distKm,
        etaMinutes: estimateWalkingMinutes(distKm),
      };
    });

    const activeSelectedCandidate =
      selectedCandidate &&
      (candidates.find((c) => c.requestId === selectedCandidate.requestId) || selectedCandidate);
    const activeSelectedPeer =
      selectedOnlinePeer &&
      (nearbyPeers.find((p) => p.user.id === selectedOnlinePeer.user.id) || selectedOnlinePeer);

    const isExpired = new Date(activeReq.expiresAt).getTime() <= Date.now();
    let liveStatus: LiveStatus = 'SEARCHING';
    if (acceptedMatchId) liveStatus = 'REQUEST_ACCEPTED';
    else if (isExpired) liveStatus = 'EXPIRED';
    else if (waitingMatchId) liveStatus = 'WAITING_FOR_RESPONSE';
    else if (candidates.length > 0) liveStatus = 'MATCH_FOUND';
    else liveStatus = 'NO_MATCHES_FOUND';

    const statusMeta: Record<LiveStatus, { label: string; color: string }> = {
      SEARCHING: { label: 'SCANNING NEARBY PEERS...', color: 'bg-electric-600 text-white' },
      MATCH_FOUND: {
        label: `MATCH FOUND! (${candidates.length} compatible)`,
        color: 'bg-fresh-500 text-white',
      },
      WAITING_FOR_RESPONSE: { label: 'WAITING FOR RESPONSE...', color: 'bg-amber-500 text-white' },
      REQUEST_ACCEPTED: { label: 'REQUEST ACCEPTED!', color: 'bg-fresh-600 text-white' },
      NO_MATCHES_FOUND: {
        label: `SEARCHING WITHIN ${activeReq.searchRadiusKm} KM...`,
        color: 'bg-navy-900 text-white',
      },
      EXPIRED: { label: 'MATCH EXPIRED', color: 'bg-rose-600 text-white' },
    };

    const isActivelyScanning =
      !isExpired && !acceptedMatchId && (candidates.length === 0 || Boolean(waitingMatchId));

    const scanPhaseText = waitingMatchId
      ? 'Invitation sent — waiting for peer to accept...'
      : scanElapsed < 10
        ? `Searching verified FlipZo peers within ${activeReq.searchRadiusKm} km...`
        : scanElapsed < 25
          ? 'Pinging compatible Cash ↔ UPI users nearby in real time...'
          : 'Still scanning live — expand radius below or let FlipZo AI search wider.';

    return (
      <div className="space-y-5">
        {/* Live Radar Status Banner */}
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-soft">
          {/* Ride-Style Animated Indeterminate Scanning Line */}
          <div className="h-1.5 w-full overflow-hidden bg-slate-100">
            {isActivelyScanning ? (
              <div
                aria-label="Live peer scanning progress"
                className={`h-full w-1/3 rounded-full animate-flipzo-scan ${
                  waitingMatchId
                    ? 'bg-gradient-to-r from-amber-400 via-orange-500 to-amber-400'
                    : 'bg-gradient-to-r from-electric-500 via-orange-500 to-fresh-500'
                }`}
              />
            ) : (
              <div
                className={`h-full w-full ${isExpired ? 'bg-rose-500' : 'bg-fresh-500'}`}
              />
            )}
          </div>
          <div className="p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3.5">
              {/* Live Animated Radar Pulse */}
              <div className="relative mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-electric-50 text-electric-600">
                <span className="absolute inset-0 animate-ping rounded-2xl bg-electric-400/30" />
                <Radar className="relative h-6 w-6 animate-pulse" />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${statusMeta[liveStatus].color}`}
                  >
                    {statusMeta[liveStatus].label}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
                    Scanning {String(Math.floor(scanElapsed / 60)).padStart(2, '0')}:
                    {String(scanElapsed % 60).padStart(2, '0')} · {formatTimeRemaining(activeReq.expiresAt)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <DirectionBadge direction={activeReq.direction} />
                  <span className="text-2xl font-extrabold text-navy-900">
                    {formatINR(activeReq.amount)}
                  </span>
                  <span className="text-xs text-slate-600">
                    Radius: <strong>{activeReq.searchRadiusKm} km</strong> · {activeReq.areaLabel}
                  </span>
                </div>

                {telemetry && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-semibold">
                    <span className="rounded-lg bg-navy-900 px-2.5 py-0.5 text-white">
                      {telemetry.activeRingLabel}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700">
                      Grid: {telemetry.geohashCell}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700">
                      {telemetry.dispatchLatencyMs} ms dispatch
                    </span>
                    {telemetry.closestEtaMinutes && (
                      <span className="rounded-lg bg-fresh-50 px-2 py-0.5 text-fresh-700">
                        Nearest ~{telemetry.closestEtaMinutes} min away
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('split')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    viewMode === 'split' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <MapIcon className="h-3.5 w-3.5" />
                  Live Split
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    viewMode === 'list' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  Cards
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    viewMode === 'map' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <LocateFixed className="h-3.5 w-3.5" />
                  Map
                </button>
              </div>
              <button
                type="button"
                onClick={handleRecenterActiveToGps}
                className="inline-flex items-center gap-1 rounded-xl border border-electric-200 bg-electric-50 px-3 py-2 text-xs font-bold text-electric-700 hover:bg-electric-100"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                Use Live GPS
              </button>
              <button
                type="button"
                onClick={() => refetch()}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-navy-900 hover:bg-slate-50"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={handleCancelRequest}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel Request
              </button>
            </div>
          </div>

          {actionMessage && (
            <div className="mt-4 rounded-xl border border-electric-200 bg-electric-50 px-4 py-2.5 text-xs font-semibold text-electric-700">
              {actionMessage}
            </div>
          )}
          {submitError && (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
              {submitError}
            </div>
          )}
          </div>
        </div>

        {/* Live Quick Locality Search Bar (Fixes HTTP phone / wrong Wi-Fi ISP location in 1 tap) */}
        <div className="relative">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-electric-600" />
            <input
              type="text"
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder={`Current area: ${activeReq.areaLabel} — search exact locality to adjust...`}
              className="w-full rounded-2xl border border-electric-100 bg-white py-2.5 pl-10 pr-20 text-xs font-semibold text-navy-900 shadow-soft outline-none focus:border-electric-600 sm:text-sm"
            />
            {searchingPlaces && (
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
                Searching...
              </span>
            )}
          </div>
          {placeSuggestions.length > 0 && (
            <div className="absolute z-[650] mt-1.5 max-h-52 w-full overflow-y-auto rounded-2xl border border-electric-100 bg-white shadow-xl">
              {placeSuggestions.map((place) => (
                <button
                  key={`${place.latitude}-${place.longitude}-${place.label}`}
                  type="button"
                  onClick={() => {
                    const shortLabel = place.placeName.split(',').slice(0, 2).join(',').trim();
                    setPlaceQuery('');
                    setPlaceSuggestions([]);
                    void updateActiveRequestLocation(
                      place.latitude,
                      place.longitude,
                      shortLabel,
                      'manual',
                      50
                    );
                  }}
                  className="flex w-full items-start gap-2.5 border-b border-slate-100 px-4 py-2.5 text-left last:border-none hover:bg-electric-50"
                >
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-electric-600" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-extrabold text-navy-900">{place.label}</p>
                    <p className="truncate text-[11px] text-slate-500">{place.placeName}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Live Spatial Dispatch Map (Split or Map mode) */}
        {(viewMode === 'split' || viewMode === 'map') && (
          <NearbyMap
            center={centerLatLng}
            radiusKm={activeReq.searchRadiusKm}
            candidates={candidates}
            nearbyPeers={nearbyPeers}
            routeCoordinates={routePreview?.routeCoordinates}
            scanning={candidates.length === 0 && !waitingMatchId}
            selectedRequestId={activeSelectedCandidate?.requestId}
            selectedPeerId={activeSelectedPeer?.user.id}
            onSelectCandidate={(c) => {
              setSelectedOnlinePeer(null);
              setSelectedCandidate(c);
            }}
            onSelectPeer={(p) => {
              setSelectedCandidate(null);
              setSelectedOnlinePeer(p);
            }}
            onSelectLocation={(lat, lng) =>
              void updateActiveRequestLocation(lat, lng, undefined, 'manual', 50)
            }
            onRequestCurrentLocation={() => void handleRecenterActiveToGps()}
            areaLabel={activeReq.areaLabel}
            locating={locatingActiveGps}
            locationHint={submitError || (actionMessage.includes('HTTP') || actionMessage.includes('coarse') ? actionMessage : undefined)}
            heightClass={viewMode === 'map' ? 'h-80 sm:h-[460px]' : 'h-60 sm:h-72'}
          />
        )}
        {(activeSelectedCandidate || activeSelectedPeer) && (
          <SelectedPeerActionCard
            userCenter={centerLatLng}
            candidate={activeSelectedCandidate}
            peer={activeSelectedPeer}
            sending={Boolean(activeSelectedCandidate && invitingId === activeSelectedCandidate.requestId)}
            onChat={() => {
              if (activeSelectedCandidate) {
                void handleInvite(activeSelectedCandidate);
              } else {
                setShowAiConcierge(true);
              }
            }}
            onCall={() => setShowAiConcierge(true)}
            onRequestMatch={() => {
              if (activeSelectedCandidate) {
                void handleInvite(activeSelectedCandidate);
              } else {
                setActionMessage(
                  `${activeSelectedPeer?.user.name} already received your live Swap alert. You can also call FlipZo AI below to coordinate.`
                );
              }
            }}
          />
        )}
        {selectedCandidate && routePreview && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-fresh-200 bg-fresh-50 px-4 py-2 text-xs font-semibold text-fresh-700">
            <span>
              Selected peer: <strong>{selectedCandidate.user.name}</strong> · Live road path shown
              on map
            </span>
            <span className="font-extrabold">
              {routePreview.distanceKm} km · ~{routePreview.durationMinutes} min walk ETA
            </span>
          </div>
        )}

        {/* Candidate List or Selected Card */}
        {candidates.length === 0 ? (
          <div className="space-y-4">
            {nearbyPeers.length > 0 && (
              <div className="rounded-3xl border border-electric-200 bg-electric-50/70 p-5 shadow-soft">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold uppercase tracking-wider text-electric-700">
                      Live Nearby Broadcast Sent
                    </p>
                    <h3 className="mt-1 text-base font-extrabold text-navy-900">
                      {nearbyPeers.length} nearby FlipZo{' '}
                      {nearbyPeers.length === 1 ? 'user' : 'users'} notified!
                    </h3>
                    <p className="text-xs text-slate-600">
                      They just received an Accept / Reject alert. Waiting for one of them to
                      accept...
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {nearbyPeers.map((p) => (
                    <div
                      key={p.user.id}
                      className="flex items-center justify-between rounded-2xl border border-electric-200/70 bg-white px-3.5 py-2.5"
                    >
                      <div>
                        <p className="text-sm font-bold text-navy-900">{p.user.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {p.areaLabel} · ~{p.distanceKm} km away
                        </p>
                      </div>
                      <span className="rounded-full bg-fresh-50 px-2.5 py-0.5 text-[11px] font-bold text-fresh-600">
                        Alerted
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Live Dispatch Scanning Sheet Card with Continuous Moving Line */}
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-soft">
              <div className="h-1.5 w-full overflow-hidden bg-slate-100">
                <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-electric-600 via-orange-500 to-fresh-500 animate-flipzo-scan" />
              </div>
              <div className="p-6 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-electric-50 text-electric-600">
                  <Compass className="h-6 w-6 animate-spin" style={{ animationDuration: '4s' }} />
                </div>
                <h3 className="mt-3 text-base font-extrabold text-navy-900">
                  {nearbyPeers.length > 0
                    ? 'Waiting for a nearby FlipZo peer to accept...'
                    : 'Looking for compatible FlipZo peers nearby...'}
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-600">{scanPhaseText}</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {[5, 10, 15]
                    .filter((r) => r > activeReq.searchRadiusKm)
                    .map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => handleExpandRadius(r)}
                        className="rounded-xl bg-electric-600 px-4 py-2 text-xs font-bold text-white hover:bg-electric-700"
                      >
                        Expand to {r} km
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() => setShowAiConcierge(!showAiConcierge)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white hover:bg-orange-600"
                  >
                    <Bot className="h-4 w-4" />
                    {showAiConcierge ? 'Hide AI Concierge' : 'Ask FlipZo AI (Call / Chat)'}
                  </button>
                </div>
              </div>
            </div>
            {showAiConcierge && (
              <FlipZoAiConcierge
                initialMode="CALL"
                initialDirection={activeReq.direction}
                initialAmount={activeReq.amount}
                latitude={activeReq.approximateLocation[1]}
                longitude={activeReq.approximateLocation[0]}
                activeRequestId={activeReq.id}
                onInviteSent={() => refetch()}
              />
            )}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {candidates.map((c) => (
              <motion.div
                key={c.requestId}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className={`rounded-3xl border bg-white p-5 shadow-soft transition ${
                  selectedCandidate?.requestId === c.requestId
                    ? 'border-fresh-500 ring-2 ring-fresh-500/20'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-extrabold text-navy-900">{c.user.name}</h3>
                      <VerificationBadge status={c.user.verificationStatus} />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {c.areaLabel} · <strong>{c.distanceKm} km</strong> (~
                      {c.etaMinutes || Math.max(2, Math.round(c.distanceKm * 5))} min away)
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="inline-block rounded-xl bg-electric-50 px-2.5 py-1 text-xs font-extrabold text-electric-700">
                      Score {c.matchScore}/100
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 p-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase text-slate-500">
                      {c.compatibilityType === 'EXACT' ? 'Exact Match Amount' : 'Partial Match Amount'}
                    </p>
                    <p className="text-xl font-extrabold text-navy-900">
                      {formatINR(c.agreedAmount)}
                    </p>
                  </div>
                  <DirectionBadge direction={c.direction} />
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    {c.user.reputation.score.toFixed(1)} ({c.user.reputation.completedExchanges} done)
                  </span>
                  <span>·</span>
                  <span>
                    {c.user.reputation.cancelledExchanges} cancelled
                  </span>
                </div>

                {c.note && (
                  <p className="mt-2.5 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    “{c.note}”
                  </p>
                )}

                <div className="mt-4 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Amt {c.scoreBreakdown.amountScore} · Dist {c.scoreBreakdown.distanceScore} · Rep{' '}
                    {c.scoreBreakdown.reputationScore}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleInvite(c)}
                    disabled={invitingId === c.requestId || invitedRequestIds.includes(c.requestId)}
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold shadow-sm transition ${
                      invitedRequestIds.includes(c.requestId)
                        ? 'bg-amber-100 text-amber-800 cursor-default'
                        : 'bg-electric-600 text-white hover:bg-electric-700 disabled:opacity-60'
                    }`}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {invitedRequestIds.includes(c.requestId)
                      ? 'Invitation Sent · Waiting...'
                      : invitingId === c.requestId
                        ? 'Sending...'
                        : 'Send Match Request'}
                  </button>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // CREATE EXCHANGE REQUEST WIZARD (Screen 5 True 5-Step Flow)
  const goToStep = (next: 1 | 2 | 3 | 4 | 5) => {
    setSubmitError('');
    if (next > 2) {
      const amtNum = Number(amount);
      if (!Number.isFinite(amtNum) || amtNum < 100 || amtNum > 50000) {
        setSubmitError('Please enter a valid rupee amount between ₹100 and ₹50,000.');
        return;
      }
    }
    setWizardStep(next);
  };

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => (wizardStep > 1 ? goToStep((wizardStep - 1) as 1 | 2 | 3 | 4 | 5) : navigate('/app'))}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-navy-900 hover:bg-electric-50"
            aria-label="Go back"
          >
            ←
          </button>
          <h1 className="text-lg font-extrabold text-navy-900 sm:text-xl">Create Request</h1>
          <span className="w-9 text-right text-xs font-bold text-electric-600">{wizardStep}/5</span>
        </div>

        {/* Screen 5 1 — 2 — 3 — 4 — 5 Purple Stepper */}
        <div className="mt-4 flex items-center justify-between px-2">
          {([1, 2, 3, 4, 5] as const).map((num, idx, arr) => {
            const isCurrent = wizardStep === num;
            const isPast = wizardStep > num;
            return (
              <React.Fragment key={num}>
                <button
                  type="button"
                  onClick={() => goToStep(num)}
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold transition ${
                    isCurrent
                      ? 'bg-gradient-to-br from-[#6D28D9] to-[#8B5CF6] text-white shadow-md shadow-electric-600/30'
                      : isPast
                        ? 'bg-fresh-500 text-white'
                        : 'border-2 border-electric-200 bg-white text-electric-700'
                  }`}
                >
                  {isPast ? '✓' : num}
                </button>
                {idx < arr.length - 1 && (
                  <div
                    className={`mx-1 h-0.5 flex-1 rounded-full ${
                      isPast ? 'bg-fresh-400' : 'bg-electric-200'
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleCreateRequest} noValidate className="space-y-5">
        {submitError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Step 1: What do you have? (Exact Screen 5 Cards) */}
        {wizardStep === 1 && (
          <section className="rounded-[2rem] border border-electric-100 bg-white p-5 shadow-card sm:p-6">
            <h2 className="text-xl font-extrabold text-navy-900">What do you have?</h2>
            <div className="mt-4 grid grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => setDirection('CASH_TO_UPI')}
                aria-label="I HAVE CASH, NEED UPI"
                className={`flex flex-col items-center justify-center rounded-3xl border-2 p-5 text-center transition active:scale-[0.98] ${
                  direction === 'CASH_TO_UPI'
                    ? 'border-fresh-500 bg-fresh-50/75 shadow-sm ring-4 ring-fresh-500/15'
                    : 'border-slate-200 bg-white hover:border-fresh-300'
                }`}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-fresh-500 text-white shadow-md">
                  <Banknote className="h-8 w-8" />
                </div>
                <p className="mt-3 text-base font-extrabold text-navy-900">Cash</p>
                <p className="text-xs font-semibold text-slate-500">(Give)</p>
              </button>

              <button
                type="button"
                onClick={() => setDirection('UPI_TO_CASH')}
                aria-label="I HAVE UPI, NEED CASH"
                className={`flex flex-col items-center justify-center rounded-3xl border-2 p-5 text-center transition active:scale-[0.98] ${
                  direction === 'UPI_TO_CASH'
                    ? 'border-electric-600 bg-electric-50/75 shadow-sm ring-4 ring-electric-600/15'
                    : 'border-slate-200 bg-white hover:border-electric-300'
                }`}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6D28D9] to-[#8B5CF6] text-white shadow-md">
                  <span className="text-lg font-black italic tracking-tight">UPI</span>
                </div>
                <p className="mt-3 text-base font-extrabold text-navy-900">UPI</p>
                <p className="text-xs font-semibold text-slate-500">(Need / Give)</p>
              </button>
            </div>

            <p className="mt-3 text-center text-xs font-semibold text-electric-700">
              {direction === 'CASH_TO_UPI'
                ? 'Selected: Give Cash → Receive UPI'
                : 'Selected: Send UPI → Receive Cash'}
            </p>

            <button
              type="button"
              onClick={() => goToStep(2)}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
            >
              Next →
            </button>

            {/* Bottom Cash <-> UPI phone illustration SVG matching Screen 5 */}
            <div className="mt-5 flex justify-center">
              <svg viewBox="0 0 180 76" className="h-16 w-40 opacity-95" aria-hidden="true">
                <rect x="34" y="16" width="44" height="52" rx="9" fill="#5B21B6" />
                <rect x="40" y="22" width="32" height="36" rx="5" fill="#EDE9FE" />
                <rect x="96" y="10" width="44" height="52" rx="9" fill="#4C1D95" />
                <rect x="102" y="16" width="32" height="36" rx="5" fill="#D1FAE5" />
                <circle cx="88" cy="40" r="11" fill="#7C3AED" />
                <path d="M83 40h10M90 36l4 4-4 4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </section>
        )}

        {/* Step 2: Amount */}
        {wizardStep === 2 && (
          <section className="rounded-[2rem] border border-electric-100 bg-white p-5 shadow-card sm:p-6">
            <h2 className="text-xl font-extrabold text-navy-900">Enter Exchange Amount</h2>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Step 2 · Amount between ₹100 – ₹50,000
            </p>
            <div className="mt-4 flex flex-col gap-3">
              <div className="relative">
                <span className="absolute left-4 top-3.5 text-lg font-extrabold text-slate-500">₹</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={100}
                  max={50000}
                  step={1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-label="Exchange amount in INR"
                  className="w-full rounded-2xl border border-electric-200 py-3.5 pl-9 pr-4 text-2xl font-extrabold text-navy-900 outline-none focus:border-electric-600"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[500, 1000, 2000, 5000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className={`rounded-xl py-2.5 text-xs font-extrabold transition ${
                      Number(amount) === preset
                        ? 'bg-electric-600 text-white shadow-sm'
                        : 'bg-electric-50 text-electric-700 hover:bg-electric-100'
                    }`}
                  >
                    ₹{preset.toLocaleString('en-IN')}
                  </button>
                ))}
              </div>
            </div>
            {Number(amount) >= 100 && (
              <p className="mt-3 text-xs font-medium text-slate-500">
                Amount: <strong className="text-navy-900">{formatINR(Number(amount))}</strong>
              </p>
            )}
            {(() => {
              const tierLevel = user?.verificationStatus?.level ?? 'UNVERIFIED';
              const tierCap =
                tierLevel === 'VERIFIED' ? 50000 : tierLevel === 'BASIC' ? 15000 : 5000;
              if (Number(amount) <= tierCap) {
                return (
                  <p className="mt-2 text-[11px] font-medium text-slate-500">
                    Trust-Tier Limit ({tierLevel}): up to{' '}
                    <strong className="text-navy-900">{formatINR(tierCap)}</strong> per exchange.
                  </p>
                );
              }
              return (
                <div className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <p className="font-bold">
                    Verification Limit Reached ({tierLevel}: max {formatINR(tierCap)})
                  </p>
                  <p className="mt-0.5 text-[11px] text-amber-800">
                    To prevent high-value fraud, complete quick KYC verification in your{' '}
                    <button
                      type="button"
                      onClick={() => navigate('/app/profile')}
                      className="font-extrabold underline"
                    >
                      Profile
                    </button>{' '}
                    or adjust amount to {formatINR(tierCap)} or less.
                  </p>
                </div>
              );
            })()}
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="rounded-2xl border border-slate-200 px-5 py-3.5 text-sm font-bold text-navy-900 hover:bg-slate-50"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="flex-1 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
              >
                Next →
              </button>
            </div>
          </section>
        )}

        {/* Step 3: Search Radius */}
        {wizardStep === 3 && (
          <section className="rounded-[2rem] border border-electric-100 bg-white p-5 shadow-card sm:p-6">
            <h2 className="text-xl font-extrabold text-navy-900">Choose Search Radius</h2>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Step 3 · How far should FlipZo search for compatible peers?
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[1, 2, 5, 10].map((km) => (
                <button
                  key={km}
                  type="button"
                  onClick={() => {
                    setRadiusKm(km);
                    setCustomRadius('');
                  }}
                  className={`rounded-2xl py-3 text-sm font-extrabold transition ${
                    !customRadius && radiusKm === km
                      ? 'bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] text-white shadow-md'
                      : 'border border-electric-100 bg-electric-50/50 text-navy-900 hover:bg-electric-100'
                  }`}
                >
                  {km} KM
                </button>
              ))}
            </div>
            <div className="mt-3">
              <label className="block text-xs font-semibold text-slate-500">
                Or custom radius (0.5 – 25 km)
              </label>
              <input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={25}
                step={0.5}
                value={customRadius}
                onChange={(e) => setCustomRadius(e.target.value)}
                placeholder="Custom km"
                aria-label="Custom search radius in km"
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-electric-600"
              />
            </div>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="rounded-2xl border border-slate-200 px-5 py-3.5 text-sm font-bold text-navy-900 hover:bg-slate-50"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="flex-1 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
              >
                Next →
              </button>
            </div>
          </section>
        )}

        {/* Step 4: Location & Privacy Area */}
        {wizardStep === 4 && (
          <section className="rounded-[2rem] border border-electric-100 bg-white p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-navy-900">Your Search Area</h2>
                <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
                  {locationSource === 'gps'
                    ? `Live GPS active (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})${
                        gpsAccuracyMeters
                          ? gpsAccuracyMeters > 3500
                            ? ` · Coarse (~${Math.round(gpsAccuracyMeters / 1000)} km)`
                            : ` · ±${gpsAccuracyMeters}m`
                          : ''
                      }`
                    : locationSource === 'network'
                      ? `Approx area (${areaLabel})`
                      : `Selected center: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => detectLocation(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-electric-50 px-3 py-1.5 text-xs font-bold text-electric-700 hover:bg-electric-100"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                {locationPermission === 'detecting' ? 'Detecting...' : 'Use My Location'}
              </button>
            </div>

            {(locationPermission === 'denied' || locationNotice) && (
              <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {locationNotice || 'Location permission denied. Select a preset or tap on the map.'}
              </p>
            )}

            <div className="relative mt-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={placeQuery}
                  onChange={(e) => setPlaceQuery(e.target.value)}
                  placeholder="Search locality e.g. Andheri West, Bandra, Indiranagar..."
                  className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-16 text-sm outline-none focus:border-electric-600"
                />
                {searchingPlaces && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
                    Searching...
                  </span>
                )}
              </div>
              {placeSuggestions.length > 0 && (
                <div className="mt-1.5 max-h-44 overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-card">
                  {placeSuggestions.map((place) => (
                    <button
                      key={`${place.latitude}-${place.longitude}-${place.label}`}
                      type="button"
                      onClick={() => {
                        const shortLabel = place.placeName.split(',').slice(0, 2).join(',').trim();
                        areaLabelEditedManuallyRef.current = false;
                        setCoords({ lat: place.latitude, lng: place.longitude });
                        setLocationSource('manual');
                        setLocationNotice('');
                        setAreaLabel(shortLabel);
                        saveVerifiedLocation({
                          lat: place.latitude,
                          lng: place.longitude,
                          areaLabel: shortLabel,
                          source: 'manual',
                        });
                        setPlaceQuery('');
                        setPlaceSuggestions([]);
                      }}
                      className="flex w-full items-start gap-2 border-b border-slate-100 px-3.5 py-2.5 text-left last:border-none hover:bg-electric-50"
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-electric-600" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-navy-900">{place.label}</p>
                        <p className="truncate text-[11px] text-slate-500">{place.placeName}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <input
                value={areaLabel}
                onChange={(e) => {
                  areaLabelEditedManuallyRef.current = true;
                  setAreaLabel(e.target.value);
                }}
                aria-label="Public Area Label"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-electric-600"
                placeholder="e.g. Andheri West, Mumbai"
              />
              <select
                value=""
                aria-label="Quick Area Presets"
                onChange={(e) => {
                  const found = PRESET_AREAS.find((p) => p.label === e.target.value);
                  if (found) {
                    areaLabelEditedManuallyRef.current = false;
                    setLocationSource('manual');
                    setCoords({ lat: found.lat, lng: found.lng });
                    setAreaLabel(found.label);
                  }
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-electric-600"
              >
                <option value="">Quick Area Presets...</option>
                {PRESET_AREAS.map((p) => (
                  <option key={p.label} value={p.label}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3">
              <NearbyMap
                center={[coords.lat, coords.lng]}
                radiusKm={customRadius ? Number(customRadius) || radiusKm : radiusKm}
                onSelectLocation={(lat, lng) => {
                  const nextLat = Number(lat.toFixed(5));
                  const nextLng = Number(lng.toFixed(5));
                  areaLabelEditedManuallyRef.current = false;
                  setLocationSource('manual');
                  setLocationNotice('');
                  setCoords({ lat: nextLat, lng: nextLng });
                  saveVerifiedLocation({ lat: nextLat, lng: nextLng, source: 'manual' });
                  void resolveReadableArea(nextLat, nextLng, 'Custom Map Area');
                }}
                onRequestCurrentLocation={() => void detectLocation(false)}
                areaLabel={areaLabel}
                locating={locationPermission === 'detecting'}
                locationHint={locationNotice || undefined}
                heightClass="h-64 sm:h-72"
              />
            </div>

            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="rounded-2xl border border-slate-200 px-5 py-3.5 text-sm font-bold text-navy-900 hover:bg-slate-50"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => goToStep(5)}
                className="flex-1 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
              >
                Next →
              </button>
            </div>
          </section>
        )}

        {/* Step 5: Preferences & Launch Find Nearby */}
        {wizardStep === 5 && (
          <section className="rounded-[2rem] border border-electric-100 bg-white p-5 shadow-card sm:p-6">
            <h2 className="text-xl font-extrabold text-navy-900">Review &amp; Preferences</h2>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-electric-50/80 px-4 py-3 text-xs font-bold text-navy-900">
              <span>{direction === 'CASH_TO_UPI' ? 'Give Cash → Get UPI' : 'Send UPI → Get Cash'}</span>
              <span className="text-electric-700">{formatINR(Number(amount) || 1000)}</span>
              <span>{customRadius || radiusKm} km · {areaLabel}</span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setAllowPartial(false)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                    !allowPartial ? 'bg-electric-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Full amount only
                </button>
                <button
                  type="button"
                  onClick={() => setAllowPartial(true)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                    allowPartial ? 'bg-electric-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Allow partial amount matches
                </button>
              </div>

              {allowPartial && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Minimum Partial Match Amount (₹)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={Number(amount) || 50000}
                    value={minPartial}
                    onChange={(e) => setMinPartial(e.target.value)}
                    className="mt-1 w-48 rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Request Expiration
                  </label>
                  <select
                    value={expiryMinutes}
                    onChange={(e) => setExpiryMinutes(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    <option value={15}>15 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={60}>1 hour</option>
                    <option value={120}>2 hours</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Optional Note (Public Landmark Only)
                  </label>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={240}
                    placeholder="e.g. Near Metro exit gate"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="mt-6 flex gap-2.5">
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="rounded-2xl border border-slate-200 px-5 py-4 text-sm font-bold text-navy-900 hover:bg-slate-50"
              >
                ← Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-4 text-sm font-extrabold tracking-wide text-white shadow-card transition hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
              >
                <Compass className="h-5 w-5" />
                {submitting ? 'FINDING NEARBY MATCHES...' : 'FIND NEARBY'}
              </button>
            </div>
            <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-fresh-600" />
              Coordination only — FlipZo never holds or transfers funds.
            </p>
          </section>
        )}
      </form>
    </div>
  );
}
