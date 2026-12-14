import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { deleteImage, imageUrl, storeImage } from '../media/images.js';
import { notifyAll } from '../notifications/bulk.js';
import { limiterStore } from '../rateLimitStore.js';
import { parseId } from '../venues/access.js';

/*
 * Advert posts (migration 024). Venue owners write them, an admin approves them, and players see the approved ones
 * between their two dates, always labelled as an advert. An admin's own post needs no approval.
 *
 *   pending    waiting for an admin                         -> approved, rejected, withdrawn
 *   approved   shown to players from starts_on to ends_on   -> withdrawn; editing it sends it back to pending
 *   rejected   the owner sees why and can edit and resend   -> pending, withdrawn
 *   withdrawn  taken down for good
 */

/** Adverts an owner can have waiting or running at once. */
export const MAX_OPEN_ADVERTS = 5;
export const MAX_ADVERT_DAYS = 60;
const MIN_REASON_LENGTH = 10;

interface AdvertRow {
  advert_id: string;
  author_id: string;
  author_name: string;
  ground_id: string | null;
  ground_name: string | null;
  city: string | null;
  title: string;
  body: string;
  image_id: string | null;
  link_url: string | null;
  starts_on: string;
  ends_on: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  reason: string | null;
  created_at: Date;
  running: boolean;
  ended: boolean;
}

/** Shown to players: approved, inside its dates, by someone whose account is active, about a venue players can see. */
const RUNNING = `a.status = 'approved' AND app_now()::date BETWEEN a.starts_on AND a.ends_on AND u.is_active
  AND (a.ground_id IS NULL OR (g.approval_status = 'approved' AND g.operating_status = 'active' AND g.is_active))`;

const SELECT = `
  SELECT a.advert_id, a.author_id, concat_ws(' ', u.first_name, u.last_name) AS author_name, a.ground_id, g.ground_name, g.city, a.title, a.body, a.image_id,
         a.link_url, a.starts_on::text AS starts_on, a.ends_on::text AS ends_on, a.status, a.reason, a.created_at,
         coalesce((${RUNNING}), false) AS running, a.ends_on < app_now()::date AS ended
    FROM adverts a JOIN users u ON u.user_id = a.author_id LEFT JOIN grounds g ON g.ground_id = a.ground_id`;

/** What players get: no author, status or dates. */
const toPublic = (r: AdvertRow) => ({
  id: r.advert_id,
  title: r.title,
  body: r.body,
  ...(r.image_id ? { imageUrl: imageUrl(r.image_id) } : {}),
  ...(r.ground_id ? { facilityId: r.ground_id, facilityName: r.ground_name } : {}),
  ...(r.link_url ? { linkUrl: r.link_url } : {}),
});

const toFull = (r: AdvertRow) => ({
  ...toPublic(r),
  authorId: r.author_id,
  authorName: r.author_name,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  status: r.status,
  ...(r.reason ? { reason: r.reason } : {}),
  running: r.running,
  ended: r.ended,
  createdAt: r.created_at.toISOString(),
});

async function loadFull(id: string, db: Queryable = pool) {
  const { rows } = await db.query<AdvertRow>(`${SELECT} WHERE a.advert_id = $1`, [id]);
  if (!rows[0]) throw notFound('That advert no longer exists.');
  return toFull(rows[0]);
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.').refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Enter a real date.');

const body = z
  .object({
    title: z.string().trim().min(5, 'Give the advert a title of at least 5 characters.').max(80, 'Keep the title under 80 characters.'),
    body: z.string().trim().min(15, 'Say a little more (at least 15 characters).').max(400, 'Keep the text under 400 characters.'),
    facilityId: z.union([z.string(), z.number()]).transform(String).nullable().optional(),
    linkUrl: z
      .string()
      .trim()
      .max(300, 'That link is too long.')
      .refine((v) => {
        if (v === '') return true;
        try {
          const u = new URL(v);
          return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password;
        } catch {
          return false;
        }
      }, 'Enter a full web address that starts with https://')
      .nullable()
      .optional(),
    startsOn: isoDate,
    endsOn: isoDate,
    /** A data URL to set a new picture, null to remove it, absent to keep the current one. */
    image: z.string().max(1_500_000, 'The picture must be at most 1024 KB.').nullable().optional(),
  })
  .strict();
type Body = z.infer<typeof body>;

