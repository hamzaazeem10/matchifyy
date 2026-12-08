import { pool, type Queryable } from '../db.js';
import { hhmm } from '../venues/access.js';
import { sportSlug } from '../sports.js';

/*
 * Slot suggestions (proposal 6.14):
 *  - Personalised: the days and hours a player usually plays (frequency analysis of their last 120 days), matched to open
 *    slots in the next week. Up to 3, before they search.
 *  - Alternatives ("dynamic booking suggestions"): when the slot a player wanted is gone, relax one constraint at a time —
 *    same facility at nearby times, then nearby facilities at the same time, then both — ranked by how close each is
 *    to the original (distance + time difference + price difference). Up to 3.
 */

/** Open slots a player could book right now (the same rules as booking itself). */
export const OPEN_SLOTS = `
  SELECT s.slot_id, s.slot_date::text AS slot_date, s.start_time::text AS start_time, s.end_time::text AS end_time, s.price::float AS price,
         extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
         c.court_id, c.court_name, sp.sport_name, g.ground_id, g.ground_name, g.city,
         g.latitude::float AS lat, g.longitude::float AS lng,
         (SELECT pr.name FROM pricing_rules pr WHERE pr.rule_id = s.pricing_rule_id) AS rule_name
    FROM slots s
    JOIN courts c ON c.court_id = s.court_id AND c.court_status = 'active'
    JOIN sports sp ON sp.sport_id = c.sport_id
    JOIN grounds g ON g.ground_id = c.ground_id AND g.approval_status = 'approved' AND g.operating_status = 'active'
    JOIN users o ON o.user_id = g.owner_id AND o.is_active
    LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
   WHERE s.status = 'Available'
     AND (s.slot_date + s.start_time) > app_now() + interval '30 minutes'
     AND s.slot_date <= app_now()::date + coalesce(obs.advance_booking_days, 30)`;

export interface OpenSlot {
  slot_id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  price: number;
  dow: number;
  hour: number;
  court_id: string;
  court_name: string;
  sport_name: string;
  ground_id: string;
  ground_name: string;
  city: string;
  lat: number | null;
  lng: number | null;
  rule_name: string | null;
}

export interface SlotSuggestion {
  slotId: string;
  facilityId: string;
  facilityName: string;
  area: string;
  courtId: string;
  courtName: string;
  sport: { id: string; name: string };
  date: string;
  startTime: string;
  endTime: string;
  price: number;
  pricingRule?: string;
  distanceKm?: number;
  reasons: string[];
}

const DAY = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

export function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(x)) * 10) / 10;
}

export function toSuggestion(s: OpenSlot, reasons: string[], origin?: { lat: number; lng: number } | null): SlotSuggestion {
  return {
    slotId: s.slot_id,
    facilityId: s.ground_id,
    facilityName: s.ground_name,
    area: s.city,
    courtId: s.court_id,
    courtName: s.court_name,
    sport: { id: sportSlug(s.sport_name), name: s.sport_name },
    date: s.slot_date,
    startTime: hhmm(s.start_time),
    endTime: hhmm(s.end_time),
    price: s.price,
    ...(s.rule_name ? { pricingRule: s.rule_name } : {}),
    ...(origin && s.lat !== null && s.lng !== null ? { distanceKm: km(origin, { lat: s.lat, lng: s.lng }) } : {}),
    reasons,
  };
}

export interface Habits {
  sessions: number;
  windows: { dow: number; hour: number; count: number }[];
  grounds: { groundId: string; count: number }[];
  sports: string[];
  typicalHourly: number | null;
  home: { lat: number; lng: number } | null;
}

