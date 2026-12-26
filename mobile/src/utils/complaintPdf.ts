import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Alert, Linking, Platform } from 'react-native';
import { API_BASE_URL } from '../config/env';
import { getAccessToken } from '../services/api';

/**
 * Downloads a private FlipZo Fraud / Cyber-Cell Dossier PDF with Bearer auth
 * and opens it natively in the device PDF viewer.
 */
export async function downloadAndOpenComplaintPdf(
  complaintIdOrUrl: string,
  complaintCode?: string
): Promise<void> {
  const token = await getAccessToken();
  const baseOrigin = API_BASE_URL.replace(/\/api\/?$/, '');
  const url = complaintIdOrUrl.startsWith('http')
    ? complaintIdOrUrl
    : complaintIdOrUrl.startsWith('/')
      ? `${baseOrigin}${complaintIdOrUrl}`
      : `${API_BASE_URL}/ai/complaints/${complaintIdOrUrl}/pdf`;

  const safeCode = (complaintCode || 'flipzo-complaint').replace(/[^A-Za-z0-9_-]/g, '_');

  if (Platform.OS !== 'android') {
    await Linking.openURL(url);
    return;
  }

  const baseDir = LegacyFileSystem.cacheDirectory || LegacyFileSystem.documentDirectory;
  if (!baseDir) {
    await Linking.openURL(url);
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
    Alert.alert('PDF Download Failed', `Server returned status ${dl.status}. Please try again.`);
    return;
  }

  const contentUri = await LegacyFileSystem.getContentUriAsync(dl.uri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    flags: 1 | 268435456, // FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK
    type: 'application/pdf',
  });
}
