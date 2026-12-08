import { describe, expect, it } from 'vitest';
import { applyResult, buildFixtures, championOf, isReady, nextPowerOfTwo, roundName, roundsFor, seedOrder } from '@/utils/bracket';
import type { Fixture } from '@/utils/bracket';

const teams = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);

/** Plays every playable game, always letting side A win, and returns the final fixtures. */
function playAll(fixtures: Fixture[]): { fixtures: Fixture[]; played: number } {
  let current = fixtures;
  let played = 0;
  for (let next = current.find(isReady); next; next = current.find(isReady)) {
    current = applyResult(current, next.id, 2, 1).fixtures;
    played++;
  }
  return { fixtures: current, played };
}

describe('seeding', () => {
  it('rounds up to a power of two', () => {
    expect([1, 2, 3, 4, 5, 8, 9, 16].map(nextPowerOfTwo)).toEqual([1, 2, 4, 4, 8, 8, 16, 16]);
    expect([2, 3, 4, 5, 8, 16].map(roundsFor)).toEqual([1, 2, 2, 3, 3, 4]);
  });

  it('orders seeds so the strongest meet as late as possible', () => {
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(seedOrder(16).slice(0, 4)).toEqual([1, 16, 8, 9]);
  });

  it('names the rounds from the final backwards', () => {
    expect([1, 2, 3].map((r) => roundName(r, 3))).toEqual(['Quarter-final', 'Semi-final', 'Final']);
    expect([1, 2].map((r) => roundName(r, 2))).toEqual(['Semi-final', 'Final']);
    expect(roundName(1, 4)).toBe('Round of 16');
    expect(roundName(1, 1)).toBe('Final');
  });
});

describe('building a bracket', () => {
  it('needs at least two teams', () => {
    expect(() => buildFixtures(['only'])).toThrow(/at least 2/);
  });

  it('makes size - 1 games for every team count from 2 to 16, with the right number of byes', () => {
    for (let n = 2; n <= 16; n++) {
      const size = nextPowerOfTwo(n);
      const fixtures = buildFixtures(teams(n));
      expect(fixtures, `n=${n}`).toHaveLength(size - 1);
      expect(fixtures.filter((f) => f.round === 1)).toHaveLength(size / 2);
      expect(fixtures.filter((f) => f.bye), `byes for n=${n}`).toHaveLength(size - n);
    }
  });

  it('puts every team in the first round exactly once, and never pairs two empty seats', () => {
    for (let n = 2; n <= 16; n++) {
      const first = buildFixtures(teams(n)).filter((f) => f.round === 1);
      const seen = first.flatMap((f) => [f.teamA, f.teamB]).filter((t): t is string => t !== null);
      expect([...seen].sort(), `n=${n}`).toEqual(teams(n).sort());
      expect(first.every((f) => f.teamA !== null || f.teamB !== null)).toBe(true);
    }
  });

  it('keeps the top two seeds in opposite halves, so they can only meet in the final', () => {
    const fixtures = buildFixtures(teams(8));
    const half = (team: string) => Math.floor((fixtures.find((f) => f.round === 1 && (f.teamA === team || f.teamB === team)) as Fixture).slot / 2);
    expect(half('t1')).not.toBe(half('t2'));
  });

  it('gives the top seeds the byes and moves them straight to round 2 (five teams)', () => {
    const fixtures = buildFixtures(teams(5));
    const r1 = fixtures.filter((f) => f.round === 1);
    expect(r1.map((f) => [f.teamA, f.teamB, f.bye])).toEqual([
      ['t1', null, true],
      ['t4', 't5', false],
      ['t2', null, true],
      ['t3', null, true],
    ]);
    const r2 = fixtures.filter((f) => f.round === 2);
    expect(r2[0]).toMatchObject({ teamA: 't1', teamB: null }); // t1 waits for the winner of t4 v t5
    expect(r2[1]).toMatchObject({ teamA: 't2', teamB: 't3' }); // two byes meet: playable straight away
    expect(isReady(r2[1])).toBe(true);
    expect(isReady(r2[0])).toBe(false);
  });

  it('handles three teams: the top seed waits in the final', () => {
    const fixtures = buildFixtures(teams(3));
    expect(fixtures).toHaveLength(3);
    expect(fixtures.find((f) => f.round === 2)).toMatchObject({ teamA: 't1', teamB: null });
  });
});

describe('recording results', () => {
  it('moves the winner into the next round and leaves the original untouched', () => {
    const fixtures = buildFixtures(teams(4));
    const { fixtures: after, winner, loser, fixture } = applyResult(fixtures, 'r1-m0', 3, 1);
    expect(winner).toBe('t1');
    expect(loser).toBe('t4');
    expect(fixture).toMatchObject({ scoreA: 3, scoreB: 1, winner: 't1' });
    expect(after.find((f) => f.id === 'r2-m0')).toMatchObject({ teamA: 't1', teamB: null });
    expect(fixtures.find((f) => f.id === 'r1-m0')?.winner).toBeUndefined(); // immutable
    const away = applyResult(fixtures, 'r1-m1', 0, 2); // side B wins and lands on side B of the final
    expect(away.winner).toBe('t3');
    expect(away.fixtures.find((f) => f.id === 'r2-m0')).toMatchObject({ teamB: 't3' });
  });

  it('rejects a draw, bad scores, unknown or unready games, and a second result', () => {
    const fixtures = buildFixtures(teams(4));
    expect(() => applyResult(fixtures, 'r1-m0', 2, 2)).toThrow(/needs a winner/);
    for (const bad of [-1, 100, 1.5, Number.NaN]) expect(() => applyResult(fixtures, 'r1-m0', bad, 0)).toThrow(/whole numbers/);
    expect(() => applyResult(fixtures, 'nope', 1, 0)).toThrow(/doesn’t exist/);
    expect(() => applyResult(fixtures, 'r2-m0', 1, 0)).toThrow(/can’t be played yet/);
    const once = applyResult(fixtures, 'r1-m0', 1, 0).fixtures;
    expect(() => applyResult(once, 'r1-m0', 0, 1)).toThrow(/already has a result/);
  });

  it('cannot enter a score for a bye', () => {
    const fixtures = buildFixtures(teams(3));
    expect(() => applyResult(fixtures, 'r1-m0', 1, 0)).toThrow(/already has a result/);
  });

  it('plays out to exactly one champion with n - 1 real games, for every team count', () => {
    for (let n = 2; n <= 16; n++) {
      const built = buildFixtures(teams(n));
      expect(championOf(built), `n=${n} before play`).toBeUndefined();
      const { fixtures, played } = playAll(built);
      expect(played, `n=${n}`).toBe(n - 1); // every team but the champion loses exactly once; byes are not games
      expect(championOf(fixtures), `n=${n}`).toBeTruthy();
      expect(fixtures.every((f) => f.winner), `n=${n} every game decided`).toBe(true);
    }
  });
});
