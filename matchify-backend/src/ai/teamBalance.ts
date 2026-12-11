/*
 * Team balancing (Phase 7): split a match's confirmed players into two teams of equal strength. A deterministic
 * optimisation, not machine learning: Matchify has no labelled match outcomes to learn from.
 *
 * Strength per player, from data Matchify really has:
 *   - their own skill level for this match's sport (player_sports): Beginner 1, Intermediate 2, Advanced 3, Expert 4;
 *   - adjusted by peer ratings from earlier matches when there are at least 3 (average 1-5, ±0.5 at most).
 * A player with no level for the sport gets the middle of the known players' levels (2 if nobody has one) and is
 * marked "unknown"; unknown players are spread across both teams rather than stacked on one.
 * Past team-mates come from teams organizers saved before: among equally even splits, the one that puts the fewest
 * earlier team-mates together again wins. Positions and individual performance aren't recorded, so they're not used.
 *
 * Search: every split for up to 22 players (exact optimum; with an even count the first player is fixed to one team
 * to skip mirror images), otherwise a greedy split improved by pairwise swaps. Ties break on player ids, so the same input always
 * gives the same teams.
 */

export const TIER: Record<string, number> = { beginner: 1, intermediate: 2, advanced: 3, expert: 4 };
const EXACT_LIMIT = 22;
const MIN_REVIEWS = 3;

export interface BalancePlayer {
  userId: string;
  name: string;
  skillLevel: string | null;
  reviews: number;
  averageRating: number | null;
}

export interface RatedPlayer extends BalancePlayer {
  strength: number;
  unknown: boolean;
  basis: string;
}

export interface TeamSide {
  players: RatedPlayer[];
  strength: number;
  average: number;
  unknownPlayers: number;
}

export interface Balance {
  teams: [TeamSide, TeamSide];
  difference: number;
  /** 0-100: 100 = equal strength. */
  evenness: number;
  verdict: 'Very even' | 'Even' | 'Uneven';
  sizes: [number, number];
  method: 'exhaustive search' | 'greedy with swaps' | 'arranged by the organizer';
  /** Pairs on the same team here who were also team-mates in saved earlier matches. */
  repeatedPairs: number;
  explanation: string[];
}

/** "a|b" (lower id first) -> how many saved matches the two were on the same team in. */
export type PairHistory = Map<string, number>;
export const pairKey = (a: string, b: string) => (a.localeCompare(b, 'en', { numeric: true }) < 0 ? `${a}|${b}` : `${b}|${a}`);

function repeats(t: RatedPlayer[], history: PairHistory): number {
  if (!history.size) return 0;
  let n = 0;
  for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) n += history.get(pairKey(t[i]!.userId, t[j]!.userId)) ?? 0;
  return n;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function rate(players: BalancePlayer[]): RatedPlayer[] {
  const known = players.map((p) => (p.skillLevel ? TIER[p.skillLevel.toLowerCase()] : undefined)).filter((v): v is number => v !== undefined).sort((a, b) => a - b);
  const neutral = known.length ? known[Math.floor((known.length - 1) / 2)]! : 2;
  return players.map((p) => {
    const tier = p.skillLevel ? TIER[p.skillLevel.toLowerCase()] : undefined;
    const peer = p.reviews >= MIN_REVIEWS && p.averageRating !== null ? Math.max(-0.5, Math.min(0.5, (p.averageRating - 3) * 0.25)) : 0;
    const base = tier ?? neutral;
    const basis = tier !== undefined ? `${p.skillLevel} level` : 'no level set (counted as the group’s middle level)';
    return {
      ...p,
      strength: round(base + peer),
      unknown: tier === undefined,
      basis: peer ? `${basis}, ${p.averageRating!.toFixed(1)}★ from ${p.reviews} player reviews` : basis,
    };
  });
}

type Cost = [number, number, number];
/** Lower is better: strength gap, then repeated team-mates, then how unevenly unknown players are spread. */
function cost(a: RatedPlayer[], b: RatedPlayer[], history: PairHistory): Cost {
  const sum = (t: RatedPlayer[]) => t.reduce((s, p) => s + p.strength, 0);
  const unk = (t: RatedPlayer[]) => t.filter((p) => p.unknown).length;
  return [round(Math.abs(sum(a) - sum(b)), 4), repeats(a, history) + repeats(b, history), Math.abs(unk(a) - unk(b))];
}
const better = (x: Cost, y: Cost) => {
  if (Math.abs(x[0] - y[0]) > 1e-9) return x[0] < y[0];
  if (x[1] !== y[1]) return x[1] < y[1];
  return x[2] < y[2];
};

