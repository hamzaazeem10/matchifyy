import * as ImagePicker from 'expo-image-picker';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * One image from the system photo picker, as a data URL the API accepts (it checks the bytes again). Null when the
 * person backs out. Throws, with a message fit to show, when the image is the wrong type or too large.
 */
export async function pickImage(maxBytes: number): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7, allowsMultipleSelection: false });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  const mime = asset.mimeType ?? (asset.uri.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
  if (!TYPES.includes(mime)) throw new Error('Choose a PNG, JPEG or WebP image.');
  if (!asset.base64) throw new Error('That image couldn’t be read. Try another one.');
  const bytes = Math.floor((asset.base64.length * 3) / 4);
  if (bytes > maxBytes) throw new Error(`The image must be at most ${Math.round(maxBytes / 1024)} KB.`);
  return `data:${mime};base64,${asset.base64}`;
}

export const MAX_QR_BYTES = 512 * 1024;
export const MAX_RECEIPT_BYTES = 1024 * 1024;
