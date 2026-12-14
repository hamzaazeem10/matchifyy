const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

/**
 * An address an <img> can load. Uploaded pictures come from the API as "/api/media/<id>", which only works as it is when
 * the website and the API share an address. Anything that isn't a picture we know how to show gives undefined.
 */
export function mediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/api/media/')) return `${API_BASE_URL}${url.slice('/api'.length)}`;
  return /^(https:\/\/|data:image\/|blob:|\/images\/)/.test(url) ? url : undefined;
}

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** Photos straight from a phone are fine; anything bigger than this probably isn't a photo. */
export const MAX_PICKED_BYTES = 15 * 1024 * 1024;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That picture couldn’t be read. Try another one.'));
    reader.readAsDataURL(blob);
  });

/** Bytes of the picture inside a data URL. */
export const dataUrlBytes = (dataUrl: string) => Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

interface Shape {
  /** The longest side of the result, in pixels. */
  maxSide: number;
  /** Cut to a centred square (profile photos). */
  square?: boolean;
  /** What the server accepts. */
  maxBytes: number;
}

/**
 * Turns a picked file into a data URL small enough to upload. Phone photos are several megabytes, so it is redrawn at
 * the size it will be shown, which also removes hidden details such as where the photo was taken.
 */
export async function preparePicture(file: File, { maxSide, square = false, maxBytes }: Shape): Promise<string> {
  if (!PICTURE_TYPES.includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture.');
  if (file.size === 0) throw new Error('That file is empty. Try another one.');
  if (file.size > MAX_PICKED_BYTES) throw new Error('That picture is too large. Choose one under 15 MB.');

  if (typeof createImageBitmap !== 'function') {
    // No way to redraw it here, so it has to be small enough already.
    if (file.size > maxBytes) throw new Error(`Choose a picture under ${Math.round(maxBytes / 1024)} KB.`);
    return readAsDataUrl(file);
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That file isn’t a picture we can open. Try another one.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const source = square ? { x: (bitmap.width - side) / 2, y: (bitmap.height - side) / 2, w: side, h: side } : { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  const scale = Math.min(1, maxSide / Math.max(source.w, source.h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.w * scale));
  canvas.height = Math.max(1, Math.round(source.h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('That picture couldn’t be prepared. Try another browser.');
  // JPEG has no transparency: see-through parts become white instead of black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, source.x, source.y, source.w, source.h, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.88, 0.75, 0.6]) {
    const out = canvas.toDataURL('image/jpeg', quality);
    if (dataUrlBytes(out) <= maxBytes) return out;
  }
  throw new Error('That picture is still too large after shrinking it. Choose a simpler one.');
}
