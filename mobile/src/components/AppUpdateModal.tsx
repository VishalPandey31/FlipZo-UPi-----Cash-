import { Ionicons } from '@expo/vector-icons';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Platform,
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
  'https://github.com/VishalPandey31/FlipZo-UPi-----Cash-/releases/download/v1.6.0-build12/FlipZo-v1.6.0-build12.apk';
const DOWNLOAD_PAGE_URL = 'https://flipzo.surge.sh';
const CDN_VERSION_URL = 'https://flipzo.surge.sh/version.json';

interface RemoteVersionPayload {
  latestVersion?: string;
  latestBuildCode?: number;
  minSupportedBuildCode?: number;
  forceUpdate?: boolean;
  apkUrl?: string;
  releaseNotes?: string;
}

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

async function fetchRemoteVersionManifest(): Promise<RemoteVersionPayload | null> {
  const fetchCdn = async (): Promise<RemoteVersionPayload | null> => {
    try {
      const resp = await fetch(`${CDN_VERSION_URL}?t=${Date.now()}`, {
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) return null;
      return (await resp.json()) as RemoteVersionPayload;
    } catch {
      return null;
    }
  };

  const fetchBackend = async (): Promise<RemoteVersionPayload | null> => {
    try {
      const res = await api.get('/app-version');
      return (res.data?.data as RemoteVersionPayload | undefined) || null;
    } catch {
      return null;
    }
  };

  const [cdn, backend] = await Promise.all([fetchCdn(), fetchBackend()]);
  if (cdn && backend) {
    return (cdn.latestBuildCode || 0) >= (backend.latestBuildCode || 0) ? cdn : backend;
  }
  return cdn || backend;
}

export function AppUpdateModal() {
  const { isUpdateAvailable, isUpdatePending, isDownloading, downloadProgress } =
    Updates.useUpdates();
  const [updateInfo, setUpdateInfo] = useState<PendingUpdate | null>(null);
  const [busy, setBusy] = useState(false);
  const [apkProgress, setApkProgress] = useState<number>(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [downloadedApkUri, setDownloadedApkUri] = useState<string | null>(null);
  const [installerLaunched, setInstallerLaunched] = useState(false);
  const lastCheckAtRef = useRef<number>(0);

  useEffect(() => {
    if (!__DEV__ && Updates.isEnabled && (isUpdatePending || isUpdateAvailable) && !updateInfo) {
      setUpdateInfo({
        kind: 'OTA',
        title: isUpdatePending ? 'FlipZo Update Ready to Install!' : 'New FlipZo Features Ready!',
        notes: isUpdatePending
          ? 'The update is downloaded and ready. Tap below to restart and apply it inside FlipZo.'
          : 'Tap "Update App Now" to download & apply the latest features right inside FlipZo.',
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
        // 1. Check both CDN version manifest (always online) & backend /app-version
        const remote = await fetchRemoteVersionManifest();
        if (remote?.apkUrl) {
          latestApkUrl = remote.apkUrl;
        }

        if (remote?.latestBuildCode && remote.latestBuildCode > CURRENT_BUILD_CODE && latestApkUrl) {
          const mandatory = Boolean(
            remote.forceUpdate ||
              (remote.minSupportedBuildCode && remote.minSupportedBuildCode > CURRENT_BUILD_CODE)
          );
          setErrorMsg('');
          setInstallerLaunched(false);
          setDownloadedApkUri(null);
          setApkProgress(0);
          setUpdateInfo({
            kind: 'APK',
            title: `Update FlipZo to v${remote.latestVersion || 'Latest'}`,
            version: remote.latestVersion || 'Latest',
            notes:
              remote.releaseNotes ||
              'A newer version of FlipZo is ready! Tap below to download & install directly inside the app.',
            apkUrl: latestApkUrl,
            mandatory,
          });
          return;
        }

        // 2. Check Expo EAS OTA JavaScript update for instant in-app feature upgrades
        if (!__DEV__ && Updates.isEnabled) {
          if (isUpdatePending) {
            setErrorMsg('');
            setInstallerLaunched(false);
            setUpdateInfo({
              kind: 'OTA',
              title: 'FlipZo Update Ready to Install!',
              notes:
                'Update downloaded! Tap "Restart & Apply Update" to switch to the latest FlipZo right now.',
              mandatory: false,
              fallbackApkUrl: latestApkUrl,
            });
            return;
          }

          try {
            const otaCheck = await Updates.checkForUpdateAsync();
            if (otaCheck.isAvailable) {
              setErrorMsg('');
              setInstallerLaunched(false);
              setUpdateInfo({
                kind: 'OTA',
                title: 'New FlipZo Features Ready!',
                notes:
                  'Tap "Update App Now" to download & install new features directly inside FlipZo in seconds.',
                mandatory: false,
                fallbackApkUrl: latestApkUrl,
              });
              return;
            }
          } catch {
            // OTA check offline
          }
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
            'Could not reach update servers right now. Check your internet connection.'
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

  const launchAndroidApkInstaller = async (localFileUri: string) => {
    const contentUri = await LegacyFileSystem.getContentUriAsync(localFileUri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1 | 268435456, // FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK
      type: 'application/vnd.android.package-archive',
    });
    setInstallerLaunched(true);
    setStatusMsg(
      'Installer opened! Tap "Update" / "Install" on the Android prompt (if asked once, turn on "Allow from this source").'
    );
  };

  const downloadAndInstallApkInApp = async (url: string) => {
    if (Platform.OS !== 'android') {
      await Linking.openURL(url);
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setApkProgress(0.03);

    try {
      // If we already downloaded the APK in this session, re-launch installer directly
      if (downloadedApkUri) {
        const info = await LegacyFileSystem.getInfoAsync(downloadedApkUri);
        if (info.exists) {
          setStatusMsg('Opening Android installer...');
          await launchAndroidApkInstaller(downloadedApkUri);
          setBusy(false);
          return;
        }
      }

      const baseDir = LegacyFileSystem.cacheDirectory || LegacyFileSystem.documentDirectory;
      if (!baseDir) {
        throw new Error('Local storage unavailable');
      }

      const destUri = `${baseDir}flipzo-update.apk`;
      await LegacyFileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => undefined);

      setStatusMsg('Downloading FlipZo update package...');
      const resumable = LegacyFileSystem.createDownloadResumable(
        url,
        destUri,
        {},
        (progress) => {
          if (progress.totalBytesExpectedToWrite > 0) {
            const ratio = Math.min(
              1,
              Math.max(0.02, progress.totalBytesWritten / progress.totalBytesExpectedToWrite)
            );
            setApkProgress(ratio);
            const mbDone = (progress.totalBytesWritten / (1024 * 1024)).toFixed(1);
            const mbTotal = (progress.totalBytesExpectedToWrite / (1024 * 1024)).toFixed(1);
            setStatusMsg(`Downloading FlipZo (${mbDone} MB / ${mbTotal} MB)...`);
          } else {
            const mbDone = (progress.totalBytesWritten / (1024 * 1024)).toFixed(1);
            setStatusMsg(`Downloading FlipZo (${mbDone} MB)...`);
          }
        }
      );

      const result = await resumable.downloadAsync();
      if (!result || result.status < 200 || result.status >= 300) {
        throw new Error(`Download returned HTTP ${result?.status ?? 'error'}`);
      }

      setApkProgress(1);
      setDownloadedApkUri(result.uri);
      setStatusMsg('Download complete! Launching FlipZo installer...');
      await launchAndroidApkInstaller(result.uri);
    } catch (e) {
      const detail = e instanceof Error && e.message ? ` (${e.message})` : '';
      setStatusMsg('');
      setErrorMsg(
        `In-app installer could not start${detail}. You can retry below or tap "Open in Chrome".`
      );
    } finally {
      setBusy(false);
    }
  };

  const openInBrowserFallback = async (url: string) => {
    setErrorMsg('');
    setStatusMsg('Opening download in Chrome...');
    try {
      await Linking.openURL(url);
    } catch {
      await Linking.openURL(DOWNLOAD_PAGE_URL).catch(() => undefined);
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
          : 'Downloading latest FlipZo features...'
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
          `In-app OTA download failed${detail}. Tap "Retry" or install the APK directly below.`
        );
      }
      return;
    }

    await downloadAndInstallApkInApp(updateInfo.apkUrl);
  };

  if (!updateInfo) return null;

  const otaPct =
    typeof downloadProgress === 'number' && downloadProgress > 0
      ? Math.min(100, Math.round(downloadProgress * 100))
      : 0;
  const activePct =
    updateInfo.kind === 'APK' ? Math.round(apkProgress * 100) : otaPct;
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
              name={installerLaunched ? 'checkmark-circle' : 'sparkles'}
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
              <Text style={[styles.statusText, { flex: 1 }]}>
                {statusMsg || 'Downloading update...'}
                {activePct > 0 ? ` ${activePct}%` : ''}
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

          {busy || isDownloading ? (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.max(10, activePct)}%` }]} />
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
                        : 'Update App Now'
                    : downloadedApkUri
                      ? 'Install Update Now'
                      : errorMsg
                        ? 'Retry In-App Update'
                        : 'Update App Now'}
                </Text>
              </>
            )}
          </Pressable>

          {installerLaunched || errorMsg ? (
            <View style={styles.fallbackRow}>
              <Pressable
                onPress={() => void openInBrowserFallback(targetApkUrl)}
                disabled={busy}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Open in Chrome</Text>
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
                setInstallerLaunched(false);
              }}
              style={styles.laterBtn}
            >
              <Text style={styles.laterText}>
                {installerLaunched ? 'Done / Close' : 'Remind Me Later'}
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