/** Checks that need the database: the dates against today, and that the venue is the author's own and public. */
async function checkAdvert(b: Body, userId: string, role: string, db: Queryable, keepStart?: string) {
  const { rows } = await db.query<{ today: string; too_long: boolean }>(`SELECT app_now()::date::text AS today, $2::date > $1::date + ${MAX_ADVERT_DAYS - 1} AS too_long`, [b.startsOn, b.endsOn]);
  const { today, too_long } = rows[0]!;
  // An advert that already started keeps its start date when it's edited.
  if (b.startsOn < today && b.startsOn !== keepStart) throw badRequest('The first day can’t be in the past.', { startsOn: 'Choose today or later.' });
  if (b.endsOn < b.startsOn) throw badRequest('The last day must be on or after the first day.', { endsOn: 'Choose a later date.' });
  if (b.endsOn < today) throw badRequest('The last day can’t be in the past.', { endsOn: 'Choose today or later.' });
  if (too_long) throw badRequest(`An advert can run for at most ${MAX_ADVERT_DAYS} days.`, { endsOn: 'Choose an earlier date.' });
  if (role !== 'admin' && !b.facilityId) throw badRequest('Choose which of your facilities this is about.', { facilityId: 'Choose a facility.' });
  if (!b.facilityId) return;
  const { rows: ground } = await db.query<{ owner_id: string; approval_status: string }>('SELECT owner_id, approval_status FROM grounds WHERE ground_id = $1', [parseId(b.facilityId, 'Facility')]);
  if (!ground[0] || (role !== 'admin' && ground[0].owner_id !== userId)) throw notFound('Facility not found.');
  if (ground[0].approval_status !== 'approved') throw conflict('This facility is still waiting for approval, so it can’t be advertised yet.');
}

async function tellAdmins(db: Queryable, title: string, message: string) {
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT DISTINCT u.user_id FROM users u JOIN user_roles ur ON ur.user_id = u.user_id JOIN roles r ON r.role_id = ur.role_id WHERE u.is_active AND r.role_name ~* 'admin'`,
  );
  await notifyAll(rows.map((r) => r.user_id), { type: 'system', title, message, link: '/admin/adverts' }, db);
}

/** Adverts carry pictures up to 1 MB, so writes are limited per person. */
const writeLimiter = rateLimit({
  store: limiterStore('advert-writes'),
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => !config.RATE_LIMIT || req.method === 'GET',
  keyGenerator: (req) => `user:${req.auth?.userId ?? 'anonymous'}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many changes. Please wait a few minutes and try again.' });
  },
});

export const advertsRouter = Router();
advertsRouter.use(requireAuth, writeLimiter);

/** What to show players now; the order changes every day, so no advert is always first. */
advertsRouter.get('/active', async (_req, res) => {
  const { rows } = await pool.query<AdvertRow>(`${SELECT} WHERE ${RUNNING} ORDER BY md5(a.advert_id::text || app_now()::date::text) LIMIT 10`);
  res.json(rows.map(toPublic));
});

advertsRouter.get('/mine', requireRole('ground_owner', 'admin'), async (req, res) => {
  const { rows } = await pool.query<AdvertRow>(`${SELECT} WHERE a.author_id = $1 ORDER BY a.created_at DESC, a.advert_id DESC LIMIT 100`, [authOf(req).userId]);
  res.json(rows.map(toFull));
});

