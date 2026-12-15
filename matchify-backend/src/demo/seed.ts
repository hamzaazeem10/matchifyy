/**
 * The demo data (used by `npm run seed:demo` and, on Render, by DEMO_SEED at start-up: see demo/onStart.ts).
 *
 * Fills the database with demo data for presentations: owners, players and captains, four approved venues in
 * Islamabad and Rawalpindi with courts and slots, past bookings with payments and reviews, upcoming bookings, teams,
 * open matches, a finished match with player reviews, a tournament, wallet top-ups and notifications.
 *
 *   DEMO_PASSWORD='...' npm run seed:demo            add the demo data (replaces an earlier demo seed)
 *   npm run seed:demo -- --remove                    take the demo data out again
 *   (built version: node dist/cli/seed-demo.js)
 *
 * Every demo account uses the reserved domain @matchify.example, so no real email is ever sent to them, and the
 * script only ever touches rows that belong to those accounts or their venues. It runs in one transaction: it
 * either adds everything or changes nothing. DEMO_PASSWORD (8+ characters, upper and lower case, a number) is the
 * password of every demo account; it is never printed.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { hashPassword, passwordProblem } from '../auth/passwords.js';

export const DEMO_DOMAIN = 'matchify.example';
const ROLE = { player: 1, captain: 2, owner: 3 } as const;
const SPORT = { futsal: 1, cricket: 2, padel: 3, basketball: 4, badminton: 5, tableTennis: 6 } as const;

type Person = { key: string; first: string; last: string; roles: number[]; skill: string; sports: number[]; lat: number; lng: number; bio?: string };

const people: Person[] = [
  { key: 'kamran.owner', first: 'Kamran', last: 'Raza', roles: [ROLE.owner], skill: 'Advanced', sports: [], lat: 33.7215, lng: 73.0433, bio: 'Runs Kickoff Futsal Arena and Galaxy Sports Complex.' },
  { key: 'sana.owner', first: 'Sana', last: 'Malik', roles: [ROLE.owner], skill: 'Intermediate', sports: [], lat: 33.53, lng: 73.159, bio: 'Owner of Smash Point and the Pindi Indoor Cricket Dome.' },
  { key: 'bilal.captain', first: 'Bilal', last: 'Ahmed', roles: [ROLE.player, ROLE.captain], skill: 'Advanced', sports: [SPORT.futsal, SPORT.cricket], lat: 33.7077, lng: 73.0498, bio: 'Captain of Islamabad Strikers. Futsal every weekend.' },
  { key: 'hamza.captain', first: 'Hamza', last: 'Tariq', roles: [ROLE.player, ROLE.captain], skill: 'Expert', sports: [SPORT.futsal], lat: 33.6007, lng: 73.0679, bio: 'Pindi Panthers captain, playmaker.' },
  { key: 'usman.captain', first: 'Usman', last: 'Ghani', roles: [ROLE.player, ROLE.captain], skill: 'Advanced', sports: [SPORT.badminton, SPORT.padel], lat: 33.6844, lng: 73.0479, bio: 'Capital Smashers captain. Doubles specialist.' },
  { key: 'ahmed.player', first: 'Ahmed', last: 'Khan', roles: [ROLE.player], skill: 'Intermediate', sports: [SPORT.futsal, SPORT.cricket], lat: 33.6938, lng: 73.0652 },
  { key: 'ali.player', first: 'Ali', last: 'Hassan', roles: [ROLE.player], skill: 'Advanced', sports: [SPORT.futsal, SPORT.basketball], lat: 33.6683, lng: 73.0732 },
  { key: 'ayesha.player', first: 'Ayesha', last: 'Siddiqui', roles: [ROLE.player], skill: 'Intermediate', sports: [SPORT.badminton, SPORT.padel], lat: 33.7104, lng: 73.0551 },
  { key: 'danish.player', first: 'Danish', last: 'Iqbal', roles: [ROLE.player], skill: 'Beginner', sports: [SPORT.futsal, SPORT.tableTennis], lat: 33.6519, lng: 73.0272 },
  { key: 'fatima.player', first: 'Fatima', last: 'Noor', roles: [ROLE.player], skill: 'Advanced', sports: [SPORT.badminton, SPORT.tableTennis], lat: 33.7294, lng: 73.0931 },
  { key: 'hira.player', first: 'Hira', last: 'Javed', roles: [ROLE.player], skill: 'Intermediate', sports: [SPORT.padel, SPORT.badminton], lat: 33.5651, lng: 73.0169 },
  { key: 'maryam.player', first: 'Maryam', last: 'Aslam', roles: [ROLE.player], skill: 'Beginner', sports: [SPORT.badminton], lat: 33.6995, lng: 73.0363 },
  { key: 'omar.player', first: 'Omar', last: 'Farooq', roles: [ROLE.player], skill: 'Intermediate', sports: [SPORT.futsal, SPORT.cricket], lat: 33.6253, lng: 73.0711 },
  { key: 'saad.player', first: 'Saad', last: 'Qureshi', roles: [ROLE.player], skill: 'Advanced', sports: [SPORT.futsal, SPORT.basketball], lat: 33.6641, lng: 72.9978 },
  { key: 'zain.player', first: 'Zain', last: 'Abbas', roles: [ROLE.player], skill: 'Intermediate', sports: [SPORT.futsal, SPORT.cricket], lat: 33.5973, lng: 73.0479 },
];

type Venue = {
  name: string; owner: string; address: string; city: string; lat: number; lng: number; phone: string; description: string;
  amenities: string[]; lighting: 'none' | 'partial' | 'full'; parking: number | null;
  courts: { name: string; sport: number; price: number; capacity: number; type: string; indoor: boolean }[];
};

const venues: Venue[] = [
  {
    name: 'Kickoff Futsal Arena', owner: 'kamran.owner', address: 'Plot 12, Jinnah Avenue, Blue Area', city: 'Islamabad', lat: 33.7215, lng: 73.0433,
    phone: '+92 300 5550101', description: 'Two FIFA-size indoor futsal pitches with fresh turf, floodlights and a café overlooking the courts.',
    amenities: ['Floodlights', 'Parking', 'Changing rooms', 'Showers', 'Washrooms', 'Drinking water', 'Cafeteria', 'Spectator seating'], lighting: 'full', parking: 40,
    courts: [
      { name: 'Futsal Pitch A', sport: SPORT.futsal, price: 3500, capacity: 10, type: 'Artificial turf', indoor: true },
      { name: 'Futsal Pitch B', sport: SPORT.futsal, price: 3000, capacity: 10, type: 'Artificial turf', indoor: true },
    ],
  },
  {
    name: 'Smash Point Padel & Badminton', owner: 'sana.owner', address: 'Sector F, DHA Phase 2', city: 'Islamabad', lat: 33.53, lng: 73.159,
    phone: '+92 321 5550202', description: 'Glass-walled padel courts and an air-conditioned badminton hall. Rackets available to rent.',
    amenities: ['Air conditioning', 'Parking', 'Changing rooms', 'Washrooms', 'Equipment rental', 'Lockers', 'Wi-Fi'], lighting: 'full', parking: 25,
    courts: [
      { name: 'Padel Court 1', sport: SPORT.padel, price: 4000, capacity: 4, type: 'Panoramic glass', indoor: true },
      { name: 'Padel Court 2', sport: SPORT.padel, price: 4000, capacity: 4, type: 'Panoramic glass', indoor: true },
      { name: 'Badminton Court 1', sport: SPORT.badminton, price: 1200, capacity: 4, type: 'Wooden', indoor: true },
    ],
  },
  {
    name: 'Pindi Indoor Cricket Dome', owner: 'sana.owner', address: 'Haider Road, Saddar', city: 'Rawalpindi', lat: 33.5973, lng: 73.0479,
    phone: '+92 333 5550303', description: 'Indoor cricket nets with bowling machines, plus table tennis for warm-ups.',
    amenities: ['Floodlights', 'Washrooms', 'Drinking water', 'Equipment rental', 'Prayer area', 'First aid'], lighting: 'full', parking: null,
    courts: [
      { name: 'Indoor Cricket Net 1', sport: SPORT.cricket, price: 2500, capacity: 12, type: 'Synthetic pitch', indoor: true },
      { name: 'Table Tennis Table 1', sport: SPORT.tableTennis, price: 800, capacity: 4, type: 'Competition table', indoor: true },
    ],
  },
  {
    name: 'Galaxy Sports Complex', owner: 'kamran.owner', address: 'G-11 Markaz, Main Double Road', city: 'Islamabad', lat: 33.6683, lng: 72.9978,
    phone: '+92 345 5550404', description: 'Full-size basketball court and a 5-a-side futsal pitch, open late every night.',
    amenities: ['Floodlights', 'Parking', 'Washrooms', 'Drinking water', 'Spectator seating', 'Cafeteria'], lighting: 'partial', parking: 15,
    courts: [
      { name: 'Basketball Court', sport: SPORT.basketball, price: 3000, capacity: 10, type: 'Hardwood', indoor: true },
      { name: '5-a-side Futsal', sport: SPORT.futsal, price: 3200, capacity: 10, type: 'Artificial turf', indoor: false },
    ],
  },
];

const reviewTexts: [number, string][] = [
  [5, 'Excellent turf and lighting. Booking took seconds and the court was ready on time.'],
  [5, 'Best indoor facility in the city. Clean changing rooms and friendly staff.'],
  [4, 'Great courts, parking gets busy on weekends but worth it.'],
  [4, 'Good value for the price. Would love a few more evening slots.'],
  [5, 'Our team plays here every week. Never had a single issue.'],
  [3, 'Decent place, the AC could be stronger in summer.'],
  [4, 'Smooth booking, court was in good condition. Café is a nice bonus.'],
  [5, 'Top quality equipment and very well maintained.'],
];

const playerReviewTexts = ['Great teammate, always on time.', 'Strong player and fair play throughout.', 'Fun to play with, good passing.', 'Reliable and friendly.'];

const demoUsers = `SELECT user_id FROM users WHERE lower(email) LIKE '%@${DEMO_DOMAIN}'`;
const demoGrounds = `SELECT ground_id FROM grounds WHERE owner_id IN (${demoUsers})`;
const demoSlots = `SELECT s.slot_id FROM slots s JOIN courts c ON c.court_id = s.court_id WHERE c.ground_id IN (${demoGrounds})`;
const demoBookings = `SELECT booking_id FROM bookings WHERE user_id IN (${demoUsers}) OR slot_id IN (${demoSlots})`;
const demoMatches = `SELECT match_id FROM matches WHERE creator_id IN (${demoUsers}) OR booking_id IN (${demoBookings})`;
const demoTeams = `SELECT team_id FROM teams WHERE captain_id IN (${demoUsers})`;

/** Takes out everything an earlier demo seed added (in an order the foreign keys allow). */
export async function removeDemo(db: PoolClient): Promise<void> {
  const steps = [
    `DELETE FROM player_reviews WHERE match_id IN (${demoMatches}) OR reviewer_id IN (${demoUsers}) OR reviewed_user_id IN (${demoUsers})`,
    `DELETE FROM join_requests WHERE match_id IN (${demoMatches}) OR user_id IN (${demoUsers})`,
    `DELETE FROM match_players WHERE match_id IN (${demoMatches}) OR user_id IN (${demoUsers})`,
    `DELETE FROM penalty_log WHERE match_id IN (${demoMatches}) OR booking_id IN (${demoBookings}) OR user_id IN (${demoUsers})`,
    `DELETE FROM matches WHERE match_id IN (${demoMatches})`,
    `DELETE FROM ground_reviews WHERE booking_id IN (${demoBookings}) OR user_id IN (${demoUsers}) OR ground_id IN (${demoGrounds})`,
    `DELETE FROM payment_events WHERE payment_id IN (SELECT payment_id FROM payments WHERE booking_id IN (${demoBookings}) OR user_id IN (${demoUsers}))`,
    `DELETE FROM payments WHERE booking_id IN (${demoBookings}) OR user_id IN (${demoUsers})`,
    `DELETE FROM notifications WHERE user_id IN (${demoUsers}) OR related_booking_id IN (${demoBookings})`,
    `DELETE FROM wallet_transactions WHERE user_id IN (${demoUsers}) OR related_booking_id IN (${demoBookings})`,
    `DELETE FROM support_tickets WHERE user_id IN (${demoUsers}) OR booking_id IN (${demoBookings})`,
    `DELETE FROM bookings WHERE booking_id IN (${demoBookings})`,
    `DELETE FROM tournaments WHERE organizer_id IN (${demoUsers}) OR ground_id IN (${demoGrounds})`,
    `DELETE FROM teams WHERE team_id IN (${demoTeams})`,
    `DELETE FROM grounds WHERE ground_id IN (${demoGrounds})`,
    `DELETE FROM users WHERE user_id IN (${demoUsers})`,
  ];
  for (const sql of steps) await db.query(sql);
}

