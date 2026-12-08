import type { StandingRow } from '@/types';

/** One game of a round-robin league. */
export interface LeagueGame {
  id: string;
  round: number;
  slot: number;
  teamA: string;
  teamB: string;
  scoreA?: number;
  scoreB?: number;
}

/** Everyone plays everyone once ("circle" method). With an odd number of teams, one team rests each matchday. */
export function planLeague(teamIds: string[]): LeagueGame[] {
  if (teamIds.length < 2) throw new Error('A league needs at least 2 teams.');
  const list: (string | null)[] = [...teamIds];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const games: LeagueGame[] = [];
  for (let round = 1; round < n; round++) {
    let slot = 0;
    for (let i = 0; i < n / 2; i++) {
      const [a, b] = round % 2 === 0 ? [list[n - 1 - i], list[i]] : [list[i], list[n - 1 - i]];
      if (a && b) games.push({ id: `md${round}-g${slot}`, round, slot: slot++, teamA: a, teamB: b });
    }
    list.splice(1, 0, list.pop() as string | null);
  }
  return games;
}

/** League table: 3 points a win, 1 a draw; ties broken by goal difference, goals scored, then name. */
export function leagueStandings(teamIds: string[], games: LeagueGame[], nameOf: (id: string) => string): StandingRow[] {
  const rows = new Map<string, StandingRow>(
    teamIds.map((id) => [id, { teamId: id, teamName: nameOf(id), played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0 }]),
  );
  for (const g of games) {
    if (g.scoreA === undefined || g.scoreB === undefined) continue;
    const a = rows.get(g.teamA);
    const b = rows.get(g.teamB);
    if (!a || !b) continue;
    a.played++;
    b.played++;
    a.goalsFor += g.scoreA;
    a.goalsAgainst += g.scoreB;
    b.goalsFor += g.scoreB;
    b.goalsAgainst += g.scoreA;
    if (g.scoreA > g.scoreB) {
      a.won++;
      b.lost++;
      a.points += 3;
    } else if (g.scoreB > g.scoreA) {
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
  return [...rows.values()]
    .map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst }))
    .sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor || x.teamName.localeCompare(y.teamName));
}