advertsRouter.post('/', requireRole('ground_owner', 'admin'), async (req, res) => {
  const { userId, role } = authOf(req);
  const b = body.parse(req.body);
  const id = await withTransaction(async (db) => {
    // One at a time per person, so the limit below can't be passed by two requests at once.
    await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [userId]);
    await checkAdvert(b, userId, role, db);
    if (role !== 'admin') {
      const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM adverts WHERE author_id = $1 AND status IN ('pending', 'approved') AND ends_on >= app_now()::date`, [userId]);
      if (rows[0]!.n >= MAX_OPEN_ADVERTS) throw new HttpError(422, `You can have ${MAX_OPEN_ADVERTS} adverts waiting or running at once. Withdraw one first.`);
    }
    const imageId = b.image ? await storeImage(userId, 'advert', b.image, db) : null;
    const { rows } = await db.query<{ advert_id: string }>(
      `INSERT INTO adverts (author_id, ground_id, title, body, image_id, link_url, starts_on, ends_on, status, decided_by, decided_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $9 = 'approved' THEN now() END) RETURNING advert_id`,
      [userId, b.facilityId || null, b.title, b.body, imageId, b.linkUrl || null, b.startsOn, b.endsOn, role === 'admin' ? 'approved' : 'pending', role === 'admin' ? userId : null],
    );
    if (role !== 'admin') await tellAdmins(db, 'Advert to review', `“${b.title}” is waiting for your approval.`);
    return rows[0]!.advert_id;
  });
  res.status(201).json(await loadFull(id));
});

async function lockOwn(db: Queryable, id: string, userId: string) {
  const { rows } = await db.query<{ author_id: string; status: AdvertRow['status']; image_id: string | null; starts_on: string }>(
    'SELECT author_id, status, image_id, starts_on::text AS starts_on FROM adverts WHERE advert_id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0] || rows[0].author_id !== userId) throw notFound('That advert no longer exists.');
  if (rows[0].status === 'withdrawn') throw conflict('This advert was withdrawn. Create a new one instead.');
  return rows[0];
}

/** Edit: an owner's advert goes back for approval, whatever it was. */
advertsRouter.put('/:id', requireRole('ground_owner', 'admin'), async (req, res) => {
  const { userId, role } = authOf(req);
  const id = parseId(req.params.id, 'Advert');
  const b = body.parse(req.body);
  await withTransaction(async (db) => {
    const current = await lockOwn(db, id, userId);
    await checkAdvert(b, userId, role, db, current.starts_on);
    const imageId = b.image === undefined ? current.image_id : b.image === null ? null : await storeImage(userId, 'advert', b.image, db);
    await db.query(
      `UPDATE adverts SET ground_id = $2, title = $3, body = $4, image_id = $5, link_url = $6, starts_on = $7, ends_on = $8, status = $9, reason = NULL,
              decided_by = $10, decided_at = CASE WHEN $9 = 'approved' THEN now() END, updated_at = now() WHERE advert_id = $1`,
      [id, b.facilityId || null, b.title, b.body, imageId, b.linkUrl || null, b.startsOn, b.endsOn, role === 'admin' ? 'approved' : 'pending', role === 'admin' ? userId : null],
    );
    if (imageId !== current.image_id) await deleteImage(current.image_id, db);
    if (role !== 'admin' && current.status !== 'pending') await tellAdmins(db, 'Advert to review', `“${b.title}” was changed and needs your approval again.`);
  });
  res.json(await loadFull(id));
});

advertsRouter.patch('/:id/withdraw', requireRole('ground_owner', 'admin'), async (req, res) => {
  const id = parseId(req.params.id, 'Advert');
  await withTransaction(async (db) => {
    await lockOwn(db, id, authOf(req).userId);
    await db.query(`UPDATE adverts SET status = 'withdrawn', updated_at = now() WHERE advert_id = $1`, [id]);
  });
  res.json(await loadFull(id));
});

// ------------------------------------------------------------------ admin review
export const adminAdvertsRouter = Router();
adminAdvertsRouter.use(requireAuth, requireRole('admin'));

adminAdvertsRouter.get('/', async (req, res) => {
  const { status } = z.object({ status: z.enum(['pending', 'running', 'all']).default('pending') }).parse(req.query);
  const [{ rows }, { rows: waiting }] = await Promise.all([
    pool.query<AdvertRow>(
      `${SELECT} WHERE ${status === 'pending' ? `a.status = 'pending'` : status === 'running' ? RUNNING : 'true'}
        ORDER BY (a.status = 'pending') DESC, CASE WHEN a.status = 'pending' THEN a.created_at END ASC, a.created_at DESC LIMIT 200`,
    ),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM adverts WHERE status = 'pending'`),
  ]);
  res.json({ data: rows.map(toFull), pendingCount: waiting[0]!.n });
});

const decision = z.object({ decision: z.enum(['approved', 'rejected'], { error: 'Choose approve or reject.' }), reason: z.string().max(500, 'Keep the reason under 500 characters.').default('') });

/** Approve or reject one that's waiting, or take down one that's running ("rejected", with the reason). */
adminAdvertsRouter.patch('/:id/review', async (req, res) => {
  const id = parseId(req.params.id, 'Advert');
  const d = decision.parse(req.body);
  const reason = d.reason.trim();
  if (d.decision === 'rejected' && reason.length < MIN_REASON_LENGTH) throw badRequest(`Tell the owner why (at least ${MIN_REASON_LENGTH} characters).`);
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ status: string; author_id: string; title: string; over: boolean }>('SELECT status, author_id, title, ends_on < app_now()::date AS over FROM adverts WHERE advert_id = $1 FOR UPDATE', [id]);
    const a = rows[0];
    if (!a) throw notFound('That advert no longer exists.');
    if (a.status === 'withdrawn') throw conflict('The owner withdrew this advert.');
    if (d.decision === 'approved' && a.status !== 'pending') throw conflict('This advert isn’t waiting for approval.');
    if (d.decision === 'approved' && a.over) throw conflict('This advert’s dates have passed. Reject it so the owner can choose new ones.');
    if (d.decision === 'rejected' && a.status === 'rejected') throw conflict('This advert was already rejected.');
    await db.query('UPDATE adverts SET status = $2, reason = $3, decided_by = $4, decided_at = now(), updated_at = now() WHERE advert_id = $1', [id, d.decision, d.decision === 'rejected' ? reason : null, authOf(req).userId]);
    await notifyAll(
      [a.author_id],
      d.decision === 'approved'
        ? { type: 'system', title: 'Advert approved', message: `“${a.title}” is approved. Players see it on the dates you chose.`, link: '/adverts' }
        : { type: 'system', title: a.status === 'approved' ? 'Advert taken down' : 'Advert not approved', message: `“${a.title}”: ${reason} Edit it to send it for approval again.`, link: '/adverts' },
      db,
    );
  });
  res.json(await loadFull(id));
});
