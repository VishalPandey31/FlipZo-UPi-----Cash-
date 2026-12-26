import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { resolveMediaUrl } from '../config/env';
import { Colors, formatDistanceCompact, formatINR, formatUserRating, haversineKm } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

export function SelectedPeerSheet({
  userLat,
  userLng,
  broadcast,
  onlinePeer,
  busy = false,
  onClose,
  onChat,
  onCall,
  onMatchAction,
}: {
  userLat: number;
  userLng: number;
  broadcast?: RapidoBroadcastItem | null;
  onlinePeer?: NearbyOnlinePeer | null;
  busy?: boolean;
  onClose: () => void;
  onChat: () => void;
  onCall: () => void;
  onMatchAction: () => void;
}) {
  const peerUser = broadcast ? broadcast.requester : onlinePeer?.user;
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [peerUser?.profileImage]);

  if (!peerUser) return null;

  const coords = broadcast ? broadcast.approximateLocation : onlinePeer?.approximateLocation;
  const distKm =
    Array.isArray(coords) && coords.length === 2
      ? haversineKm(userLat, userLng, coords[1], coords[0])
      : broadcast
        ? broadcast.distanceKm
        : onlinePeer?.distanceKm || 0;
  const etaMins = broadcast?.etaMinutes || Math.max(2, Math.round(distKm * 12));
  const displayName = peerUser.verifiedLegalName || peerUser.name;
  const isVerified = peerUser.verificationStatus?.level !== 'UNVERIFIED';

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.avatarWrap}>
          {resolveMediaUrl(peerUser.profileImage) && !avatarFailed ? (
            <Image
              source={{ uri: resolveMediaUrl(peerUser.profileImage)! }}
              style={styles.avatarImg}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <Text style={styles.avatarInitial}>{(displayName[0] || 'F').toUpperCase()}</Text>
          )}
          <View style={styles.onlineDot} />
        </View>

        <View style={{ flex: 1 }}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {displayName}
            </Text>
            {isVerified && <Ionicons name="checkmark-circle" size={16} color={Colors.primary} />}
            <View style={styles.ratingPill}>
              <Ionicons name="star" size={11} color="#D97706" />
              <Text style={styles.ratingText}>
                {formatUserRating(peerUser.reputation)} ({peerUser.reputation?.completedExchanges || 0})
              </Text>
            </View>
          </View>

          <Text style={styles.dirText}>
            {broadcast
              ? `${broadcast.direction === 'CASH_TO_UPI' ? 'Has Cash → Wants UPI' : 'Has UPI → Wants Cash'} · ${formatINR(broadcast.amount)}`
              : 'Online nearby · Available for Cash ↔ UPI meetup'}
          </Text>

          <View style={styles.distRow}>
            <Ionicons name="location" size={13} color={Colors.primary} />
            <Text style={styles.distText}>
              {formatDistanceCompact(distKm)} · ~{etaMins} min walk away
              {broadcast?.areaLabel ? ` · ${broadcast.areaLabel}` : ''}
            </Text>
          </View>
        </View>

        <Pressable onPress={onClose} style={styles.closeBtn}>
          <Ionicons name="close" size={18} color={Colors.textMuted} />
        </Pressable>
      </View>

      <View style={styles.actionsRow}>
        <Pressable onPress={onChat} disabled={busy} style={[styles.btnPrimary, { flex: 1 }]}>
          <Ionicons name="chatbubble-ellipses" size={15} color="#FFF" />
          <Text style={styles.btnPrimaryText}>Chat</Text>
        </Pressable>

        <Pressable onPress={onCall} style={styles.btnSoft}>
          <Ionicons name="call" size={15} color={Colors.primaryDark} />
          <Text style={styles.btnSoftText}>Call</Text>
        </Pressable>

        <Pressable onPress={onMatchAction} disabled={busy} style={[styles.btnGreen, { flex: 1.35 }]}>
          {busy ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <>
              <Ionicons name="checkmark-done" size={15} color="#FFF" />
              <Text style={styles.btnPrimaryText}>{broadcast ? 'Accept Match' : 'Request'}</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    borderTopWidth: 1,
    borderColor: '#DDD6FE',
    gap: 12,
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 10,
  },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  avatarWrap: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: { width: 50, height: 50, borderRadius: 25 },
  avatarInitial: { color: '#FFF', fontSize: 19, fontWeight: '900' },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: Colors.success,
    borderWidth: 2,
    borderColor: '#FFF',
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  name: { fontSize: 15, fontWeight: '900', color: Colors.navy, maxWidth: 155 },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  ratingText: { fontSize: 10, fontWeight: '800', color: '#92400E' },
  dirText: { fontSize: 12, fontWeight: '800', color: Colors.primaryDark, marginTop: 3 },
  distRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  distText: { fontSize: 11, fontWeight: '700', color: Colors.textMuted, flex: 1 },
  closeBtn: { padding: 4 },
  actionsRow: { flexDirection: 'row', gap: 8 },
  btnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 12,
  },
  btnGreen: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.success,
    borderRadius: 14,
    paddingVertical: 12,
  },
  btnPrimaryText: { color: '#FFF', fontSize: 12, fontWeight: '900' },
  btnSoft: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.primarySoft,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  btnSoftText: { color: Colors.primaryDark, fontSize: 12, fontWeight: '900' },
});