export async function seed(db: PoolClient, passwordHash: string): Promise<Record<string, number>> {
  await db.query('SELECT setseed(0.4242)'); // the same "random" data on every run
  const ids: Record<string, string> = {};

  for (const p of people) {
    const { rows } = await db.query<{ user_id: string }>(
      `INSERT INTO users (first_name, last_name, email, password_hash, skill_level, latitude, longitude, email_verified, bio, reliability_score, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, CURRENT_TIMESTAMP - make_interval(days => $10)) RETURNING user_id`,
      [p.first, p.last, `${p.key}@${DEMO_DOMAIN}`, passwordHash, p.skill, p.lat, p.lng, p.bio ?? null, 82 + Math.round(Math.random() * 18), 60 + Math.round(Math.random() * 60)],
    );
    ids[p.key] = rows[0]!.user_id;
    for (const r of p.roles) await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [ids[p.key], r]);
    for (const s of p.sports) await db.query('INSERT INTO player_sports (user_id, sport_id, skill_level) VALUES ($1, $2, $3)', [ids[p.key], s, p.skill]);
  }

  const courtIds: { id: string; venue: number; sport: number; capacity: number }[] = [];
  const groundIds: string[] = [];
  for (const [vi, v] of venues.entries()) {
    const { rows } = await db.query<{ ground_id: string }>(
      `INSERT INTO grounds (owner_id, ground_name, description, address, city, latitude, longitude, contact_phone, contact_email,
                            approval_status, approval_decided_at, amenities, lighting, parking_available, parking_spaces)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'approved', now() - interval '50 days', $10, $11, $12, $13) RETURNING ground_id`,
      [ids[v.owner], v.name, v.description, v.address, v.city, v.lat, v.lng, v.phone, `${v.owner}@${DEMO_DOMAIN}`, v.amenities, v.lighting, v.parking !== null, v.parking],
    );
    const gid = rows[0]!.ground_id;
    groundIds.push(gid);
    for (const sport of new Set(v.courts.map((c) => c.sport))) await db.query('INSERT INTO ground_sports (ground_id, sport_id) VALUES ($1, $2)', [gid, sport]);
    for (const c of v.courts) {
      const r = await db.query<{ court_id: string }>(
        `INSERT INTO courts (ground_id, sport_id, court_name, capacity, price_per_hour, court_type, is_indoor) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING court_id`,
        [gid, c.sport, c.name, c.capacity, c.price, c.type, c.indoor],
      );
      courtIds.push({ id: r.rows[0]!.court_id, venue: vi, sport: c.sport, capacity: c.capacity });
      // Hourly slots from 4 pm to 11 pm, 45 days back and 21 days ahead. Prime time (7-10 pm) costs 15% more.
      await db.query(
        `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, base_price)
         SELECT $1, d::date, make_time(h, 0, 0), make_time(h + 1, 0, 0),
                CASE WHEN h BETWEEN 19 AND 21 THEN round($2 * 1.15) ELSE $2 END, $2
         FROM generate_series(app_now()::date - 45, app_now()::date + 21, interval '1 day') d, generate_series(16, 22) h`,
        [r.rows[0]!.court_id, c.price],
      );
    }
  }

  const players = people.filter((p) => !p.roles.includes(ROLE.owner)).map((p) => ids[p.key]!);
  const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;

  // Past bookings: completed and paid (a few cancelled), spread over the last 45 days, busier in the evenings.
  const past = await db.query<{ slot_id: string; price: number; court_id: string; slot_date: string }>(
    `SELECT s.slot_id, s.price, s.court_id, s.slot_date::text FROM slots s
     WHERE s.court_id = ANY($1) AND s.slot_date < app_now()::date AND random() < CASE WHEN s.start_time >= '19:00' THEN 0.3 ELSE 0.08 END
     ORDER BY s.slot_date, s.start_time`,
    [courtIds.map((c) => c.id)],
  );
  const completed: { booking: string; user: string; court: string }[] = [];
  for (const s of past.rows) {
    const user = pick(players);
    const cancelled = Math.random() < 0.08;
    const { rows } = await db.query<{ booking_id: string }>(
      `INSERT INTO bookings (user_id, slot_id, booking_status, amount, booked_at, confirmed_at, completed_at, payment_status, cancelled_at, cancellation_reason, cancelled_by)
       VALUES ($1, $2, $3::text, $4, $5::date - interval '3 days', $5::date - interval '2 days', CASE WHEN $3::text = 'Completed' THEN $5::date + interval '23 hours' END,
               $6, CASE WHEN $3::text = 'Cancelled' THEN $5::date - interval '1 day' END, CASE WHEN $3::text = 'Cancelled' THEN 'Plans changed' END,
               CASE WHEN $3::text = 'Cancelled' THEN 'player' END)
       RETURNING booking_id`,
      [user, s.slot_id, cancelled ? 'Cancelled' : 'Completed', s.price, s.slot_date, cancelled ? 'Unpaid' : 'Paid'],
    );
    if (cancelled) continue;
    const method = pick(['Cash', 'Cash', 'Bank Transfer']);
    await db.query(
      `INSERT INTO payments (booking_id, user_id, amount, payment_method, payment_status, paid_at, transaction_reference)
       VALUES ($1, $2, $3, $4, 'Paid', $5::date + interval '17 hours', $6)`,
      [rows[0]!.booking_id, user, s.price, method, s.slot_date, `DEMO-${rows[0]!.booking_id}`],
    );
    completed.push({ booking: rows[0]!.booking_id, user, court: s.court_id });
  }

  // Reviews: one per player per venue, from a completed booking there.
  const reviewed = new Set<string>();
  let reviews = 0;
  for (const b of completed) {
    const venue = courtIds.find((c) => c.id === b.court)!.venue;
    const k = `${venue}:${b.user}`;
    if (reviewed.has(k) || Math.random() < 0.35) continue;
    reviewed.add(k);
    const [rating, text] = pick(reviewTexts);
    await db.query(
      `INSERT INTO ground_reviews (ground_id, user_id, booking_id, rating, review_text) VALUES ($1, $2, $3, $4, $5)`,
      [groundIds[venue], b.user, b.booking, rating, text],
    );
    reviews++;
  }
  await db.query(
    `UPDATE grounds g SET rating = coalesce(r.avg, 0), total_reviews = coalesce(r.n, 0)
     FROM (SELECT ground_id, round(avg(rating), 2) avg, count(*) n FROM ground_reviews GROUP BY ground_id) r
     WHERE g.ground_id = r.ground_id AND g.ground_id = ANY($1)`,
    [groundIds],
  );

  // Upcoming bookings in the next 10 days: mostly confirmed, a few waiting for the owner.
  const future = await db.query<{ slot_id: string; price: number; court_id: string; slot_date: string; start_time: string }>(
    `SELECT s.slot_id, s.price, s.court_id, s.slot_date::text, s.start_time::text FROM slots s
     WHERE s.court_id = ANY($1) AND s.slot_date > app_now()::date AND s.slot_date <= app_now()::date + 10
       AND s.start_time >= '18:00' AND random() < 0.12
     ORDER BY s.slot_date, s.start_time`,
    [courtIds.map((c) => c.id)],
  );
  const upcoming: { booking: string; user: string; court: string; date: string; time: string }[] = [];
  for (const [i, s] of future.rows.entries()) {
    const user = i < 6 ? players[i % 3]! : pick(players); // captains get the first few, for the demo
    const pending = Math.random() < 0.2;
    const { rows } = await db.query<{ booking_id: string }>(
      `INSERT INTO bookings (user_id, slot_id, booking_status, amount, booked_at, confirmed_at, payment_status)
       VALUES ($1, $2, $3::text, $4, CURRENT_TIMESTAMP - interval '1 day', CASE WHEN $3::text = 'Confirmed' THEN now() - interval '20 hours' END, 'Unpaid')
       RETURNING booking_id`,
      [user, s.slot_id, pending ? 'Pending' : 'Confirmed', s.price],
    );
    if (!pending) upcoming.push({ booking: rows[0]!.booking_id, user, court: s.court_id, date: s.slot_date, time: s.start_time });
  }

  // Teams.
  const teamDefs = [
    { name: 'Islamabad Strikers', captain: 'bilal.captain', sport: SPORT.futsal, members: ['ahmed.player', 'omar.player', 'zain.player', 'danish.player'], about: 'Weekend futsal squad from the capital. New players welcome.' },
    { name: 'Pindi Panthers', captain: 'hamza.captain', sport: SPORT.futsal, members: ['ali.player', 'saad.player', 'zain.player'], about: 'Fast, technical futsal from Rawalpindi.' },
    { name: 'Capital Smashers', captain: 'usman.captain', sport: SPORT.badminton, members: ['ayesha.player', 'fatima.player', 'hira.player', 'maryam.player'], about: 'Badminton doubles team. Training Tuesdays and Thursdays.' },
  ];
  const teamIds: string[] = [];
  for (const t of teamDefs) {
    const { rows } = await db.query<{ team_id: string }>(
      `INSERT INTO teams (team_name, captain_id, sport_id, description, created_at) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP - interval '30 days') RETURNING team_id`,
      [t.name, ids[t.captain], t.sport, t.about],
    );
    teamIds.push(rows[0]!.team_id);
    await db.query(`INSERT INTO team_members (team_id, user_id, member_role) VALUES ($1, $2, 'Captain')`, [rows[0]!.team_id, ids[t.captain]]);
    for (const m of t.members) await db.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)`, [rows[0]!.team_id, ids[m]]);
  }

  // Open matches on upcoming bookings, with some players already in.
  let matches = 0;
  const sportName: Record<number, string> = { 1: 'Futsal', 2: 'Cricket', 3: 'Padel', 4: 'Basketball', 5: 'Badminton', 6: 'Table Tennis' };
  for (const u of upcoming.slice(0, 6)) {
    const court = courtIds.find((c) => c.id === u.court)!;
    const max = Math.min(court.capacity, court.sport === SPORT.cricket ? 12 : court.capacity);
    const skill = pick(['Beginner', 'Intermediate', 'Intermediate', 'Advanced']);
    const { rows } = await db.query<{ match_id: string }>(
      `INSERT INTO matches (booking_id, creator_id, title, description, max_players, min_players, skill_level, visibility)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Public') RETURNING match_id`,
      [u.booking, u.user, `${sportName[court.sport]} at ${venues[court.venue]!.name}`, `Friendly ${sportName[court.sport]!.toLowerCase()} game, ${skill.toLowerCase()} level. Bring water and good vibes.`,
       max, Math.max(2, Math.floor(max / 2)), skill],
    );
    await db.query(`INSERT INTO match_players (match_id, user_id, is_captain) VALUES ($1, $2, true)`, [rows[0]!.match_id, u.user]);
    const others = players.filter((p) => p !== u.user).sort(() => Math.random() - 0.5).slice(0, Math.max(1, Math.floor(max / 2) - 1));
    for (const p of others) await db.query(`INSERT INTO match_players (match_id, user_id) VALUES ($1, $2)`, [rows[0]!.match_id, p]);
    matches++;
  }

  // A finished futsal match with balanced teams and player reviews.
  const lastFutsal = [...completed].reverse().find((b) => courtIds.find((c) => c.id === b.court)!.sport === SPORT.futsal);
  if (lastFutsal) {
    const { rows } = await db.query<{ match_id: string }>(
      `INSERT INTO matches (booking_id, creator_id, title, description, max_players, min_players, skill_level, visibility, teams_saved_at, teams_saved_by)
       VALUES ($1, $2, 'Thursday Night Futsal', 'Weekly 5-a-side. Teams balanced by the AI.', 10, 6, 'Intermediate', 'Public', now() - interval '3 days', $2) RETURNING match_id`,
      [lastFutsal.booking, lastFutsal.user],
    );
    const squad = [lastFutsal.user, ...players.filter((p) => p !== lastFutsal.user).slice(0, 9)];
    for (const [i, p] of squad.entries()) {
      await db.query(`INSERT INTO match_players (match_id, user_id, is_captain, team_side) VALUES ($1, $2, $3, $4)`, [rows[0]!.match_id, p, i === 0, (i % 2) + 1]);
    }
    await db.query(`UPDATE matches SET match_status = 'Completed' WHERE match_id = $1`, [rows[0]!.match_id]);
    for (let i = 1; i < 6; i++) {
      await db.query(
        `INSERT INTO player_reviews (match_id, reviewer_id, reviewed_user_id, rating, review_text) VALUES ($1, $2, $3, $4, $5)`,
        [rows[0]!.match_id, squad[i], squad[(i + 1) % squad.length], 4 + (i % 2), pick(playerReviewTexts)],
      );
    }
    matches++;
  }

  // A tournament open for registration, with three teams in.
  const { rows: tr } = await db.query<{ tournament_id: string }>(
    `INSERT INTO tournaments (organizer_id, ground_id, sport_id, tournament_name, description, registration_start, registration_end,
                              tournament_start, tournament_end, entry_fee, max_teams, tournament_status, tournament_format)
     VALUES ($1, $2, $3, 'Capital Futsal Cup 2026', 'Eight teams, one trophy. Knockout format, prizes for the top two teams.',
             CURRENT_TIMESTAMP - interval '5 days', (app_now()::date + 8)::timestamp, app_now()::date + 10, app_now()::date + 12,
             6000, 8, 'Open', 'SingleElimination') RETURNING tournament_id`,
    [ids['kamran.owner'], groundIds[0], SPORT.futsal],
  );
  for (const [i, t] of teamIds.slice(0, 2).entries()) {
    await db.query(`INSERT INTO tournament_teams (tournament_id, team_id, registration_status, seed_number) VALUES ($1, $2, 'Approved', $3)`, [tr[0]!.tournament_id, t, i + 1]);
  }

  // Demo wallet money and a few unread notifications (marked as already emailed, so nothing is sent).
  for (const p of players) {
    const amount = 5000 + Math.round(Math.random() * 10) * 500;
    const { rows } = await db.query<{ wallet_tx_id: string }>(
      `INSERT INTO wallet_transactions (user_id, amount, type, balance_after, idempotency_key, notes) VALUES ($1, $2, 'topup', $2, $3, 'Demo top-up') RETURNING wallet_tx_id`,
      [p, amount, randomUUID()],
    );
    await db.query(`UPDATE users SET wallet_balance = $2 WHERE user_id = $1`, [p, amount]);
    await db.query(
      `INSERT INTO notifications (user_id, notification_type, title, message, related_wallet_tx_id, emailed_at, link)
       VALUES ($1, 'wallet', 'Wallet topped up', $2, $3, now(), '/wallet')`,
      [p, `PKR ${amount.toLocaleString('en-PK')} was added to your wallet.`, rows[0]!.wallet_tx_id],
    );
  }
  for (const u of upcoming.slice(0, 10)) {
    await db.query(
      `INSERT INTO notifications (user_id, notification_type, title, message, related_booking_id, emailed_at, link)
       VALUES ($1, 'booking', 'Booking confirmed', $2, $3, now(), '/my-bookings')`,
      [u.user, `Your court on ${u.date} at ${u.time.slice(0, 5)} is confirmed. See you there!`, u.booking],
    );
  }

  return { accounts: people.length, venues: venues.length, courts: courtIds.length, pastBookings: completed.length, reviews, upcomingBookings: future.rows.length, teams: teamIds.length, matches, tournaments: 1 };
}

/** The demo accounts' sign-in emails, in the order they are created. */
export const DEMO_EMAILS = people.map((p) => `${p.key}@${DEMO_DOMAIN}`);

/**
 * Replaces any earlier demo seed with a fresh one (or, with `password` null, only removes it), in one transaction:
 * it adds everything or changes nothing. `hooks.before` runs first in that transaction (throw to change nothing),
 * `hooks.after` just before COMMIT.
 */
export async function runDemoSeed(
  password: string | null,
  hooks: { before?: (db: PoolClient) => Promise<void>; after?: (db: PoolClient) => Promise<void> } = {},
): Promise<Record<string, number> | null> {
  if (password !== null) {
    const problem = passwordProblem(password);
    if (problem) throw new Error(`DEMO_PASSWORD: ${problem}`);
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    if (hooks.before) await hooks.before(db);
    await removeDemo(db);
    const summary = password === null ? null : await seed(db, await hashPassword(password));
    if (hooks.after) await hooks.after(db);
    await db.query('COMMIT');
    return summary;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    db.release();
  }
}