/** How a player usually plays: their last 120 days of bookings and joined matches (cancelled ones don't count). */
export async function habitsOf(userId: string, db: Queryable = pool): Promise<Habits> {
  const { rows } = await db.query<{ dow: number; hour: number; ground_id: string; sport_name: string; hourly: number; lat: number | null; lng: number | null }>(
    `SELECT DISTINCT ON (s.slot_id) extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
            c.ground_id, sp.sport_name, (b.amount / greatest(extract(epoch FROM (s.end_time - s.start_time)) / 3600.0, 0.25))::float AS hourly,
            g.latitude::float AS lat, g.longitude::float AS lng
       FROM bookings b
       JOIN slots s ON s.slot_id = b.slot_id
       JOIN courts c ON c.court_id = s.court_id
       JOIN grounds g ON g.ground_id = c.ground_id
       JOIN sports sp ON sp.sport_id = c.sport_id
      WHERE b.booking_status NOT IN ('Cancelled', 'Rejected')
        AND s.slot_date BETWEEN app_now()::date - 120 AND app_now()::date + 14
        AND (b.user_id = $1 OR EXISTS (SELECT 1 FROM matches m JOIN match_players mp ON mp.match_id = m.match_id
                                        WHERE m.booking_id = b.booking_id AND mp.user_id = $1 AND mp.player_status = 'Active' AND m.match_status <> 'Cancelled'))
      ORDER BY s.slot_id`,
    [userId],
  );
  const { rows: prof } = await db.query<{ sports: string[]; lat: number | null; lng: number | null }>(
    `SELECT coalesce((SELECT array_agg(sp.sport_name) FROM player_sports ps JOIN sports sp ON sp.sport_id = ps.sport_id WHERE ps.user_id = u.user_id), '{}') AS sports,
            u.latitude::float AS lat, u.longitude::float AS lng
       FROM users u WHERE u.user_id = $1`,
    [userId],
  );
  const count = <K,>(keyOf: (r: (typeof rows)[number]) => K) => {
    const m = new Map<K, number>();
    rows.forEach((r) => m.set(keyOf(r), (m.get(keyOf(r)) ?? 0) + 1));
    return m;
  };
  const windows = [...count((r) => `${r.dow}|${r.hour}`).entries()]
    .map(([k, n]) => ({ dow: Number(k.split('|')[0]), hour: Number(k.split('|')[1]), count: n }))
    .sort((a, b) => b.count - a.count);
  const grounds = [...count((r) => r.ground_id).entries()].map(([groundId, n]) => ({ groundId, count: n })).sort((a, b) => b.count - a.count);
  const sports = [...new Set([...(prof[0]?.sports ?? []), ...[...count((r) => r.sport_name).entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s)])];
  const hourly = rows.map((r) => r.hourly).sort((a, b) => a - b);
  // Home: where the player said they are, else the facility they use most.
  const first = grounds[0];
  const top = first && rows.find((r) => r.ground_id === first.groundId && r.lat !== null);
  const home = prof[0]?.lat != null && prof[0]?.lng != null ? { lat: prof[0].lat, lng: prof[0].lng } : top ? { lat: top.lat!, lng: top.lng! } : null;
  return {
    sessions: rows.length,
    windows: windows.filter((w) => w.count >= 2 || rows.length <= 3).slice(0, 3),
    grounds: grounds.slice(0, 5),
    sports,
    typicalHourly: hourly.length ? (hourly[Math.floor(hourly.length / 2)] ?? null) : null,
    home,
  };
}

