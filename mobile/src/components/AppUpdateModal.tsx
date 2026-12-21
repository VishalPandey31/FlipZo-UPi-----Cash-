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
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CURRENT_APP_VERSION, CURRENT_BUILD_CODE } from '../config/env';
import { api } from '../services/api';
import { Colors } from '../theme/colors';

const FALLBACK_APK_URL =
  'https://expo.dev/artifacts/eas/gcSUV-LMauL7H5aDFCvi5ZRv9OEJcOxMX5cqEEa1xSw.apk';
const DOWNLOAD_PAGE_URL = 'https://flipzo.surge.sh';

type PendingUpdate =
  | {
      kind: 'OTA';
      title: string;
      notes: string;
      mandatory: boolean;
      fallbackApkUrl: string;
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
  const { isUpdateAvailable, isUpdatePending, isDownloading, downloadProgress } =
    Updates.useUpdates();
  const [updateInfo, setUpdateInfo] = useState<PendingUpdate | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [apkStarted, setApkStarted] = useState(false);
  const lastCheckAtRef = useRef<number>(0);

  useEffect(() => {
    if (!__DEV__ && Updates.isEnabled && (isUpdatePending || isUpdateAvailable) && !updateInfo) {
      setUpdateInfo({
        kind: 'OTA',
        title: isUpdatePending ? 'FlipZo Update Ready to Install!' : 'New FlipZo Features Ready!',
        notes: isUpdatePending
          ? 'The update has already been downloaded in the background. Tap below to restart and apply it now.'
          : 'Tap "Update Your App Now" to download and apply the latest features directly inside the app.',
        mandatory: false,
        fallbackApkUrl: FALLBACK_APK_URL,
      });
    }
  }, [isUpdateAvailable, isUpdatePending, updateInfo]);

  const runCheck = useCallback(
    async (manual = false) => {
      const now = Date.now();
      if (!manual && now - lastCheckAtRef.current < 45_000) return;
      lastCheckAtRef.current = now;

      let latestApkUrl = FALLBACK_APK_URL;
      try {
        // 1. Check Expo EAS OTA JavaScript update first
        if (!__DEV__ && Updates.isEnabled) {
          if (isUpdatePending) {
            setErrorMsg('');
            setApkStarted(false);
            setUpdateInfo({
              kind: 'OTA',
              title: 'FlipZo Update Ready to Install!',
              notes:
                'Update downloaded and ready! Tap "Update Your App Now" to restart FlipZo with the latest fixes.',
              mandatory: false,
              fallbackApkUrl: latestApkUrl,
            });
            return;
          }

          try {
            const otaCheck = await Updates.checkForUpdateAsync();
            if (otaCheck.isAvailable) {
              setErrorMsg('');
              setApkStarted(false);
              setUpdateInfo({
                kind: 'OTA',
                title: 'New FlipZo Features Ready!',
                notes:
                  'Tap "Update Your App Now" to install the latest features & fixes directly inside FlipZo in seconds — no APK reinstall needed.',
                mandatory: false,
                fallbackApkUrl: latestApkUrl,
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
        if (data?.apkUrl) {
          latestApkUrl = data.apkUrl;
        }

        if (data?.latestBuildCode && data.latestBuildCode > CURRENT_BUILD_CODE && latestApkUrl) {
          const mandatory = Boolean(
            data.forceUpdate ||
              (data.minSupportedBuildCode && data.minSupportedBuildCode > CURRENT_BUILD_CODE)
          );
          setErrorMsg('');
          setApkStarted(false);
          setUpdateInfo({
            kind: 'APK',
            title: `Update FlipZo to v${data.latestVersion || 'Latest'}`,
            version: data.latestVersion || 'Latest',
            notes:
              data.releaseNotes ||
              'A newer version of FlipZo is ready with bug fixes and new features.',
            apkUrl: latestApkUrl,
            mandatory,
          });
          return;
        }

        if (manual) {
          Alert.alert(
            'Up to Date',
            `You are already running the latest FlipZo v${CURRENT_APP_VERSION} (Build ${CURRENT_BUILD_CODE}).`
          );
        }
      } catch {
        if (manual) {
          Alert.alert(
            'Update Check Failed',
            'Could not reach the update server right now. Check your internet connection or open https://flipzo.surge.sh in Chrome.'
          );
        }
      }
    },
    [isUpdatePending]
  );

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

  const openApkUrl = async (url: string) => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('Starting FlipZo APK download in browser...');
    try {
      await Linking.openURL(url);
      setApkStarted(true);
      setStatusMsg(
        'Download triggered in your browser! Pull down your Notification Bar and tap FlipZo.apk -> Install (allow "Install unknown apps" if asked).'
      );
    } catch {
      try {
        await Linking.openURL(DOWNLOAD_PAGE_URL);
        setApkStarted(true);
        setStatusMsg(
          'Opened flipzo.surge.sh in browser. Tap "Download FlipZo App" there and install.'
        );
      } catch {
        setErrorMsg(
          'Could not open browser automatically. Tap "Share / Copy Link" below or open https://flipzo.surge.sh in Chrome.'
        );
        setStatusMsg('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateNow = async () => {
    if (!updateInfo || busy) return;
    if (updateInfo.kind === 'OTA') {
      setBusy(true);
      setErrorMsg('');
      setStatusMsg(
        isUpdatePending
          ? 'Applying update & restarting FlipZo...'
          : 'Downloading latest FlipZo update...'
      );
      try {
        if (!isUpdatePending) {
          await Updates.fetchUpdateAsync();
        }
        setStatusMsg('Installing update & restarting app...');
        setUpdateInfo(null);
        await new Promise((r) => setTimeout(r, 150));
        await Updates.reloadAsync();
      } catch (e) {
        setBusy(false);
        setStatusMsg('');
        const detail = e instanceof Error && e.message ? ` (${e.message})` : '';
        setErrorMsg(
          `In-app download could not finish${detail}. Try again or download the latest APK directly in Chrome.`
        );
      }
      return;
    }

    await openApkUrl(updateInfo.apkUrl);
  };

  if (!updateInfo) return null;

  const pct =
    typeof downloadProgress === 'number' && downloadProgress > 0
      ? Math.min(100, Math.round(downloadProgress * 100))
      : 0;
  const targetApkUrl =
    updateInfo.kind === 'APK' ? updateInfo.apkUrl : updateInfo.fallbackApkUrl;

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
            <Ionicons
              name={apkStarted ? 'checkmark-circle' : 'sparkles'}
              size={28}
              color="#FFF"
            />
          </View>

          <View style={styles.pill}>
            <Text style={styles.pillText}>
              {updateInfo.kind === 'OTA'
                ? 'Instant In-App Update'
                : `New Version v${updateInfo.version}`}
            </Text>
          </View>

          <Text style={styles.title}>{updateInfo.title}</Text>
          <Text style={styles.notes}>{updateInfo.notes}</Text>

          {busy || isDownloading ? (
            <View style={styles.statusBox}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={styles.statusText}>
                {statusMsg || 'Downloading update...'}
                {pct > 0 ? ` ${pct}%` : ''}
              </Text>
            </View>
          ) : statusMsg ? (
            <View style={[styles.statusBox, { backgroundColor: '#ECFDF5' }]}>
              <Ionicons name="checkmark-circle" size={16} color="#047857" />
              <Text style={[styles.statusText, { color: '#047857', flex: 1 }]}>
                {statusMsg}
              </Text>
            </View>
          ) : null}

          {(busy || isDownloading) && updateInfo.kind === 'OTA' ? (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.max(12, pct)}%` }]} />
            </View>
          ) : null}

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={Colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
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
                  {updateInfo.kind === 'OTA'
                    ? isUpdatePending
                      ? 'Restart & Apply Update'
                      : errorMsg
                        ? 'Retry In-App Update'
                        : 'Update Your App Now'
                    : apkStarted
                      ? 'Retry Direct APK Download'
                      : 'Download & Update APK'}
                </Text>
              </>
            )}
          </Pressable>

          {apkStarted || errorMsg ? (
            <View style={styles.fallbackRow}>
              <Pressable
                onPress={() => void openApkUrl(DOWNLOAD_PAGE_URL)}
                disabled={busy}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Open Download Page</Text>
              </Pressable>
              <Pressable
                onPress={() => void Share.share({ message: targetApkUrl })}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Share / Copy Link</Text>
              </Pressable>
            </View>
          ) : null}

          {!updateInfo.mandatory && !busy ? (
            <Pressable
              onPress={() => {
                setUpdateInfo(null);
                setStatusMsg('');
                setErrorMsg('');
                setApkStarted(false);
              }}
              style={styles.laterBtn}
            >
              <Text style={styles.laterText}>
                {apkStarted ? 'Done / Close' : 'Remind Me Later'}
              </Text>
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
    paddingVertical: 10,
    borderRadius: 12,
    width: '100%',
    justifyContent: 'center',
  },
  statusText: { fontSize: 12, fontWeight: '700', color: Colors.primaryDark },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 99,
    backgroundColor: '#EDE9FE',
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: 99,
    backgroundColor: Colors.primary,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    width: '100%',
  },
  errorText: { fontSize: 12, fontWeight: '700', color: Colors.danger, flex: 1, lineHeight: 17 },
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
  fallbackRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
  },
  secondaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  secondaryBtnText: { fontSize: 11, fontWeight: '800', color: Colors.navy, textAlign: 'center' },
  laterBtn: { paddingVertical: 6 },
  laterText: { fontSize: 12, fontWeight: '700', color: Colors.textMuted },
});
