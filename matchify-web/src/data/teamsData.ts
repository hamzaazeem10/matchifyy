import { playerIdFor } from '@/data/bookingsData';
import type { TeamMember, TeamStats } from '@/types';

export interface StoredTeam {
  id: string;
  name: string;
  captain_id: string;
  created_at: string;
  sportId: string; // mock: not in the schema yet
  stats: TeamStats; // mock: needs match results
}

export interface StoredTeamRequest {
  id: string;
  team_id: string;
  player_id: string;
  status: 'pending' | 'rejected';
  created_at: string;
}

export interface StoredTeamInvitation {
  id: string;
  team_id: string;
  player_id: string;
  invited_by: string;
  created_at: string;
}

export interface SeedTeams {
  teams: StoredTeam[];
  members: TeamMember[];
  requests: StoredTeamRequest[];
  invitations: StoredTeamInvitation[];
}

const DEMO_PLAYER = 'usr_player_01';

interface Spec {
  name: string;
  sportId: string;
  captain: string;
  members: string[];
  stats: TeamStats;
}

const SPECS: Spec[] = [
  { name: 'Margalla Strikers FC', sportId: 'sport_futsal', captain: 'Usman Malik', members: ['Bilal Ahmed', 'Danish Iqbal', 'Hamza Ali', 'Saad Ahmed', 'Ali Hassan', 'Omar Sheikh', 'Fahad Ahmed', 'Daniyal Shah', '@demo'], stats: { played: 32, wins: 19, losses: 9, draws: 4 } },
  { name: 'F-7 Smashers', sportId: 'sport_padel', captain: 'Ali Raza', members: ['Sana Malik', 'Ayesha Raza', '@demo'], stats: { played: 18, wins: 11, losses: 7, draws: 0 } },
  { name: 'Saddar Rockets', sportId: 'sport_cricket', captain: 'Danish Iqbal', members: ['Bilal Ahmed', 'Hamza Ali', 'Saad Ahmed', 'Ali Hassan', 'Omar Sheikh', 'Talha Mirza', 'Fahad Ahmed', 'Zainab Farooq', 'Usman Tariq'], stats: { played: 27, wins: 14, losses: 12, draws: 1 } },
  { name: 'Bahria Hoopers', sportId: 'sport_basketball', captain: 'Hira Baig', members: ['Mehak Siddiqui', 'Fatima Noor', 'Maryam Qureshi', 'Ayesha Raza', 'Sana Malik', 'Zainab Farooq'], stats: { played: 15, wins: 8, losses: 7, draws: 0 } },
  { name: 'G-11 Shuttlers', sportId: 'sport_badminton', captain: 'Sana Malik', members: ['Fatima Noor', 'Mehak Siddiqui', 'Hira Baig'], stats: { played: 22, wins: 13, losses: 9, draws: 0 } },
  { name: 'Blue Area Paddlers', sportId: 'sport_table_tennis', captain: 'Omar Sheikh', members: ['Talha Mirza', 'Daniyal Shah'], stats: { played: 9, wins: 4, losses: 5, draws: 0 } },
  { name: 'Rawalpindi Royals', sportId: 'sport_cricket', captain: 'Fahad Ahmed', members: ['Usman Tariq', 'Hamza Ali', 'Ali Hassan', 'Bilal Ahmed', 'Saad Ahmed', 'Danish Iqbal', 'Talha Mirza', 'Omar Sheikh', 'Zainab Farooq', 'Daniyal Shah', 'Ali Raza'], stats: { played: 41, wins: 25, losses: 14, draws: 2 } },
  { name: 'Islamabad United', sportId: 'sport_futsal', captain: 'Talha Mirza', members: ['Daniyal Shah', 'Hamza Ali', 'Bilal Ahmed', 'Saad Ahmed', 'Usman Tariq', 'Ali Hassan', 'Omar Sheikh'], stats: { played: 24, wins: 12, losses: 10, draws: 2 } },
  { name: 'Satellite Town Stars', sportId: 'sport_futsal', captain: 'Zainab Farooq', members: ['Fatima Noor', 'Mehak Siddiqui', 'Maryam Qureshi'], stats: { played: 12, wins: 6, losses: 5, draws: 1 } },
  { name: 'Bahria Bulls', sportId: 'sport_futsal', captain: 'Saad Ahmed', members: ['Hamza Ali', 'Bilal Ahmed', 'Danish Iqbal'], stats: { played: 14, wins: 7, losses: 6, draws: 1 } },
  { name: 'Margalla Mavericks', sportId: 'sport_futsal', captain: 'Ali Hassan', members: ['Omar Sheikh', 'Usman Tariq'], stats: { played: 10, wins: 4, losses: 6, draws: 0 } },
  { name: 'Chaklala Challengers', sportId: 'sport_cricket', captain: 'Maryam Qureshi', members: ['Hira Baig', 'Ayesha Raza', 'Sana Malik'], stats: { played: 16, wins: 8, losses: 8, draws: 0 } },
  { name: 'I-8 Invincibles', sportId: 'sport_cricket', captain: 'Usman Tariq', members: ['Omar Sheikh', 'Ali Raza', 'Talha Mirza'], stats: { played: 19, wins: 11, losses: 8, draws: 0 } },
];

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

/**
 * Eight teams across the six sports. The demo captain runs one, the demo player is in two, and the demo accounts
 * each have something waiting: requests for the captain to answer, an invitation for the player to accept.
 */
export function createSeedTeams(): SeedTeams {
  const out: SeedTeams = { teams: [], members: [], requests: [], invitations: [] };
  const idOf = (name: string) => (name === '@demo' ? DEMO_PLAYER : playerIdFor(name));

  SPECS.forEach((spec, i) => {
    const id = `team_${String(i + 1).padStart(3, '0')}`;
    out.teams.push({ id, name: spec.name, captain_id: idOf(spec.captain), created_at: daysAgo(200 - i * 17), sportId: spec.sportId, stats: spec.stats });
    [spec.captain, ...spec.members].forEach((name, j) => out.members.push({ id: `tm_${id}_${j}`, team_id: id, player_id: idOf(name) }));
  });

  const strikers = 'team_001';
  ['Hira Baig', 'Maryam Qureshi'].forEach((name, i) => out.requests.push({ id: `treq_${i}`, team_id: strikers, player_id: playerIdFor(name), status: 'pending', created_at: daysAgo(i + 1) }));
  out.requests.push({ id: 'treq_demo', team_id: 'team_008', player_id: DEMO_PLAYER, status: 'pending', created_at: daysAgo(2) }); // the demo player is waiting on United
  out.invitations.push({ id: 'tinv_demo', team_id: 'team_007', player_id: DEMO_PLAYER, invited_by: playerIdFor('Fahad Ahmed'), created_at: daysAgo(1) }); // Royals invited the demo player
  out.invitations.push({ id: 'tinv_other', team_id: strikers, player_id: playerIdFor('Sana Malik'), invited_by: playerIdFor('Usman Malik'), created_at: daysAgo(3) }); // the captain has one invite out
  return out;
}
