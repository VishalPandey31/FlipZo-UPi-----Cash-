import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Alert, Linking, Platform } from 'react-native';
import { API_BASE_URL } from '../config/env';
import { api, getAccessToken } from '../services/api';

let pdfLaunchInFlight = false;

function extractComplaintId(complaintIdOrUrl: string): string | null {
  const m = complaintIdOrUrl.match(/\/complaints\/([a-f0-9]{24})\/pdf/i);
  if (m?.[1]) return m[1];
  if (/^[a-f0-9]{24}$/i.test(complaintIdOrUrl.trim())) return complaintIdOrUrl.trim();
  return null;
}

async function openSignedPdfInBrowser(complaintIdOrUrl: string): Promise<boolean> {
  if (complaintIdOrUrl.includes('dl=')) {
    await Linking.openURL(complaintIdOrUrl);
    return true;
  }
  const cid = extractComplaintId(complaintIdOrUrl);
  if (!cid) return false;
  const res = await api.get(`/ai/complaints/${cid}/signed-link`);
  const signedUrl = res.data?.data?.signedUrl as string | undefined;
  if (!signedUrl) return false;
  await Linking.openURL(signedUrl);
  return true;
}

/**
 * Downloads a private FlipZo Fraud / Cyber-Cell Dossier PDF with Bearer auth
 * and opens it natively in the device PDF viewer (falling back to signed Chrome download
 * if Android IntentLauncher is still holding an open background PDF activity).
 */
export async function downloadAndOpenComplaintPdf(
  complaintIdOrUrl: string,
  complaintCode?: string
): Promise<void> {
  if (pdfLaunchInFlight) return;
  pdfLaunchInFlight = true;

  try {
    const token = await getAccessToken();
    const baseOrigin = API_BASE_URL.replace(/\/api\/?$/, '');
    const url = complaintIdOrUrl.startsWith('http')
      ? complaintIdOrUrl
      : complaintIdOrUrl.startsWith('/')
        ? `${baseOrigin}${complaintIdOrUrl}`
        : `${API_BASE_URL}/ai/complaints/${complaintIdOrUrl}/pdf`;

    const safeCode = (complaintCode || 'flipzo-complaint').replace(/[^A-Za-z0-9_-]/g, '_');

    if (Platform.OS !== 'android') {
      const openedSigned = await openSignedPdfInBrowser(complaintIdOrUrl).catch(() => false);
      if (!openedSigned) await Linking.openURL(url);
      return;
    }

    const baseDir = LegacyFileSystem.cacheDirectory || LegacyFileSystem.documentDirectory;
    if (!baseDir) {
      const openedSigned = await openSignedPdfInBrowser(complaintIdOrUrl).catch(() => false);
      if (!openedSigned) await Linking.openURL(url);
      return;
    }

    const destUri = `${baseDir}${safeCode}-${Date.now()}.pdf`;
    const dl = await LegacyFileSystem.downloadAsync(url, destUri, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        Accept: 'application/pdf',
      },
    });

    if (dl.status < 200 || dl.status >= 300) {
      const openedSigned = await openSignedPdfInBrowser(complaintIdOrUrl).catch(() => false);
      if (!openedSigned) {
        Alert.alert('PDF Download Failed', `Server returned status ${dl.status}. Please try again.`);
      }
      return;
    }

    const contentUri = await LegacyFileSystem.getContentUriAsync(dl.uri);
    try {
      // Do not hang forever waiting for external PDF viewer to be killed by user
      await Promise.race([
        IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: contentUri,
          flags: 1 | 268435456, // FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK
          type: 'application/pdf',
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 1200)),
      ]);
    } catch {
      const openedSigned = await openSignedPdfInBrowser(complaintIdOrUrl).catch(() => false);
      if (!openedSigned) {
        await Linking.openURL(contentUri).catch(() => {
          Alert.alert(
            'PDF Ready',
            'Saved temporarily. Please close any existing PDF viewer tab and tap Download again.'
          );
        });
      }
    }
  } finally {
    pdfLaunchInFlight = false;
  }
}