/** Up to `limit` open slots in the next week at the player's usual times. Empty for players without a pattern yet. */
export async function personalSuggestions(userId: string, origin: { lat: number; lng: number } | null, limit = 3, db: Queryable = pool): Promise<{ suggestions: SlotSuggestion[]; habits: Habits }> {
  const habits = await habitsOf(userId, db);
  if (!habits.windows.length) return { suggestions: [], habits };
  const where = origin ?? habits.home;
  const { rows } = await db.query<OpenSlot>(
    `${OPEN_SLOTS}
       AND s.slot_date <= app_now()::date + 7
       AND NOT EXISTS (SELECT 1 FROM bookings b2 JOIN slots s2 ON s2.slot_id = b2.slot_id
                        WHERE b2.user_id = $1 AND b2.booking_status NOT IN ('Cancelled', 'Rejected')
                          AND s2.slot_date = s.slot_date AND s2.start_time < s.end_time AND s.start_time < s2.end_time)
     ORDER BY s.slot_date, s.start_time
     LIMIT 2000`,
    [userId],
  );
  const usual = new Set(habits.grounds.map((g) => g.groundId));
  const sports = new Set(habits.sports.map((s) => s.toLowerCase()));
  const scored = rows
    .map((s) => {
      const best = habits.windows
        .map((w): number => (w.dow === s.dow ? (w.hour === s.hour ? 1 : Math.abs(w.hour - s.hour) === 1 ? 0.7 : 0) : w.hour === s.hour ? 0.35 : 0))
        .reduce((a, b) => Math.max(a, b), 0);
      if (best === 0) return null;
      if (sports.size && !sports.has(s.sport_name.toLowerCase())) return null;
      const d = where && s.lat !== null && s.lng !== null ? km(where, { lat: s.lat, lng: s.lng }) : null;
      const place = usual.has(s.ground_id) ? 0.35 : d !== null && d <= 5 ? 0.2 : d !== null && d <= 10 ? 0.1 : 0;
      const price = habits.typicalHourly ? Math.max(0, 1 - Math.abs(s.price - habits.typicalHourly) / habits.typicalHourly) * 0.15 : 0.05;
      const soon = 0.1 * (1 - Math.min(7, (Date.parse(s.slot_date) - Date.parse(rows[0]!.slot_date)) / 86_400_000) / 7);
      const reasons: string[] = [];
      const w = habits.windows.find((x) => x.dow === s.dow && Math.abs(x.hour - s.hour) <= 1);
      if (w) reasons.push(`You usually play ${DAY[w.dow]}s around ${hourLabel(w.hour)}`);
      else reasons.push(`You often play around ${hourLabel(s.hour)}`);
      if (usual.has(s.ground_id)) reasons.push('A place you play at');
      else if (d !== null && d <= 5) reasons.push(`${d} km away`);
      return { s, score: best + place + price + soon, reasons, d };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score);
  // Variety: no two suggestions at the same facility and time.
  const picked: typeof scored = [];
  for (const x of scored) {
    if (picked.some((p) => p.s.ground_id === x.s.ground_id && p.s.slot_date === x.s.slot_date && p.s.start_time === x.s.start_time)) continue;
    picked.push(x);
    if (picked.length === limit) break;
  }
  return { suggestions: picked.map((x) => toSuggestion(x.s, x.reasons, where)), habits };
}

/** Alternatives to a slot the player can't have: nearby times, nearby places, then both. */
export async function alternatives(slotId: string, origin: { lat: number; lng: number } | null, limit = 3, db: Queryable = pool): Promise<SlotSuggestion[]> {
  const { rows: want } = await db.query<OpenSlot>(
    `SELECT s.slot_id, s.slot_date::text AS slot_date, s.start_time::text AS start_time, s.end_time::text AS end_time, s.price::float AS price,
            extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
            c.court_id, c.court_name, sp.sport_name, g.ground_id, g.ground_name, g.city, g.latitude::float AS lat, g.longitude::float AS lng, NULL AS rule_name
       FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE s.slot_id = $1`,
    [slotId],
  );
  const w = want[0];
  if (!w) return [];
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const { rows } = await db.query<OpenSlot>(
    `${OPEN_SLOTS}
       AND s.slot_id <> $1
       AND s.slot_date = $2::date
       AND sp.sport_name = $3
     ORDER BY s.start_time
     LIMIT 500`,
    [slotId, w.slot_date, w.sport_name],
  );
  const here = w.lat !== null && w.lng !== null ? { lat: w.lat, lng: w.lng } : null;
  const candidates = rows
    .map((s) => {
      const sameGround = s.ground_id === w.ground_id;
      const timeDiff = Math.abs(minutes(s.start_time) - minutes(w.start_time)) / 60; // hours
      const d = sameGround ? 0 : here && s.lat !== null && s.lng !== null ? km(here, { lat: s.lat, lng: s.lng }) : null;
      if (!sameGround && (d === null || d > 10)) return null;
      if (timeDiff > 3) return null;
      // Constraint relaxation, in order: 1) same place, other time; 2) other place, same time; 3) both.
      const step = sameGround ? 1 : timeDiff <= 0.5 ? 2 : 3;
      const priceDiff = Math.abs(s.price - w.price) / Math.max(w.price, 1);
      const distance = step * 10 + timeDiff * 2 + (d ?? 0) * 0.5 + priceDiff * 3;
      const reasons = [
        step === 1 ? `Same place, ${timeDiff <= 0.5 ? 'same time' : `${Math.round(timeDiff * 10) / 10} h ${minutes(s.start_time) < minutes(w.start_time) ? 'earlier' : 'later'}`}` : step === 2 ? `Same time, ${d} km away` : `${d} km away, ${Math.round(timeDiff * 10) / 10} h ${minutes(s.start_time) < minutes(w.start_time) ? 'earlier' : 'later'}`,
      ];
      if (s.price < w.price) reasons.push('Cheaper');
      return { s, distance, reasons };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.distance - b.distance);
  const picked: typeof candidates = [];
  for (const c of candidates) {
    if (picked.some((p) => p.s.ground_id === c.s.ground_id && p.s.start_time === c.s.start_time)) continue;
    picked.push(c);
    if (picked.length === limit) break;
  }
  return picked.map((c) => toSuggestion(c.s, c.reasons, origin ?? here));
}
