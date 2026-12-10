import type { Queryable } from '../db.js';

/**
 * Is this player busy during the match's time? Checked against the database at the moment of joining, not when the
 * suggestion or invitation was made: an active place in another open match, or a live booking of their own that
 * overlaps (the match's own booking is the organizer's and never counts). The same rule the suggested-players list
 * uses to leave busy players out (ai/matching.ts), so a player can't be suggested, then join into a clash.
 *
 * Must run inside the joining transaction. It locks the player's row first (the same lock POST /api/bookings takes),
 * so one player's joins and bookings happen one at a time: two overlapping matches accepted at the same moment can't
 * both pass the check.
 */
export async function clashFor(
  db: Queryable,
  userId: string,
  m: { match_id: string; booking_id?: string | null; slot_date: string; start_time: string; end_time: string },
): Promise<{ kind: 'match' | 'booking'; title: string } | null> {
  await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [userId]);
  const { rows } = await db.query<{ kind: 'match' | 'booking'; title: string }>(
    `SELECT 'match' AS kind, mt.title
       FROM match_players mp JOIN matches mt ON mt.match_id = mp.match_id JOIN bookings b ON b.booking_id = mt.booking_id JOIN slots s ON s.slot_id = b.slot_id
      WHERE mp.user_id = $1 AND mp.player_status = 'Active' AND mt.match_status IN ('Open', 'Full') AND mt.match_id <> $2
        AND s.slot_date = $3 AND s.start_time < $5::time AND s.end_time > $4::time
     UNION ALL
     SELECT 'booking' AS kind, g.ground_name
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE b.user_id = $1 AND b.booking_status IN ('Pending', 'Confirmed') AND ($6::bigint IS NULL OR b.booking_id <> $6::bigint)
        AND s.slot_date = $3 AND s.start_time < $5::time AND s.end_time > $4::time
      LIMIT 1`,
    [userId, m.match_id, m.slot_date, m.start_time, m.end_time, m.booking_id ?? null],
  );
  return rows[0] ?? null;
}

export function clashMessage(c: { kind: 'match' | 'booking'; title: string }, who: 'you' | string): string {
  if (who === 'you') return c.kind === 'match' ? `You’re already playing in ${c.title} at that time.` : `You already have a booking at ${c.title} at that time.`;
  return c.kind === 'match' ? `${who} is already playing in another match at that time.` : `${who} already has a booking at that time.`;
}
