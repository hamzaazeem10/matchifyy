import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { refreshReliability } from '../people/reliability.js';
import { parseId } from '../venues/access.js';

interface ReviewRow {
  ground_review_id: string;
  first_name: string;
  last_name: string | null;
  rating: number;
  review_text: string | null;
  created_at: Date;
}

/** A facility's newest reviews, as its public page shows them. */
export async function groundReviews(groundId: string, db: Queryable = pool) {
  const { rows } = await db.query<ReviewRow>(
    `SELECT r.ground_review_id, u.first_name, u.last_name, r.rating, r.review_text, r.created_at
       FROM ground_reviews r JOIN users u ON u.user_id = r.user_id
      WHERE r.ground_id = $1 ORDER BY r.created_at DESC, r.ground_review_id DESC LIMIT 10`,
    [groundId],
  );
  return rows.map((r) => ({
    id: r.ground_review_id,
    playerName: [r.first_name, r.last_name].filter(Boolean).join(' '),
    rating: r.rating,
    comment: r.review_text ?? '',
    createdAt: r.created_at.toISOString(),
  }));
}

// ------------------------------------------------------------------ players review facilities
export const groundReviewsRouter = Router();

const reviewBody = z.object({
  rating: z.number({ error: 'Choose a rating from 1 to 5 stars.' }).int('Choose a rating from 1 to 5 stars.').min(1, 'Choose a rating from 1 to 5 stars.').max(5, 'Choose a rating from 1 to 5 stars.'),
  comment: z.string().trim().max(300, 'Keep your review under 300 characters.').default(''),
});

/**
 * POST /grounds/:id/reviews — one review per player per facility, only after a completed booking there.
 * Updates the facility's rating and tells the owner. Returns the facility's newest reviews.
 */
groundReviewsRouter.post('/:id/reviews', requireAuth, requireRole('player', 'team_captain'), async (req, res) => {
  const auth = authOf(req);
  const groundId = parseId(req.params.id, 'Facility');
  const body = reviewBody.parse(req.body);

  const list = await withTransaction(async (db) => {
    const { rows: ground } = await db.query<{ owner_id: string; ground_name: string }>(
      'SELECT owner_id, ground_name FROM grounds WHERE ground_id = $1 FOR UPDATE',
      [groundId],
    );
    if (!ground[0]) throw notFound('That facility no longer exists.');
    if (ground[0].owner_id === auth.userId) throw forbidden('You can’t review your own facility.');
    const { rowCount: already } = await db.query('SELECT 1 FROM ground_reviews WHERE ground_id = $1 AND user_id = $2', [groundId, auth.userId]);
    if (already) throw conflict('You’ve already reviewed this facility.');
    const { rows: played } = await db.query<{ booking_id: string }>(
      `SELECT b.booking_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
        WHERE c.ground_id = $1 AND b.user_id = $2 AND b.booking_status = 'Completed'
        ORDER BY s.slot_date DESC, s.start_time DESC LIMIT 1`,
      [groundId, auth.userId],
    );
    if (!played[0]) throw forbidden('You can review a facility after you’ve played there.');

    await db.query(
      'INSERT INTO ground_reviews (ground_id, user_id, booking_id, rating, review_text) VALUES ($1, $2, $3, $4, $5)',
      [groundId, auth.userId, played[0].booking_id, body.rating, body.comment || null],
    );
    await db.query('SELECT refresh_ground_rating($1)', [groundId]);
    const { rows: me } = await db.query<{ first_name: string; last_name: string | null }>('SELECT first_name, last_name FROM users WHERE user_id = $1', [auth.userId]);
    const name = [me[0]?.first_name, me[0]?.last_name].filter(Boolean).join(' ');
    await db.query("SELECT 1 FROM create_notification($1, 'system', $2, $3)", [
      ground[0].owner_id,
      'New review',
      `${name} gave ${ground[0].ground_name} ${body.rating} ${body.rating === 1 ? 'star' : 'stars'}.`,
    ]);
    return groundReviews(groundId, db);
  });
  res.status(201).json(list);
});

// ------------------------------------------------------------------ admin moderation
export const adminReviewsRouter = Router();
adminReviewsRouter.use(requireAuth, requireRole('admin'));

const listQuery = z.object({
  search: z.string().max(100).optional(),
  kind: z.enum(['facility', 'player', 'all']).optional(),
  maxRating: z.coerce.number().int().min(1).max(5).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(),
});

/** GET /admin/reviews — facility and player reviews together, newest first. */
adminReviewsRouter.get('/reviews', async (req, res) => {
  const q = listQuery.parse(req.query);
  const params: unknown[] = [];
  const where: string[] = [];
  if (q.kind && q.kind !== 'all') {
    params.push(q.kind);
    where.push(`kind = $${params.length}`);
  }
  if (q.maxRating) {
    params.push(q.maxRating);
    where.push(`rating <= $${params.length}`);
  }
  if (q.search?.trim()) {
    params.push(`%${q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    where.push(`concat_ws(' ', subject_name, reviewer_name, comment) ILIKE $${params.length}`);
  }
  const all = `
    SELECT 'facility' AS kind, r.ground_review_id AS id, g.ground_name AS subject_name,
           concat_ws(' ', u.first_name, u.last_name) AS reviewer_name, r.rating, r.review_text AS comment, r.created_at
      FROM ground_reviews r JOIN grounds g ON g.ground_id = r.ground_id JOIN users u ON u.user_id = r.user_id
    UNION ALL
    SELECT 'player', r.player_review_id, concat_ws(' ', p.first_name, p.last_name),
           concat_ws(' ', u.first_name, u.last_name), r.rating, r.review_text, r.created_at
      FROM player_reviews r JOIN users p ON p.user_id = r.reviewed_user_id JOIN users u ON u.user_id = r.reviewer_id`;
  const filtered = `SELECT * FROM (${all}) x ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const { rows: count } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${filtered}) y`, params);
  const total = count[0]!.n;
  const pageSize = q.pageSize ?? 10;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<{ kind: 'facility' | 'player'; id: string; subject_name: string; reviewer_name: string; rating: number; comment: string | null; created_at: Date }>(
    `${filtered} ORDER BY created_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      subjectName: r.subject_name,
      reviewerName: r.reviewer_name,
      rating: r.rating,
      ...(r.comment ? { comment: r.comment } : {}),
      createdAt: r.created_at.toISOString(),
    })),
    page,
    pageSize,
    total,
    totalPages,
  });
});

adminReviewsRouter.delete('/ground-reviews/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Review');
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ ground_id: string }>('DELETE FROM ground_reviews WHERE ground_review_id = $1 RETURNING ground_id', [id]);
    if (!rows[0]) throw notFound('That review no longer exists.');
    await db.query('SELECT refresh_ground_rating($1)', [rows[0].ground_id]);
  });
  res.json({ success: true });
});

adminReviewsRouter.delete('/player-reviews/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Review');
  await withTransaction(async (db) => {
    const { rows } = await db.query<{ reviewed_user_id: string }>('DELETE FROM player_reviews WHERE player_review_id = $1 RETURNING reviewed_user_id', [id]);
    if (!rows[0]) throw notFound('That review no longer exists.');
    await refreshReliability(rows[0].reviewed_user_id, db);
  });
  res.json({ success: true });
});
