import { Router } from 'express';
import { pool, type Queryable } from '../db.js';
import { notFound } from '../errors.js';
import { decodeImage } from './decode.js';

/*
 * Photos people upload (migration 024). They are shown to other people, so they are served at an address with a random
 * id and no sign-in header, which is what an <img> needs. A payment receipt or QR code is private and never goes here
 * (see payments/manual.ts).
 */

export const AVATAR_MAX_BYTES = 512 * 1024;
export const ADVERT_IMAGE_MAX_BYTES = 1024 * 1024;
/** Requests that carry one of these images; they get the larger JSON limit in app.ts. */
export const MEDIA_BODY_PATHS = ['/api/users/me/photo', '/api/adverts'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const imageUrl = (imageId: string) => `/api/media/${imageId}`;

/** A profile photo as other people may load it: ours, or the https address Google gave. Anything else is left out. */
export const photoUrl = (stored: string | null | undefined): string | undefined =>
  stored && (/^\/api\/media\/[0-9a-f-]{36}$/i.test(stored) || /^https:\/\//.test(stored)) ? stored : undefined;

/** Checks the picture (type, real contents, size) and stores it; returns its id. */
export async function storeImage(ownerId: string, kind: 'avatar' | 'advert', dataUrl: string, db: Queryable = pool): Promise<string> {
  const image = kind === 'avatar' ? decodeImage(dataUrl, AVATAR_MAX_BYTES, 'The photo') : decodeImage(dataUrl, ADVERT_IMAGE_MAX_BYTES, 'The picture');
  const { rows } = await db.query<{ image_id: string }>(
    'INSERT INTO media_images (owner_id, kind, bytes, mime) VALUES ($1, $2, $3, $4) RETURNING image_id',
    [ownerId, kind, image.bytes, image.mime],
  );
  return rows[0]!.image_id;
}

export async function deleteImage(imageId: string | null, db: Queryable = pool): Promise<void> {
  if (imageId) await db.query('DELETE FROM media_images WHERE image_id = $1', [imageId]);
}

export const mediaRouter = Router();

/** GET /media/:id — a picture never changes under the same id, so browsers may keep it. */
mediaRouter.get('/:id', async (req, res) => {
  const id = req.params.id;
  if (!UUID.test(id)) throw notFound('That picture no longer exists.');
  const { rows } = await pool.query<{ bytes: Buffer; mime: string }>('SELECT bytes, mime FROM media_images WHERE image_id = $1', [id]);
  if (!rows[0]) throw notFound('That picture no longer exists.');
  res.setHeader('Content-Type', rows[0].mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  // The website and the API may be on different addresses.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.send(rows[0].bytes);
});
