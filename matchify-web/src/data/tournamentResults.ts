// Results entered by owners during this session, added on top of each team's seeded record so teams show a real
// win/loss as tournaments are played. (Kept in its own module so the team service can read it without importing the
// tournament service, which would be a circular dependency.)
export interface RecordDelta {
  played: number;
  wins: number;
  losses: number;
}

export const teamRecords = new Map<string, RecordDelta>();

function bump(teamId: string, won: boolean): void {
  const current = teamRecords.get(teamId) ?? { played: 0, wins: 0, losses: 0 };
  teamRecords.set(teamId, { played: current.played + 1, wins: current.wins + (won ? 1 : 0), losses: current.losses + (won ? 0 : 1) });
}

export function recordGame(winnerId: string, loserId: string): void {
  bump(winnerId, true);
  bump(loserId, false);
}
