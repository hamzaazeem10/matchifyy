/**
 * Pure fixture logic for tournaments (no database). Knockout uses the same seeding as the web app's bracket
 * utilities, so the top seeds meet as late as possible; leagues use the round-robin "circle" method.
 */

export interface PlannedGame {
  round: number; // 1-based
  slot: number; // 0-based position within the round
  roundName: string;
  team1: string | null;
  team2: string | null;
  bye: boolean;
  winner?: string;
}

export const nextPowerOfTwo = (n: number) => {
  let p = 1;
  while (p < n) p *= 2;
  return p;
};

/** Size 8 gives 1v8, 4v5, 2v7, 3v6. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap((seed) => [seed, next + 1 - seed]);
  }
  return order;
}

export function knockoutRoundName(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semi-final';
  if (fromEnd === 2) return 'Quarter-final';
  return `Round of ${2 ** (fromEnd + 1)}`;
}

/**
 * A whole single-elimination bracket from teams in seed order. Teams without a first-round opponent get a bye and
 * are already placed in round 2.
 */
export function planKnockout(teamIds: string[]): PlannedGame[] {
  const n = teamIds.length;
  if (n < 2) throw new Error('A bracket needs at least 2 teams.');
  const size = nextPowerOfTwo(n);
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const games: PlannedGame[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (let slot = 0; slot < size / 2 ** round; slot++) {
      const g: PlannedGame = { round, slot, roundName: knockoutRoundName(round, rounds), team1: null, team2: null, bye: false };
      if (round === 1) {
        const a = order[slot * 2]!;
        const b = order[slot * 2 + 1]!;
        g.team1 = a <= n ? teamIds[a - 1]! : null;
        g.team2 = b <= n ? teamIds[b - 1]! : null;
        g.bye = (g.team1 === null) !== (g.team2 === null);
        if (g.bye) {
          g.winner = (g.team1 ?? g.team2)!;
          // Keep the team in team1 so a bye always reads "X goes through".
          g.team1 = g.winner;
          g.team2 = null;
        }
      }
      games.push(g);
    }
  }
  for (const g of games.filter((x) => x.bye)) placeWinner(games, g.round, g.slot, g.winner!);
  return games;
}

/** Puts a game's winner into the next round. Returns that next game, if there is one. */
export function placeWinner<T extends { round: number; slot: number; team1: string | null; team2: string | null }>(
  games: T[],
  round: number,
  slot: number,
  winner: string,
): T | undefined {
  const next = games.find((g) => g.round === round + 1 && g.slot === Math.floor(slot / 2));
  if (next) {
    if (slot % 2 === 0) next.team1 = winner;
    else next.team2 = winner;
  }
  return next;
}

/** Everyone plays everyone once. With an odd number of teams, one team rests each matchday. */
export function planLeague(teamIds: string[]): PlannedGame[] {
  if (teamIds.length < 2) throw new Error('A league needs at least 2 teams.');
  const list: (string | null)[] = [...teamIds];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const games: PlannedGame[] = [];
  for (let round = 1; round < n; round++) {
    let slot = 0;
    for (let i = 0; i < n / 2; i++) {
      // Alternate home and away so no team is always listed first.
      const [a, b] = round % 2 === 0 ? [list[n - 1 - i], list[i]] : [list[i], list[n - 1 - i]];
      if (a && b) games.push({ round, slot: slot++, roundName: `Matchday ${round}`, team1: a, team2: b, bye: false });
    }
    // Rotate every team except the first.
    list.splice(1, 0, list.pop()!);
  }
  return games;
}

export interface PlayedGame {
  team1: string;
  team2: string;
  score1: number;
  score2: number;
}

export interface Standing {
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

/** League table: 3 points for a win, 1 for a draw; ties broken by goal difference, goals scored, then name. */
export function standings(teamIds: string[], played: PlayedGame[], nameOf: (id: string) => string): Standing[] {
  const table = new Map<string, Standing>(
    teamIds.map((id) => [id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0 }]),
  );
  for (const g of played) {
    const a = table.get(g.team1);
    const b = table.get(g.team2);
    if (!a || !b) continue;
    a.played++;
    b.played++;
    a.goalsFor += g.score1;
    a.goalsAgainst += g.score2;
    b.goalsFor += g.score2;
    b.goalsAgainst += g.score1;
    if (g.score1 > g.score2) {
      a.won++;
      b.lost++;
      a.points += 3;
    } else if (g.score2 > g.score1) {
      b.won++;
      a.lost++;
      b.points += 3;
    } else {
      a.drawn++;
      b.drawn++;
      a.points++;
      b.points++;
    }
  }
  return [...table.values()]
    .map((s) => ({ ...s, goalDifference: s.goalsFor - s.goalsAgainst }))
    .sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor || nameOf(x.teamId).localeCompare(nameOf(y.teamId)));
}

// ------------------------------------------------------------------ scheduling
/** Games start on the hour from 10 AM; the last one of a day starts at 10 PM. */
export const FIRST_GAME_HOUR = 10;
export const LAST_GAME_HOUR = 22;

const addDaysIso = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * A first schedule for a freshly drawn tournament: rounds are spread evenly over the days from `from` to `end`
 * (round 1 on the first day, the last round on the last day when there is room), and the games of a day follow each
 * other an hour apart from 10 AM. A game that doesn't fit by 10 PM moves to the next day; one that doesn't fit before
 * the end date gets no time (null) and the organizer sets it. Byes are never scheduled. Returns "YYYY-MM-DD HH:00"
 * Pakistan times, in the order of `games`.
 */
export function planSchedule(games: Pick<PlannedGame, 'round' | 'bye'>[], from: string, end: string): (string | null)[] {
  const totalDays = Math.max(1, daysApart(from, end) + 1);
  const rounds = Math.max(0, ...games.map((g) => g.round));
  const dayOfRound = (round: number) => (rounds <= 1 ? 0 : Math.floor(((round - 1) * (totalDays - 1)) / (rounds - 1)));
  const perDay = LAST_GAME_HOUR - FIRST_GAME_HOUR + 1;
  const used = new Map<number, number>(); // day index -> games already placed that day
  let lastDay = 0; // a round never starts before the day the previous round's games ended
  const out: (string | null)[] = games.map(() => null);
  const order = games.map((g, i) => ({ g, i })).sort((a, b) => a.g.round - b.g.round || a.i - b.i);
  let currentRound = 0;
  for (const { g, i } of order) {
    if (g.bye) continue;
    if (g.round !== currentRound) {
      currentRound = g.round;
      lastDay = Math.max(lastDay, dayOfRound(g.round));
    }
    let day = lastDay;
    while (day < totalDays && (used.get(day) ?? 0) >= perDay) day++;
    if (day >= totalDays) continue;
    const n = used.get(day) ?? 0;
    used.set(day, n + 1);
    lastDay = day;
    out[i] = `${addDaysIso(from, day)} ${String(FIRST_GAME_HOUR + n).padStart(2, '0')}:00`;
  }
  return out;
}
