import { badRequest } from '../errors.js';

export type Mime = 'image/png' | 'image/jpeg' | 'image/webp';

/** A data URL's image, checked by its first bytes as well as its declared type. */
export function decodeImage(dataUrl: string, maxBytes: number, what: string): { bytes: Buffer; mime: Mime } {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) throw badRequest(`${what} must be a PNG, JPEG or WebP image.`);
  const bytes = Buffer.from(m[2]!.replace(/\s/g, ''), 'base64');
  if (!bytes.length) throw badRequest(`${what} is empty.`);
  if (bytes.length > maxBytes) throw badRequest(`${what} must be at most ${Math.round(maxBytes / 1024)} KB.`);
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  const mime: Mime | null = png ? 'image/png' : jpeg ? 'image/jpeg' : webp ? 'image/webp' : null;
  if (!mime) throw badRequest(`${what} isn’t a valid PNG, JPEG or WebP image.`);
  return { bytes, mime };
}
