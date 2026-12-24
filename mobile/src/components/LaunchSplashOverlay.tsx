import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';

const SPLASH_EMBLEM = require('../../assets/splash-icon.png');

interface LaunchSplashOverlayProps {
  ready: boolean;
  onFinish?: () => void;
}

/**
 * YouTube-style smooth animated cold-launch intro overlay:
 * Seamless handoff from native splash (#12062B) -> glowing emblem spring ->
 * crisp FlipZo wordmark & shimmer -> smooth zoom-fade into the app.
 */
export function LaunchSplashOverlay({ ready, onFinish }: LaunchSplashOverlayProps) {
  const [hidden, setHidden] = useState(false);

  const logoScale = useRef(new Animated.Value(0.74)).current;
  const logoOpacity = useRef(new Animated.Value(0.85)).current;
  const pulseScale = useRef(new Animated.Value(0.8)).current;
  const pulseOpacity = useRef(new Animated.Value(0.55)).current;
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const titleTranslateY = useRef(new Animated.Value(16)).current;
  const shimmerProgress = useRef(new Animated.Value(0)).current;
  const containerOpacity = useRef(new Animated.Value(1)).current;
  const containerScale = useRef(new Animated.Value(1)).current;

  const startedRef = useRef(false);

  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;

    Animated.sequence([
      Animated.parallel([
        Animated.spring(logoScale, {
          toValue: 1,
          friction: 6,
          tension: 90,
          useNativeDriver: true,
        }),
        Animated.timing(logoOpacity, {
          toValue: 1,
          duration: 240,
          useNativeDriver: true,
        }),
        Animated.timing(pulseScale, {
          toValue: 1.75,
          duration: 720,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(pulseOpacity, {
          toValue: 0,
          duration: 720,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(140),
          Animated.parallel([
            Animated.timing(titleOpacity, {
              toValue: 1,
              duration: 320,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
            Animated.timing(titleTranslateY, {
              toValue: 0,
              duration: 340,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
        ]),
        Animated.sequence([
          Animated.delay(240),
          Animated.timing(shimmerProgress, {
            toValue: 1,
            duration: 540,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: false,
          }),
        ]),
      ]),
      Animated.delay(260),
      Animated.parallel([
        Animated.timing(containerOpacity, {
          toValue: 0,
          duration: 260,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(containerScale, {
          toValue: 1.06,
          duration: 260,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    ]).start(() => {
      setHidden(true);
      onFinish?.();
    });
  }, [
    containerOpacity,
    containerScale,
    logoOpacity,
    logoScale,
    onFinish,
    pulseOpacity,
    pulseScale,
    ready,
    shimmerProgress,
    titleOpacity,
    titleTranslateY,
  ]);

  if (hidden) return null;

  const barWidth = shimmerProgress.interpolate({
    inputRange: [0, 1],
    outputRange: ['12%', '100%'],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.overlay,
        {
          opacity: containerOpacity,
          transform: [{ scale: containerScale }],
        },
      ]}
    >
      <View style={styles.ambientGlowTop} />
      <View style={styles.ambientGlowBottom} />

      <View style={styles.centerCluster}>
        <View style={styles.emblemStage}>
          <Animated.View
            style={[
              styles.pulseRing,
              {
                opacity: pulseOpacity,
                transform: [{ scale: pulseScale }],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.emblemBadge,
              {
                opacity: logoOpacity,
                transform: [{ scale: logoScale }],
              },
            ]}
          >
            <Image source={SPLASH_EMBLEM} style={styles.emblemImg} resizeMode="contain" />
          </Animated.View>
        </View>

        <Animated.View
          style={[
            styles.wordmarkWrap,
            {
              opacity: titleOpacity,
              transform: [{ translateY: titleTranslateY }],
            },
          ]}
        >
          <Text style={styles.wordmark}>
            Flip<Text style={styles.wordmarkAccent}>Zo</Text>
          </Text>
          <Text style={styles.tagline}>CASH HO YA UPI • INSTANT PEER SWAP</Text>
          <View style={styles.progressTrack}>
            <Animated.View style={[styles.progressFill, { width: barWidth }]} />
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#12062B',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
    elevation: 99,
  },
  ambientGlowTop: {
    position: 'absolute',
    top: -120,
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: 'rgba(124, 58, 237, 0.24)',
  },
  ambientGlowBottom: {
    position: 'absolute',
    bottom: -140,
    width: 360,
    height: 360,
    borderRadius: 180,
    backgroundColor: 'rgba(109, 40, 217, 0.2)',
  },
  centerCluster: {
    alignItems: 'center',
    gap: 18,
    paddingHorizontal: 28,
  },
  emblemStage: {
    width: 136,
    height: 136,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: '#A78BFA',
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
  },
  emblemBadge: {
    width: 112,
    height: 112,
    borderRadius: 32,
    backgroundColor: '#2E1065',
    borderWidth: 1.5,
    borderColor: 'rgba(196, 181, 253, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#8B5CF6',
    shadowOpacity: 0.55,
    shadowRadius: 24,
    elevation: 16,
  },
  emblemImg: {
    width: 86,
    height: 86,
  },
  wordmarkWrap: {
    alignItems: 'center',
    gap: 8,
  },
  wordmark: {
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: -0.8,
    color: '#FFFFFF',
  },
  wordmarkAccent: {
    color: '#C4B5FD',
  },
  tagline: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: '#A78BFA',
  },
  progressTrack: {
    marginTop: 6,
    width: 120,
    height: 3.5,
    borderRadius: 99,
    backgroundColor: 'rgba(196, 181, 253, 0.18)',
    overflow: 'hidden',
  },
  progressFill: {
    height: 3.5,
    borderRadius: 99,
    backgroundColor: '#C4B5FD',
  },
});
