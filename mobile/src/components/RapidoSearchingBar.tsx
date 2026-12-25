import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors, formatINR } from '../theme/colors';

export function RapidoSearchingBar({
  amount,
  direction,
  areaLabel,
  radiusKm,
  createdAt,
  matchFound,
  nearbyCount,
  readyOffersCount = 0,
  onOpenOfferPicker,
  onFindCandidates,
  onExpandRadius,
  onCancel,
}: {
  amount: number;
  direction: string;
  areaLabel?: string;
  radiusKm?: number;
  createdAt?: string | Date;
  matchFound?: boolean;
  nearbyCount?: number;
  readyOffersCount?: number;
  onOpenOfferPicker?: () => void;
  onFindCandidates?: () => void;
  onExpandRadius?: (nextKm: number) => void;
  onCancel: () => void;
}) {
  const computeElapsed = () => {
    if (!createdAt) return 0;
    const ms = Date.now() - new Date(createdAt).getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  };
  const [elapsed, setElapsed] = useState(computeElapsed);
  const progressAnim = useRef(new Animated.Value(0.18)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    setElapsed(computeElapsed());
    const t = setInterval(() => {
      if (createdAt) {
        setElapsed(computeElapsed());
      } else {
        setElapsed((s) => s + 1);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [createdAt]);

  useEffect(() => {
    if (matchFound) {
      Animated.timing(progressAnim, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
      return;
    }

    const target = Math.min(0.88, 0.25 + elapsed * 0.045);
    Animated.timing(progressAnim, {
      toValue: target,
      duration: 600,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    }).start();
  }, [elapsed, matchFound, progressAnim]);

  useEffect(() => {
    if (matchFound) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.45, duration: 750, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 750, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [matchFound, pulseAnim]);

  const stageText =
    readyOffersCount > 0
      ? `${readyOffersCount} verified peer${readyOffersCount > 1 ? 's' : ''} accepted! Tap below to pick 1 winner`
      : matchFound
        ? 'Match Found! Tap popup to Accept & Confirm'
        : elapsed < 4
          ? `Locking GPS zone (${areaLabel || 'Nearby'})...`
          : elapsed < 9
            ? `Pinging verified peers within ${radiusKm || 5} km...`
            : nearbyCount && nearbyCount > 0
              ? `${nearbyCount} peer(s) found! Waiting for mutual accept...`
              : `Scanning live radar (${radiusKm || 5} km)...`;

  const barWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const secs = String(elapsed % 60).padStart(2, '0');

  return (
    <View style={[styles.wrap, matchFound && styles.wrapFound]}>
      <View style={styles.topRow}>
        <Animated.View
          style={[
            styles.liveDot,
            { backgroundColor: matchFound ? '#10B981' : '#F59E0B', opacity: matchFound ? 1 : pulseAnim },
          ]}
        />
        <View style={{ flex: 1 }}>
          <Text style={[styles.headline, matchFound && { color: '#065F46' }]}>
            {matchFound
              ? `Match Found for ${formatINR(amount)}!`
              : `Finding Peer for ${formatINR(amount)} (${direction === 'CASH_TO_UPI' ? 'Cash ↔ UPI' : 'UPI ↔ Cash'})`}
          </Text>
          <Text style={[styles.stage, matchFound && { color: '#047857' }]}>{stageText}</Text>
        </View>
        <View style={styles.timerPill}>
          <Text style={styles.timerText}>
            {mins}:{secs}
          </Text>
        </View>
      </View>

      {/* Rapido / Uber / Blinkit Style Smooth Progress Fill Bar */}
      <View style={styles.track}>
        <Animated.View
          style={[
            styles.fill,
            {
              width: barWidth,
              backgroundColor: matchFound ? '#10B981' : Colors.primary,
            },
          ]}
        />
      </View>

      <View style={styles.footerRow}>
        {readyOffersCount > 0 && onOpenOfferPicker ? (
          <Pressable
            onPress={onOpenOfferPicker}
            style={[styles.actionPill, { backgroundColor: '#10B981', borderColor: '#059669' }]}
          >
            <Ionicons name="people" size={13} color="#FFF" />
            <Text style={[styles.actionText, { color: '#FFF' }]}>
              Pick from {readyOffersCount} Ready →
            </Text>
          </Pressable>
        ) : null}

        {onFindCandidates ? (
          <Pressable onPress={onFindCandidates} style={styles.actionPill}>
            <Ionicons name="flash" size={13} color={Colors.primaryDark} />
            <Text style={styles.actionText}>View Ranked Matches</Text>
          </Pressable>
        ) : null}

        {!matchFound && onExpandRadius && (radiusKm || 5) < 10 ? (
          <Pressable onPress={() => onExpandRadius(10)} style={styles.actionPill}>
            <Ionicons name="expand-outline" size={13} color={Colors.primaryDark} />
            <Text style={styles.actionText}>10km</Text>
          </Pressable>
        ) : null}

        {!matchFound && onExpandRadius && (radiusKm || 5) < 50 ? (
          <Pressable onPress={() => onExpandRadius(50)} style={styles.actionPill}>
            <Ionicons name="expand-outline" size={13} color={Colors.primaryDark} />
            <Text style={styles.actionText}>50km</Text>
          </Pressable>
        ) : null}

        {!matchFound && onExpandRadius && (radiusKm || 5) < 100 ? (
          <Pressable onPress={() => onExpandRadius(100)} style={styles.actionPill}>
            <Ionicons name="globe-outline" size={13} color={Colors.primaryDark} />
            <Text style={styles.actionText}>100km</Text>
          </Pressable>
        ) : null}

        <Pressable onPress={onCancel} style={styles.cancelBtn}>
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: '#F5F3FF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    gap: 8,
  },
  wrapFound: {
    backgroundColor: '#ECFDF5',
    borderColor: '#86EFAC',
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  liveDot: { width: 10, height: 10, borderRadius: 5 },
  headline: { fontSize: 13, fontWeight: '900', color: Colors.primaryDark },
  stage: { fontSize: 11, fontWeight: '700', color: Colors.textMuted, marginTop: 1 },
  timerPill: {
    backgroundColor: '#FFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#EDE9FE',
  },
  timerText: { fontSize: 11, fontWeight: '900', color: Colors.navy },
  track: {
    height: 8,
    backgroundColor: '#E2E8F0',
    borderRadius: 99,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 99,
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  actionText: { fontSize: 11, fontWeight: '800', color: Colors.primaryDark },
  cancelBtn: {
    marginLeft: 'auto',
    backgroundColor: '#FFF',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  cancelText: { fontSize: 11, fontWeight: '800', color: Colors.danger },
});
