import React from 'react';
import {
  ArrowLeftRight,
  BadgeCheck,
  Handshake,
  MapPin,
  MessageCircle,
  PhoneCall,
} from 'lucide-react';
import { formatDirectionShort, formatINR } from '../../lib/format';
import {
  estimateWalkingMinutes,
  formatDistanceCompact,
  haversineDistanceKmClient,
} from '../../lib/location';
import { CandidateMatch, NearbyOnlinePeer } from '../../types';

export function SelectedPeerActionCard({
  userCenter,
  candidate,
  peer,
  sending = false,
  onChat,
  onCall,
  onRequestMatch,
}: {
  userCenter: [number, number]; // [lat, lng]
  candidate?: CandidateMatch | null;
  peer?: NearbyOnlinePeer | null;
  sending?: boolean;
  onChat: () => void;
  onCall: () => void;
  onRequestMatch: () => void;
}) {
  const activeUser = candidate ? candidate.user : peer?.user;
  if (!activeUser) return null;

  const coords = candidate ? candidate.approximateLocation : peer!.approximateLocation;
  const distKm =
    Array.isArray(coords) && coords.length === 2
      ? haversineDistanceKmClient(userCenter[0], userCenter[1], coords[1], coords[0])
      : candidate
        ? candidate.distanceKm
        : peer!.distanceKm;

  const etaMins = estimateWalkingMinutes(distKm);
  const isVerified = activeUser.verificationStatus.level !== 'UNVERIFIED';

  return (
    <div className="rounded-[1.75rem] border border-electric-100 bg-white p-4 shadow-xl">
      <div className="flex items-start gap-3.5">
        <div className="relative h-14 w-14 shrink-0">
          {activeUser.profileImage ? (
            <img
              src={activeUser.profileImage}
              alt={activeUser.name}
              className="h-14 w-14 rounded-full border-2 border-electric-100 object-cover"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-electric-100 bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-lg font-extrabold text-white">
              {activeUser.name.charAt(0).toUpperCase()}
            </div>
          )}
          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <h2 className="truncate text-base font-extrabold text-navy-900">
                {activeUser.name}
              </h2>
              {isVerified && <BadgeCheck className="h-4 w-4 shrink-0 text-electric-600" />}
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Online
            </span>
          </div>

          {candidate ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs font-bold text-navy-900">
              <ArrowLeftRight className="h-3.5 w-3.5 text-electric-600" />
              <span>
                Wants:{' '}
                <span className="text-electric-700">
                  {formatDirectionShort(candidate.direction)}
                </span>{' '}
                &bull; {formatINR(candidate.agreedAmount)}
              </span>
            </p>
          ) : (
            <p className="mt-1 flex items-center gap-1.5 text-xs font-bold text-slate-600">
              <ArrowLeftRight className="h-3.5 w-3.5 text-electric-600" />
              <span>Available for Cash &harr; UPI meetup</span>
            </p>
          )}

          <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-slate-500">
            <MapPin className="h-3.5 w-3.5 text-electric-600" />
            <span>
              {formatDistanceCompact(distKm)} &bull; {etaMins} min walk away
            </span>
          </p>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-3 gap-2">
        <button
          type="button"
          disabled={sending}
          onClick={onChat}
          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-3 py-2.5 text-xs font-extrabold text-white shadow-sm hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
        >
          <MessageCircle className="h-4 w-4" />
          Chat
        </button>
        <button
          type="button"
          onClick={onCall}
          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-electric-50 px-3 py-2.5 text-xs font-extrabold text-electric-700 hover:bg-electric-100"
        >
          <PhoneCall className="h-4 w-4" />
          Call
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={onRequestMatch}
          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-3 py-2.5 text-xs font-extrabold text-white shadow-sm hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
        >
          <Handshake className="h-4 w-4" />
          {sending ? 'Sending...' : 'Request Match'}
        </button>
      </div>
    </div>
  );
}
