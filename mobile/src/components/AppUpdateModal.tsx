import { Ionicons } from '@expo/vector-icons';
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CURRENT_APP_VERSION, CURRENT_BUILD_CODE } from '../config/env';
import { api } from '../services/api';
import { Colors } from '../theme/colors';

type PendingUpdate =
  | {
      kind: 'OTA';
      title: string;
      notes: string;
      mandatory: boolean;
    }
  | {
      kind: 'APK';
      title: string;
      version: string;
      notes: string;
      apkUrl: string;
      mandatory: boolean;
    };

let manualTriggerListener: (() => void) | null = null;

export function triggerManualUpdateCheck(): void {
  if (manualTriggerListener) {
    manualTriggerListener();
  }
}

export function AppUpdateModal() {
  const [updateInfo, setUpdateInfo] = useState<PendingUpdate | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const lastCheckAtRef = useRef<number>(0);

  const runCheck = useCallback(async (manual = false) => {
    const now = Date.now();
    if (!manual && now - lastCheckAtRef.current < 45_000) return;
    lastCheckAtRef.current = now;

    try {
      // 1. Check Expo EAS OTA JavaScript update first (instant in-app update without reinstalling APK)
      if (!__DEV__ && Updates.isEnabled) {
        try {
          const otaCheck = await Updates.checkForUpdateAsync();
          if (otaCheck.isAvailable) {
            setUpdateInfo({
              kind: 'OTA',
              title: 'New FlipZo Features Ready!',
              notes:
                'Tap "Update Now" to install the latest features & UI improvements directly inside the app in seconds — no APK reinstall needed.',
              mandatory: false,
            });
            return;
          }
        } catch {
          // Fall through to backend version check if OTA endpoint unreachable
        }
      }

      // 2. Fallback: Check backend version endpoint for major native APK releases
      const res = await api.get('/app-version');
      const data = res.data?.data as {
        latestVersion?: string;
        latestBuildCode?: number;
        minSupportedBuildCode?: number;
        forceUpdate?: boolean;
        apkUrl?: string;
        releaseNotes?: string;
      };

      if (data?.latestBuildCode && data.latestBuildCode > CURRENT_BUILD_CODE && data.apkUrl) {
        const mandatory = Boolean(
          data.forceUpdate ||
            (data.minSupportedBuildCode && data.minSupportedBuildCode > CURRENT_BUILD_CODE)
        );
        setUpdateInfo({
          kind: 'APK',
          title: `Update FlipZo to v${data.latestVersion || 'Latest'}`,
          version: data.latestVersion || 'Latest',
          notes:
            data.releaseNotes ||
            'A newer version of FlipZo is ready with bug fixes and new features.',
          apkUrl: data.apkUrl,
          mandatory,
        });
        return;
      }

      if (manual) {
        Alert.alert(
          'Up to Date ✓',
          `You are already running the latest FlipZo v${CURRENT_APP_VERSION} (Build ${CURRENT_BUILD_CODE}).`
        );
      }
    } catch {
      if (manual) {
        Alert.alert(
          'Update Check Failed',
          'Could not reach update server right now. Check your internet connection.'
        );
      }
    }
  }, []);

  useEffect(() => {
    void runCheck(false);
    manualTriggerListener = () => void runCheck(true);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void runCheck(false);
      }
    });
    return () => {
      if (manualTriggerListener) manualTriggerListener = null;
      sub.remove();
    };
  }, [runCheck]);

  const handleUpdateNow = async () => {
    if (!updateInfo || busy) return;
    if (updateInfo.kind === 'OTA') {
      setBusy(true);
      setStatusMsg('Downloading latest FlipZo features...');
      try {
        await Updates.fetchUpdateAsync();
        setStatusMsg('Applying update & restarting...');
        await Updates.reloadAsync();
      } catch {
        setBusy(false);
        setStatusMsg('');
        Alert.alert(
          'Update Failed',
          'Could not download in-app update. Please try again on a stable connection.'
        );
      }
      return;
    }

    try {
      await Linking.openURL(updateInfo.apkUrl);
      if (!updateInfo.mandatory) {
        setUpdateInfo(null);
      }
    } catch {
      Alert.alert('Download Error', 'Open https://flipzo.surge.sh in Chrome to download the APK.');
    }
  };

  if (!updateInfo) return null;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!updateInfo.mandatory && !busy) setUpdateInfo(null);
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons name="sparkles" size={28} color="#FFF" />
          </View>

          <View style={styles.pill}>
            <Text style={styles.pillText}>
              {updateInfo.kind === 'OTA' ? 'Instant In-App Update' : `New Version v${updateInfo.version}`}
            </Text>
          </View>

          <Text style={styles.title}>{updateInfo.title}</Text>
          <Text style={styles.notes}>{updateInfo.notes}</Text>

          {statusMsg ? (
            <View style={styles.statusBox}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={styles.statusText}>{statusMsg}</Text>
            </View>
          ) : null}

          <Pressable onPress={handleUpdateNow} disabled={busy} style={styles.primaryBtn}>
            {busy ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Ionicons
                  name={updateInfo.kind === 'OTA' ? 'refresh-circle' : 'cloud-download'}
                  size={18}
                  color="#FFF"
                />
                <Text style={styles.primaryBtnText}>
                  {updateInfo.kind === 'OTA' ? 'Update Your App Now' : 'Download & Update APK'}
                </Text>
              </>
            )}
          </Pressable>

          {!updateInfo.mandatory && !busy ? (
            <Pressable onPress={() => setUpdateInfo(null)} style={styles.laterBtn}>
              <Text style={styles.laterText}>Remind Me Later</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 10, 40, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 22,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFF',
    borderRadius: 24,
    padding: 22,
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 99,
  },
  pillText: { fontSize: 11, fontWeight: '900', color: Colors.primaryDark },
  title: { fontSize: 19, fontWeight: '900', color: Colors.navy, textAlign: 'center' },
  notes: { fontSize: 13, color: Colors.textMuted, textAlign: 'center', lineHeight: 19 },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    width: '100%',
    justifyContent: 'center',
  },
  statusText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  primaryBtn: {
    marginTop: 6,
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  laterBtn: { paddingVertical: 6 },
  laterText: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
});
