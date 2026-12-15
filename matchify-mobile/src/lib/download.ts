import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { ApiError, OFFLINE, type Params } from '@/api/http';
import { session } from '@/auth/session';
import { API_URL } from './config';

const query = (params: Params) =>
  Object.entries(params)
    .filter((e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

/**
 * Downloads a file from the API as the signed-in person (e.g. a report as PDF or CSV) and opens the phone's share
 * sheet, so it can be saved to Files, sent on WhatsApp or opened. An expired sign-in is renewed once.
 */
export async function downloadAndShare(path: string, params: Params, fileName: string, mimeType: string): Promise<void> {
  const url = `${API_URL}${path}?${query(params)}`;
  const target = `${FileSystem.cacheDirectory}${fileName.replace(/[^\w.-]+/g, '_')}`;
  const get = (token: string | null) => FileSystem.downloadAsync(url, target, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Matchify-Client': 'mobile' } });
  let result;
  try {
    result = await get(session.accessToken());
    if (result.status === 401 && (await session.refresh()) === 'ok') result = await get(session.accessToken());
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  if (result.status !== 200) {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
    throw new ApiError(result.status, result.status === 401 ? 'Your session has ended. Please sign in again.' : 'The file couldn’t be made. Please try again.');
  }
  if (!(await Sharing.isAvailableAsync())) throw new ApiError(0, 'Sharing isn’t available on this phone.');
  await Sharing.shareAsync(result.uri, { mimeType, dialogTitle: fileName, UTI: mimeType });
}
