/** One game in a single-elimination bracket. `teamA`/`teamB` are team ids, or null while the opponent is still to be decided. */
export interface Fixture {
  id: string;
  round: number; // 1 = first round
  slot: number; // position within the round, 0-based
  teamA: string | null;
  teamB: string | null;
  /** First-round game where one side had no opponent: the other team advances without playing. */
  bye: boolean;
  scoreA?: number;
  scoreB?: number;
  winner?: string;
}

export const nextPowerOfTwo = (n: number): number => {
  let p = 1;
  while (p < n) p *= 2;
  return p;
};

export const roundsFor = (teamCount: number): number => Math.log2(nextPowerOfTwo(teamCount));

/** Standard seeding so the top seeds meet as late as possible: size 8 gives 1v8, 4v5, 2v7, 3v6. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap((seed) => [seed, next + 1 - seed]);
  }
  return order;
}

export function roundName(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semi-final';
  if (fromEnd === 2) return 'Quarter-final';
  return `Round of ${2 ** (fromEnd + 1)}`;
}

export const isReady = (f: Fixture): boolean => !!f.teamA && !!f.teamB && !f.winner;

/** Puts a fixture's winner into the next round's fixture. */
function advance(fixtures: Fixture[], from: Fixture, winner: string): Fixture[] {
  return fixtures.map((f) => (f.round === from.round + 1 && f.slot === Math.floor(from.slot / 2) ? (from.slot % 2 === 0 ? { ...f, teamA: winner } : { ...f, teamB: winner }) : f));
}

/**
 * Builds a whole bracket from teams listed in seed order (seed 1 first). Teams without an opponent in the first round
 * get a bye and are already placed in round 2, so with 5 teams, 3 of them wait in the quarter... and 1 game is played.
 */
export function buildFixtures(teamIds: string[]): Fixture[] {
  const n = teamIds.length;
  if (n < 2) throw new Error('A bracket needs at least 2 teams.');
  const size = nextPowerOfTwo(n);
  const rounds = Math.log2(size);
  const order = seedOrder(size);

  let fixtures: Fixture[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (let slot = 0; slot < size / 2 ** round; slot++) {
      const fixture: Fixture = { id: `r${round}-m${slot}`, round, slot, teamA: null, teamB: null, bye: false };
      if (round === 1) {
        const [seedA, seedB] = [order[slot * 2], order[slot * 2 + 1]];
        fixture.teamA = seedA <= n ? teamIds[seedA - 1] : null;
        fixture.teamB = seedB <= n ? teamIds[seedB - 1] : null;
        fixture.bye = (fixture.teamA === null) !== (fixture.teamB === null);
        if (fixture.bye) fixture.winner = (fixture.teamA ?? fixture.teamB) as string;
      }
      fixtures.push(fixture);
    }
  }
  fixtures.filter((f) => f.bye).forEach((f) => (fixtures = advance(fixtures, f, f.winner as string)));
  return fixtures;
}

export interface AppliedResult {
  fixtures: Fixture[];
  fixture: Fixture;
  winner: string;
  loser: string;
}

/** Records a score and moves the winner on. A knockout game must have a winner, so a draw is rejected. */
export function applyResult(fixtures: Fixture[], fixtureId: string, scoreA: number, scoreB: number): AppliedResult {
  const fixture = fixtures.find((f) => f.id === fixtureId);
  if (!fixture) throw new Error('That game doesn’t exist.');
  if (fixture.winner) throw new Error('This game already has a result.');
  if (!fixture.teamA || !fixture.teamB) throw new Error('This game can’t be played yet. Both teams must be decided first.');
  if (![scoreA, scoreB].every((s) => Number.isInteger(s) && s >= 0 && s <= 99)) throw new Error('Scores must be whole numbers from 0 to 99.');
  if (scoreA === scoreB) throw new Error('A knockout game needs a winner. Enter a score where one team is ahead.');

  const winner = scoreA > scoreB ? fixture.teamA : fixture.teamB;
  const loser = scoreA > scoreB ? fixture.teamB : fixture.teamA;
  const played: Fixture = { ...fixture, scoreA, scoreB, winner };
  const next = advance(
    fixtures.map((f) => (f.id === fixtureId ? played : f)),
    played,
    winner
  );
  return { fixtures: next, fixture: played, winner, loser };
}

/** The winner of the final, once it has been played. */
export function championOf(fixtures: Fixture[]): string | undefined {
  const finalRound = Math.max(...fixtures.map((f) => f.round));
  return fixtures.find((f) => f.round === finalRound)?.winner;
}
