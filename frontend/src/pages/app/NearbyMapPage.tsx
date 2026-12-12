import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Compass, LocateFixed, MapPin, Search } from 'lucide-react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';
import { NearbyMap } from '../../components/map/NearbyMap';
import { SelectedPeerActionCard } from '../../components/map/SelectedPeerActionCard';
import {
  ErrorState,
  LoadingSkeleton,
} from '../../components/ui/StateViews';
import { api, getApiErrorMessage } from '../../lib/api';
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
  startGpsRefinementWatch,
} from '../../lib/location';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import {
  CandidateMatch,
  ExchangeRequestItem,
  NearbyOnlinePeer,
  RapidoBroadcastItem,
} from '../../types';

export function NearbyMapPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, setUser } = useAuth();
  const { socket } = useSocket();
  const initialCenter = getInitialCenterForUser(user);
  const [selected, setSelected] = useState<CandidateMatch | null>(null);
  const [selectedPeer, setSelectedPeer] = useState<NearbyOnlinePeer | null>(null);
  const [livePeerCoords, setLivePeerCoords] = useState<
    Record<string, { approximateLocation: [number, number]; areaLabel?: string }>
  >({});
  const [sending, setSending] = useState(false);
  const [updatingGps, setUpdatingGps] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [showCallModal, setShowCallModal] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState<
    Array<{ label: string; placeName: string; latitude: number; longitude: number }>
  >([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);

  const [fallbackCenter, setFallbackCenter] = useState<[number, number]>([
    initialCenter.lat,
    initialCenter.lng,
  ]);
  const [fallbackLabel, setFallbackLabel] = useState(initialCenter.areaLabel);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['active-request'],
    queryFn: async () => {
      const res = await api.get('/requests/active');
      return res.data.data as {
        request: ExchangeRequestItem | null;
        candidates: CandidateMatch[];
        nearbyPeers?: NearbyOnlinePeer[];
      };
    },
    refetchInterval: 15000,
  });

  const broadcastsQ = useQuery({
    queryKey: ['nearby-broadcasts', fallbackCenter[0], fallbackCenter[1]],
    queryFn: async () => {
      const res = await api.get(
        `/requests/nearby-broadcasts?lat=${fallbackCenter[0]}&lng=${fallbackCenter[1]}`
      );
      return {
        broadcasts: (res.data?.data?.broadcasts || []) as RapidoBroadcastItem[],
        onlinePeers: (res.data?.data?.onlinePeers || []) as NearbyOnlinePeer[],
      };
    },
    refetchInterval: 15000,
  });

  // Auto-search Indian areas with Mapbox India API
  useEffect(() => {
    const q = placeQuery.trim();
    if (q.length < 2) {
      setPlaceSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingPlaces(true);
      try {
        const res = await api.get(
          `/maps/search?q=${encodeURIComponent(q)}&lat=${fallbackCenter[0]}&lng=${fallbackCenter[1]}`
        );
        setPlaceSuggestions(res.data?.data?.places || []);
      } catch {
        setPlaceSuggestions([]);
      } finally {
        setSearchingPlaces(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [placeQuery, fallbackCenter]);

  // Real-time Socket.io listener so moving peers update markers & distances immediately
  useEffect(() => {
    if (!socket) return;
    const onPeerMoved = (ev: {
      userId?: string;
      approximateLocation?: [number, number];
      areaLabel?: string;
    }) => {
      if (!ev?.userId || !Array.isArray(ev.approximateLocation) || ev.approximateLocation.length !== 2) {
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
    const onRefresh = () => {
      void queryClient.invalidateQueries({ queryKey: ['active-request'] });
      void queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
    };
    socket.on('peer:location_updated', onPeerMoved);
    socket.on('nearby:compatible_request', onRefresh);
    return () => {
      socket.off('peer:location_updated', onPeerMoved);
      socket.off('nearby:compatible_request', onRefresh);
    };
  }, [socket, queryClient]);

  // Auto-resolve browser GPS (never overwrite saved/manual pin with coarse ISP city)
  useEffect(() => {
    if (data?.request) return;
    let cancelled = false;
    let stopWatch: () => void = () => undefined;

    const applyPosition = async (lat: number, lng: number, accuracy: number) => {
      const label = await reverseGeocodeArea(lat, lng, 'Live GPS Area');
      if (cancelled) return;
      setFallbackCenter([lat, lng]);
      setFallbackLabel(label);
      saveVerifiedLocation({ lat, lng, areaLabel: label, accuracy, source: 'gps' });
      if (accuracy > 2500) {
        setStatusMsg(
          `Wi-Fi/Hotspot approx location (${label}, ±${Math.round(accuracy / 1000)} km). Exact street ke liye "You" pin drag karein ya Search me area chunein.`
        );
      } else {
        setStatusMsg('');
      }
      socket?.emit('location:update', { latitude: lat, longitude: lng, areaLabel: label });
      void api
        .post('/users/location', { latitude: lat, longitude: lng, areaLabel: label })
        .then(() => {
          if (user) {
            setUser({
              ...user,
              currentLocation: { type: 'Point', coordinates: [lng, lat] },
              currentAreaLabel: label,
            });
          }
        })
        .catch(() => undefined);
    };

    void (async () => {
      const pos = await detectBrowserPosition();
      if (cancelled) return;
      if (pos.ok) {
        const existingSaved = readSavedLocation();
        const isCoarseWithBetterPin =
          pos.accuracy > 3500 &&
          Boolean(
            existingSaved &&
              (existingSaved.source === 'manual' || (existingSaved.accuracy || 9999) <= 2500)
          );
        if (isCoarseWithBetterPin) return;

        await applyPosition(pos.lat, pos.lng, pos.accuracy);
        stopWatch = startGpsRefinementWatch(pos.accuracy, (better) => {
          if (!cancelled) void applyPosition(better.lat, better.lng, better.accuracy);
        });
        return;
      }

      // Only query ISP approx if user has neither saved local pin nor saved profile coordinates
      if (readSavedLocation() || getUserProfileLocation(user)) return;
      if (pos.reason === 'INSECURE_HTTP' || pos.reason === 'PERMISSION_DENIED') {
        setStatusMsg(getLocationDiagnosticMessage(pos.reason));
      }
      try {
        const ipRes = await api.get('/maps/current-approx');
        if (cancelled) return;
        if (ipRes.data?.data?.latitude && ipRes.data?.data?.longitude) {
          setFallbackCenter([ipRes.data.data.latitude as number, ipRes.data.data.longitude as number]);
          setFallbackLabel((ipRes.data.data.areaLabel as string) || 'Approx Area');
        }
      } catch {
        // Keep default center cleanly
      }
    })();
    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [data?.request, user, setUser, socket]);

  if (isLoading) return <LoadingSkeleton rows={3} />;
  if (isError) return <ErrorState message={getApiErrorMessage(error)} onRetry={() => refetch()} />;

  const activeReq = data?.request || null;
  const candidates = data?.candidates || [];
  const broadcasts = broadcastsQ.data?.broadcasts || [];
  const mapCenter: [number, number] = activeReq
    ? [activeReq.approximateLocation[1], activeReq.approximateLocation[0]]
    : fallbackCenter;
  const mapRadius = activeReq?.searchRadiusKm || 3;
  const mapAreaLabel = activeReq?.areaLabel || fallbackLabel;

  const rawOnlinePeers: NearbyOnlinePeer[] = activeReq
    ? data?.nearbyPeers || []
    : broadcastsQ.data?.onlinePeers || [];

  const nearbyPeers: NearbyOnlinePeer[] = rawOnlinePeers.map((peer) => {
    const live = livePeerCoords[peer.user.id];
    const coords = live?.approximateLocation || peer.approximateLocation;
    const distKm = haversineDistanceKmClient(mapCenter[0], mapCenter[1], coords[1], coords[0]);
    return {
      ...peer,
      approximateLocation: coords,
      areaLabel: live?.areaLabel || peer.areaLabel,
      distanceKm: distKm,
      etaMinutes: estimateWalkingMinutes(distKm),
    };
  });

  const baseCandidates: CandidateMatch[] =
    candidates.length > 0
      ? candidates
      : broadcasts
          .filter((b) => Array.isArray(b.approximateLocation) && b.approximateLocation.length === 2)
          .map((b) => ({
            requestId: b.requestId,
            user: b.requester,
            direction: b.direction,
            requestedAmount: b.amount,
            agreedAmount: b.amount,
            allowPartialMatch: false,
            compatibilityType: 'EXACT',
            distanceKm: b.distanceKm,
            etaMinutes: b.etaMinutes,
            approximateLocation: b.approximateLocation!,
            areaLabel: b.areaLabel,
            matchScore: 90,
            scoreBreakdown: {
              amountScore: 40,
              distanceScore: 25,
              reputationScore: 15,
              reliabilityScore: 10,
            },
            expiresAt: b.expiresAt,
          }));

  const displayCandidates: CandidateMatch[] = baseCandidates.map((c) => {
    const live = livePeerCoords[c.user.id];
    const coords = live?.approximateLocation || c.approximateLocation;
    const distKm = haversineDistanceKmClient(mapCenter[0], mapCenter[1], coords[1], coords[0]);
    return {
      ...c,
      approximateLocation: coords,
      areaLabel: live?.areaLabel || c.areaLabel,
      distanceKm: distKm,
      etaMinutes: estimateWalkingMinutes(distKm),
    };
  });

  const activeCandidate =
    (selected && displayCandidates.find((c) => c.requestId === selected.requestId)) ||
    (!selectedPeer && displayCandidates[0]) ||
    null;
  const activeOnlinePeer =
    (selectedPeer && nearbyPeers.find((p) => p.user.id === selectedPeer.user.id)) ||
    (!activeCandidate && nearbyPeers[0]) ||
    null;

  const updateMapCenter = async (
    lat: number,
    lng: number,
    label?: string,
    source: 'gps' | 'manual' = 'manual',
    accuracy?: number
  ) => {
    const cleanLat = Number(lat.toFixed(5));
    const cleanLng = Number(lng.toFixed(5));
    const resolvedLabel = label || (await reverseGeocodeArea(cleanLat, cleanLng, 'Selected Area'));
    if (activeReq) {
      await api.patch(`/requests/${activeReq.id}/location`, {
        latitude: cleanLat,
        longitude: cleanLng,
        areaLabel: resolvedLabel,
      });
      await queryClient.invalidateQueries({ queryKey: ['active-request'] });
    } else {
      setFallbackCenter([cleanLat, cleanLng]);
      setFallbackLabel(resolvedLabel);
    }
    // Always sync user's live peer location in MongoDB & Socket.io so live distances update immediately
    socket?.emit('location:update', {
      latitude: cleanLat,
      longitude: cleanLng,
      areaLabel: resolvedLabel,
    });
    await api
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
    if (source === 'gps' && typeof accuracy === 'number' && accuracy > 3500) {
      setStatusMsg(
        `Coarse Wi-Fi/ISP area mila (${resolvedLabel}, ~${Math.round(accuracy / 1000)} km). Exact pin ke liye upar Search me apna locality select karein.`
      );
    } else {
      setStatusMsg(`Map & alert radar updated to ${resolvedLabel}.`);
    }
  };

  const handleInviteOrChat = async (c: CandidateMatch, openMatchIfAccepted = false) => {
    setSending(true);
    setStatusMsg('');
    try {
      if (activeReq) {
        const res = await api.post('/matching/invite', {
          requesterRequestId: activeReq.id,
          targetRequestId: c.requestId,
        });
        setStatusMsg(`Match invitation sent to ${c.user.name}.`);
        queryClient.invalidateQueries({ queryKey: ['invitations'] });
        const createdMatchId = res.data?.data?.match?.id as string | undefined;
        if (openMatchIfAccepted && createdMatchId) {
          navigate(`/app/match/${createdMatchId}`);
        } else {
          setTimeout(() => navigate('/app/create'), 700);
        }
      } else {
        const res = await api.post(`/requests/${c.requestId}/accept-broadcast`, {
          latitude: mapCenter[0],
          longitude: mapCenter[1],
          areaLabel: mapAreaLabel,
        });
        const matchId = res.data?.data?.match?.id as string | undefined;
        await queryClient.invalidateQueries({ queryKey: ['active-request'] });
        await queryClient.invalidateQueries({ queryKey: ['nearby-broadcasts'] });
        if (matchId) {
          navigate(`/app/match/${matchId}`);
        }
      }
    } catch (err) {
      setStatusMsg(getApiErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleUseLiveGps = async () => {
    setUpdatingGps(true);
    setStatusMsg('');
    try {
      const pos = await detectBrowserPosition();
      if (pos.ok) {
        await updateMapCenter(pos.lat, pos.lng, undefined, 'gps', pos.accuracy);
      } else {
        setStatusMsg(getLocationDiagnosticMessage(pos.reason));
      }
    } catch (err) {
      setStatusMsg(getApiErrorMessage(err));
    } finally {
      setUpdatingGps(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-900">Nearby Map</h1>
          <p className="text-xs font-medium text-slate-500">
            {displayCandidates.length} peers around {mapAreaLabel} ({mapRadius} km radar)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleUseLiveGps}
            disabled={updatingGps}
            className="inline-flex items-center gap-1.5 rounded-full border border-electric-200 bg-electric-50 px-3.5 py-2 text-xs font-bold text-electric-700 hover:bg-electric-100 disabled:opacity-60"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {updatingGps ? 'Locating...' : 'GPS'}
          </button>
          <Link
            to="/app/create"
            className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:from-[#5B21B6] hover:to-[#6D28D9]"
          >
            <Compass className="h-3.5 w-3.5" />
            {activeReq ? 'Manage' : 'Find Match'}
          </Link>
        </div>
      </div>

      {/* Rapido/Uber-style Quick Location Search Box (Fixes wrong laptop ISP location instantly) */}
      <div className="relative">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-electric-600" />
          <input
            type="text"
            value={placeQuery}
            onChange={(e) => setPlaceQuery(e.target.value)}
            placeholder="Search your exact locality / station (e.g. Andheri West, Dadar, Bandra...)"
            className="w-full rounded-2xl border border-electric-100 bg-white py-2.5 pl-10 pr-20 text-sm font-medium text-navy-900 shadow-soft outline-none focus:border-electric-600"
          />
          {searchingPlaces && (
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
              Searching...
            </span>
          )}
        </div>
        {placeSuggestions.length > 0 && (
          <div className="absolute z-[600] mt-1.5 max-h-56 w-full overflow-y-auto rounded-2xl border border-electric-100 bg-white shadow-xl">
            {placeSuggestions.map((place) => (
              <button
                key={`${place.latitude}-${place.longitude}-${place.label}`}
                type="button"
                onClick={() => {
                  const shortLabel = place.placeName.split(',').slice(0, 2).join(',').trim();
                  setPlaceQuery('');
                  setPlaceSuggestions([]);
                  void updateMapCenter(place.latitude, place.longitude, shortLabel);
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

      {statusMsg && (
        <div className="rounded-2xl border border-electric-200 bg-electric-50 px-4 py-2.5 text-xs font-semibold text-electric-700">
          {statusMsg}
        </div>
      )}

      <NearbyMap
        center={mapCenter}
        radiusKm={mapRadius}
        candidates={displayCandidates}
        nearbyPeers={nearbyPeers}
        scanning={!activeReq || displayCandidates.length === 0}
        selectedRequestId={activeCandidate?.requestId}
        selectedPeerId={activeOnlinePeer?.user.id}
        onSelectCandidate={(c) => {
          setSelectedPeer(null);
          setSelected(c);
        }}
        onSelectPeer={(p) => {
          setSelected(null);
          setSelectedPeer(p);
        }}
        onSelectLocation={(lat, lng) => void updateMapCenter(lat, lng, undefined, 'manual', 50)}
        onRequestCurrentLocation={handleUseLiveGps}
        areaLabel={mapAreaLabel}
        locating={updatingGps}
        locationHint={
          statusMsg &&
          (statusMsg.includes('HTTP') ||
            statusMsg.includes('permission') ||
            statusMsg.includes('Coarse') ||
            statusMsg.includes('Wi-Fi/Hotspot') ||
            statusMsg.includes('unavailable'))
            ? statusMsg
            : undefined
        }
        heightClass="h-[430px] sm:h-[480px]"
      />

      {/* Floating User Action Card (100% Real DB User/Request, Live Socket.io Distance) */}
      {(activeCandidate || activeOnlinePeer) ? (
        <SelectedPeerActionCard
          userCenter={mapCenter}
          candidate={activeCandidate}
          peer={activeOnlinePeer}
          sending={sending}
          onChat={() => {
            if (activeCandidate) {
              void handleInviteOrChat(activeCandidate, true);
            } else {
              navigate('/app/create');
            }
          }}
          onCall={() => setShowCallModal(true)}
          onRequestMatch={() => {
            if (activeCandidate) {
              void handleInviteOrChat(activeCandidate, false);
            } else {
              navigate('/app/create');
            }
          }}
        />
      ) : (
        <div className="rounded-3xl border border-electric-100 bg-white shadow-card">
          <div className="flex w-full items-center justify-between px-4 py-3.5 text-left">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-electric-50 text-electric-600">
                <Compass className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-navy-900">
                  No FlipZo peers online near {mapAreaLabel}
                </p>
                <p className="text-xs font-semibold text-slate-500">
                  Start a Cash &harr; UPI request to notify nearby users live
                </p>
              </div>
            </div>
            <Link
              to="/app/create"
              className="rounded-xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm"
            >
              Find Match
            </Link>
          </div>
        </div>
      )}

      {showCallModal && (
        <div className="space-y-2 rounded-3xl border border-electric-200 bg-white p-3 shadow-xl">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-extrabold text-navy-900">
              FlipZo AI Call &amp; Peer Coordination
            </span>
            <button
              type="button"
              onClick={() => setShowCallModal(false)}
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200"
            >
              Close
            </button>
          </div>
          <FlipZoAiConcierge
            initialMode="CALL"
            initialDirection={activeCandidate?.direction || 'CASH_TO_UPI'}
            initialAmount={activeCandidate?.agreedAmount || 1000}
            latitude={mapCenter[0]}
            longitude={mapCenter[1]}
            activeRequestId={activeReq?.id}
            onInviteSent={() => refetch()}
          />
        </div>
      )}
    </div>
  );
}
