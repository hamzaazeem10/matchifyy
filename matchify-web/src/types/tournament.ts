import type { PaginatedResponse } from './api';
import type { Region } from './discovery';

// Tables: `tournaments`, `tournament_teams`, `tournament_matches`. Two formats:
//   knockout (single elimination): 4, 8 or 16 teams; winners move on; a game needs a winner.
//   league (round robin): 4 to 10 teams; everyone plays everyone once; 3 points a win, 1 a draw.

export type TournamentFormat = 'knockout' | 'league';
export const TOURNAMENT_SIZES = [4, 8, 16] as const;
export const LEAGUE_SIZES = [4, 6, 8, 10] as const;
export const MIN_TOURNAMENT_TEAMS = 4;
export const MIN_LEAGUE_TEAMS = 3;
export const sizesFor = (format: TournamentFormat): readonly number[] => (format === 'league' ? LEAGUE_SIZES : TOURNAMENT_SIZES);
export const minTeamsFor = (format: TournamentFormat): number => (format === 'league' ? MIN_LEAGUE_TEAMS : MIN_TOURNAMENT_TEAMS);

export type TournamentStatus = 'registration' | 'in_progress' | 'completed' | 'cancelled';
export type TournamentRelation = 'organizer' | 'registered' | 'none';

export interface TournamentSummary {
  id: string;
  name: string;
  format: TournamentFormat;
  sportId: string;
  sportName: string;
  facilityId: string;
  facilityName: string;
  area: string;
  region: Region;
  /** The venue's map position, when the owner has set it. */
  location?: { lat: number; lng: number };
  startDate: string; // YYYY-MM-DD
  endDate: string;
  maxTeams: number;
  teamsCount: number;
  status: TournamentStatus;
  /** Registration is open until the owner generates the bracket, or the start date passes. */
  registrationOpen: boolean;
  championName?: string;
  relation: TournamentRelation;
}

export interface TournamentTeamView {
  teamId: string;
  teamName: string;
  captainName: string;
  seed: number;
}

export interface BracketSide {
  teamId: string;
  teamName: string;
  seed: number;
}

export interface BracketMatch {
  id: string;
  round: number;
  slot: number;
  a: BracketSide | null;
  b: BracketSide | null;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  bye: boolean;
  /** When the game is played, "YYYY-MM-DDTHH:MM" Pakistan time; set when the fixtures are drawn, movable by the host. */
  scheduledAt?: string;
  /** pending: waiting on earlier games; ready: can be played; completed: has a result (or a bye). */
  state: 'pending' | 'ready' | 'completed';
}

export interface BracketRound {
  round: number;
  name: string;
  matches: BracketMatch[];
}

/** One row of a league table. */
export interface StandingRow {
  teamId: string;
  teamName: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

export interface TournamentDetail extends TournamentSummary {
  description?: string;
  teams: TournamentTeamView[];
  /** Knockout: the bracket's rounds. League: the matchdays. */
  rounds: BracketRound[] | null;
  /** League only: the table, best first. */
  standings?: StandingRow[];
  /** Organizer: the tournament can still be called off. */
  canCancel: boolean;
  champion?: { teamId: string; teamName: string };
  isOrganizer: boolean;
  /** Organizer: can the bracket be generated now? */
  generate: { allowed: boolean; reason?: string };
  /** Captain: can they register a team? */
  registration: {
    allowed: boolean;
    reason?: string;
    eligibleTeams: { id: string; name: string }[];
    /** Registered teams this person captains, who can withdraw. */
    myRegisteredTeams: { id: string; name: string }[];
  };
}

export interface TournamentQuery {
  search?: string;
  sportId?: string;
  status?: TournamentStatus | 'all';
  page?: number;
  pageSize?: number;
}

export type TournamentListResult = PaginatedResponse<TournamentSummary>;

export interface TournamentInput {
  facilityId: string;
  sportId: string;
  name: string;
  /** Knockout when not given. */
  format?: TournamentFormat;
  startDate: string;
  endDate: string;
  maxTeams: number;
}

/** One team on the leaderboard across every tournament and league. */
export interface LeaderboardRow {
  rank: number;
  teamId: string;
  teamName: string;
  sportName: string;
  titles: number;
  tournaments: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
}
