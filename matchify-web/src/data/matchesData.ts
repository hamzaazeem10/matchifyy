import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { hasTimePassed } from '@/utils/slotTime';
import { SKILL_LEVELS } from '@/types';
import type { Attendance, BookingWithDetails, CourtWithDetails, JoinRequest, Match, MatchPlayer } from '@/types';
import type { SkillLevel } from '@/types';

export interface StoredMatch extends Match {
  skillLevel: SkillLevel;
  description?: string;
  cancelledByOrganizer?: boolean;
}

export interface SeedMatches {
  matches: StoredMatch[];
  players: MatchPlayer[];
  requests: JoinRequest[];
  attendance: Attendance[];
}

const DESCRIPTIONS = [
  'Friendly game, all welcome. Bring water and indoor shoes.',
  'Competitive but fair play. We rotate teams every 15 minutes.',
  'Looking for a few more players to make up two even sides.',
  'Casual weekend game. Arrive 10 minutes early for a warm-up.',
  'Mixed ability, good vibes. Bibs provided.',
];
const DEMO_PLAYER = 'usr_player_01';
// Two seeded players with a poor attendance record, so the "low reliability" flag has something real to show.
const UNRELIABLE = new Set(['usr_player_19', 'usr_player_17']); // Talha Mirza, Daniyal Shah
// And one dependable regular, so the top of the scale is shown too, whatever today's date does to the seed.
const DEPENDABLE = new Set([playerIdFor('Bilal Ahmed')]);

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Seeded events happened in the past: never timestamp one in the future. */
const inThePast = (ms: number) => new Date(Math.min(ms, Date.now() - 60_000)).toISOString();

const bucket = (time: string) => (Number(time.slice(0, 2)) < 12 ? 'Morning' : Number(time.slice(0, 2)) < 17 ? 'Afternoon' : 'Evening');

/**
 * Turns about a third of the bookings into matches (the booker is the organizer), with players already joined and a
 * few pending requests. The demo player is deliberately involved: organising some, already in some, waiting on some.
 */
export function createSeedMatches(bookings: BookingWithDetails[], courts: CourtWithDetails[]): SeedMatches {
  const courtsById = Object.fromEntries(courts.map((c) => [c.id, c]));
  const out: SeedMatches = { matches: [], players: [], requests: [], attendance: [] };
  const sorted = [...bookings].filter((b) => b.status !== 'cancelled').sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`));

  sorted.forEach((b) => {
    const past = hasTimePassed(b.booking_date, b.end_time);
    const roll = hash(`${b.id}m`) % 100;
    if (past ? roll >= 20 : roll >= 45) return;
    const court = courtsById[b.court_id];
    if (!court) return;

    const maxPlayers = Math.max(2, court.capacity ?? 10);
    const id = `mch_${b.id}`;
    const createdAt = inThePast(new Date(b.created_at).getTime() + 3_600_000);
    out.matches.push({
      id,
      booking_id: b.id,
      sport_id: court.sport_id,
      title: `${bucket(b.start_time)} ${b.sportName} at ${b.facilityName}`,
      max_players: maxPlayers,
      created_at: createdAt,
      skillLevel: SKILL_LEVELS[hash(`${b.id}s`) % SKILL_LEVELS.length],
      description: DESCRIPTIONS[hash(`${b.id}d`) % DESCRIPTIONS.length],
    });

    // Organizer first, then others in a stable, per-match order.
    const others = [...PLAYER_POOL].filter((n) => n !== b.player_name).sort((x, y) => hash(`${id}${x}`) - hash(`${id}${y}`));
    const count = past ? maxPlayers : 1 + (hash(`${b.id}p`) % maxPlayers); // 1..max
    const joined = [b.player_name, ...others.slice(0, count - 1)];
    const demoJoins = !past && b.player_id !== DEMO_PLAYER && joined.length < maxPlayers && hash(`${id}dp`) % 100 < 10;
    joined.forEach((name, i) =>
      out.players.push({ id: `mp_${id}_${i}`, match_id: id, player_id: playerIdFor(name), joined_at: inThePast(new Date(createdAt).getTime() + i * 600_000) })
    );
    if (demoJoins) out.players.push({ id: `mp_${id}_demo`, match_id: id, player_id: DEMO_PLAYER, joined_at: createdAt });

    if (past && hash(`${id}att`) % 100 < 80) {
      // Most played matches have attendance recorded; the rest are still waiting for the organizer to mark them.
      out.players
        .filter((p) => p.match_id === id)
        .forEach((p) => {
          const roll = hash(`${id}${p.player_id}`) % 100;
          // frequent no-shows keep the two unreliable players clearly under 40, whatever today's date does to the seed.
          const attended = p.player_id === b.player_id || roll >= (UNRELIABLE.has(p.player_id) ? 85 : DEPENDABLE.has(p.player_id) ? 3 : 12);
          out.attendance.push({ id: `att_${id}_${p.player_id}`, match_id: id, player_id: p.player_id, attended });
        });
    }

    if (!past) {
      const taken = new Set(out.players.filter((p) => p.match_id === id).map((p) => p.player_id));
      const spots = maxPlayers - taken.size;
      if (spots > 0) {
        const asking = others.slice(count, count + (hash(`${id}r`) % 3)); // 0-2 pending requests
        asking.forEach((name, i) => out.requests.push({ id: `req_${id}_${i}`, match_id: id, player_id: playerIdFor(name), status: 'pending', created_at: createdAt }));
        const demoAsks = !taken.has(DEMO_PLAYER) && b.player_id !== DEMO_PLAYER && hash(`${id}dp`) % 100 >= 10 && hash(`${id}dp`) % 100 < 18;
        if (demoAsks) out.requests.push({ id: `req_${id}_demo`, match_id: id, player_id: DEMO_PLAYER, status: 'pending', created_at: createdAt });
      }
    }
  });
  return out;
}