function exhaustive(players: RatedPlayer[], history: PairHistory): [RatedPlayer[], RatedPlayer[]] {
  const n = players.length;
  const sizeA = Math.ceil(n / 2);
  let best: { mask: number; c: Cost } | null = null;
  // With equal team sizes every split has a mirror image, so player 0 is fixed on team A to halve the work. With an
  // odd count the teams differ in size and there's no mirror: player 0 may belong on either. Masks are visited in
  // increasing order, so the first best split found is the stable one.
  const even = n % 2 === 0;
  const rest = even ? n - 1 : n;
  for (let m = 0; m < 1 << rest; m++) {
    const mask = even ? (m << 1) | 1 : m;
    let count = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) count++;
    if (count !== sizeA) continue;
    const a: RatedPlayer[] = [];
    const b: RatedPlayer[] = [];
    for (let i = 0; i < n; i++) (mask & (1 << i) ? a : b).push(players[i]!);
    const c = cost(a, b, history);
    if (!best || better(c, best.c)) best = { mask, c };
  }
  const a: RatedPlayer[] = [];
  const b: RatedPlayer[] = [];
  for (let i = 0; i < n; i++) (best!.mask & (1 << i) ? a : b).push(players[i]!);
  return [a, b];
}

function greedy(players: RatedPlayer[], history: PairHistory): [RatedPlayer[], RatedPlayer[]] {
  const sizeA = Math.ceil(players.length / 2);
  const a: RatedPlayer[] = [];
  const b: RatedPlayer[] = [];
  const sum = (t: RatedPlayer[]) => t.reduce((s, p) => s + p.strength, 0);
  for (const p of [...players].sort((x, y) => y.strength - x.strength || x.userId.localeCompare(y.userId))) {
    if (a.length >= sizeA) b.push(p);
    else if (b.length >= players.length - sizeA) a.push(p);
    else (sum(a) <= sum(b) ? a : b).push(p);
  }
  // Pairwise swaps while one strictly helps (bounded, deterministic order).
  for (let round = 0; round < 50; round++) {
    let improved = false;
    for (let i = 0; i < a.length && !improved; i++) {
      for (let j = 0; j < b.length && !improved; j++) {
        const na = [...a];
        const nb = [...b];
        [na[i], nb[j]] = [b[j]!, a[i]!];
        if (better(cost(na, nb, history), cost(a, b, history))) {
          a.splice(0, a.length, ...na);
          b.splice(0, b.length, ...nb);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return [a, b];
}

/** Scores a split (generated or arranged by hand). */
export function describeSplit(a: RatedPlayer[], b: RatedPlayer[], method: Balance['method'], history: PairHistory = new Map()): Balance {
  const side = (t: RatedPlayer[]): TeamSide => {
    const strength = round(t.reduce((s, p) => s + p.strength, 0));
    return { players: [...t].sort((x, y) => y.strength - x.strength || x.name.localeCompare(y.name)), strength, average: t.length ? round(strength / t.length) : 0, unknownPlayers: t.filter((p) => p.unknown).length };
  };
  const teams: [TeamSide, TeamSide] = [side(a), side(b)];
  const difference = round(Math.abs(teams[0].strength - teams[1].strength));
  const total = teams[0].strength + teams[1].strength;
  const evenness = total ? Math.max(0, Math.round(100 * (1 - difference / total))) : 100;
  const verdict: Balance['verdict'] = difference <= 0.5 ? 'Very even' : difference <= 1.5 ? 'Even' : 'Uneven';
  const explanation = [
    `Team strength is the sum of each player’s level for this sport (Beginner 1 to Expert 4), adjusted slightly by peer ratings where a player has ${MIN_REVIEWS}+ reviews.`,
    `Team A ${teams[0].strength} vs Team B ${teams[1].strength}: a difference of ${difference}.`,
    ...(a.length !== b.length ? [`With ${a.length + b.length} players one team has an extra player; the strengths are still matched as closely as possible.`] : []),
    ...(teams[0].unknownPlayers + teams[1].unknownPlayers > 0
      ? [`${teams[0].unknownPlayers + teams[1].unknownPlayers} player(s) have no level for this sport, so they count as the group’s middle level and are split between the teams.`]
      : []),
    ...(history.size
      ? [
          repeats(a, history) + repeats(b, history) === 0
            ? 'No one is on the same team as an earlier team-mate from a saved match.'
            : method === 'arranged by the organizer'
              ? 'Some earlier team-mates from saved matches are on the same team again.'
              : 'Some earlier team-mates are together again: a more even split wasn’t possible without it.',
        ]
      : []),
    'Positions and past results aren’t recorded for pickup matches, so they aren’t used.',
  ];
  const repeatedPairs = repeats(a, history) + repeats(b, history);
  return { teams, difference, evenness, verdict, sizes: [a.length, b.length], method, repeatedPairs, explanation };
}

export function balanceTeams(players: BalancePlayer[], history: PairHistory = new Map()): Balance {
  if (players.length < 2) throw new Error('At least 2 players are needed to make two teams.');
  // A stable order first, so the result depends only on who is playing, not on how the list arrived.
  const rated = rate([...players].sort((x, y) => x.userId.localeCompare(y.userId, 'en', { numeric: true })));
  const exact = rated.length <= EXACT_LIMIT;
  const [a, b] = exact ? exhaustive(rated, history) : greedy(rated, history);
  return describeSplit(a, b, exact ? 'exhaustive search' : 'greedy with swaps', history);
}
