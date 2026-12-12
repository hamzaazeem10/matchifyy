// Pure tournament logic (no database): bracket seeding and byes, league rounds, the table, and the first schedule.
import { describe, expect, it } from 'vitest';
import { placeWinner, planKnockout, planLeague, planSchedule, seedOrder, standings } from '../src/tournaments/fixtures.js';

const teams = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);

describe('knockout bracket', () => {
  it('seeds so the top seeds meet last', () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('gives the top seeds byes and puts them straight into round 2', () => {
    const games = planKnockout(teams(5));
    const r1 = games.filter((g) => g.round === 1);
    expect(r1).toHaveLength(4);
    expect(r1.filter((g) => g.bye).map((g) => g.winner)).toEqual(['t1', 't2', 't3']);
    const real = r1.find((g) => !g.bye)!;
    expect([real.team1, real.team2]).toEqual(['t4', 't5']);
    const r2 = games.filter((g) => g.round === 2);
    expect(r2[0]).toMatchObject({ team1: 't1', team2: null }); // waits for t4 v t5
    expect(r2[1]).toMatchObject({ team1: 't2', team2: 't3' });
    expect(games.filter((g) => g.round === 3)).toHaveLength(1);
  });

  it('moves a winner to the right side of the next game', () => {
    const games = planKnockout(teams(4));
    const next = placeWinner(games, 1, 1, 't2');
    expect(next).toMatchObject({ round: 2, slot: 0, team2: 't2' });
    expect(placeWinner(games, 2, 0, 't1')).toBeUndefined(); // the final has no next game
  });

  it('refuses fewer than 2 teams', () => {
    expect(() => planKnockout(['t1'])).toThrow();
  });
});

describe('league', () => {
  it('everyone plays everyone exactly once, with a team resting each matchday when the count is odd', () => {
    const games = planLeague(teams(5));
    expect(games).toHaveLength(10);
    const pairs = new Set(games.map((g) => [g.team1, g.team2].sort().join('-')));
    expect(pairs.size).toBe(10);
    expect(new Set(games.map((g) => g.round)).size).toBe(5);
    for (const round of [1, 2, 3, 4, 5]) {
      const playing = games.filter((g) => g.round === round).flatMap((g) => [g.team1, g.team2]);
      expect(new Set(playing).size).toBe(playing.length); // nobody plays twice on a matchday
    }
  });

  it('ranks by points, then goal difference, then goals scored', () => {
    const table = standings(
      ['a', 'b', 'c'],
      [
        { team1: 'a', team2: 'b', score1: 1, score2: 0 },
        { team1: 'b', team2: 'c', score1: 3, score2: 0 },
        { team1: 'c', team2: 'a', score1: 1, score2: 1 },
      ],
      (id) => id,
    );
    expect(table.map((s) => [s.teamId, s.points, s.goalDifference])).toEqual([
      ['a', 4, 1],
      ['b', 3, 2],
      ['c', 1, -3],
    ]);
  });
});

describe('first schedule', () => {
  it('a one-day knockout: games an hour apart from 10 AM, byes unscheduled, rounds in order', () => {
    const games = planKnockout(teams(5));
    const times = planSchedule(games, '2027-01-10', '2027-01-10');
    expect(games.map((g, i) => (g.bye ? null : times[i]))).toEqual(times);
    expect(times.filter(Boolean)).toEqual(['2027-01-10 10:00', '2027-01-10 11:00', '2027-01-10 12:00', '2027-01-10 13:00']);
  });

  it('spreads rounds over the days: the first round on day one, the final on the last day', () => {
    const games = planKnockout(teams(8)); // 4 + 2 + 1 games
    const times = planSchedule(games, '2027-01-10', '2027-01-14');
    const day = (round: number) => [...new Set(games.map((g, i) => (g.round === round ? times[i]!.slice(0, 10) : null)).filter(Boolean))];
    expect(day(1)).toEqual(['2027-01-10']);
    expect(day(2)).toEqual(['2027-01-12']);
    expect(day(3)).toEqual(['2027-01-14']);
  });

  it('a busy day overflows to the next one, and games that don’t fit before the end get no time', () => {
    const games = planLeague(teams(10)); // 45 games, 13 a day fit (10 AM to 10 PM)
    const times = planSchedule(games, '2027-01-10', '2027-01-11');
    expect(times.filter(Boolean)).toHaveLength(26);
    expect(times.filter((t) => t?.startsWith('2027-01-10'))).toHaveLength(13);
    expect(times.filter((t) => t === null)).toHaveLength(19);
    // Never two games at the same time.
    const set = times.filter(Boolean);
    expect(new Set(set).size).toBe(set.length);
  });
});
