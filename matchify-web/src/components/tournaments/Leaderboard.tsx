import { Trophy } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Link } from 'react-router-dom';
import { useLoad } from '@/hooks/useLoad';
import { tournamentService } from '@/services/tournamentService';
import type { LeaderboardRow } from '@/types';

/** Teams ranked across every tournament and league: titles first, then wins and goal difference. */
export function Leaderboard({ sportId }: { sportId: string }) {
  const { state, reload } = useLoad<LeaderboardRow[]>(() => tournamentService.leaderboard(sportId), sportId);
  return (
    <Card>
      <CardHeader title="Leaderboard" description="Titles first, then wins and goal difference, across every tournament and league" />
      {state.status === 'error' ? (
        <ErrorState title="We couldn't load the leaderboard" onRetry={reload} />
      ) : state.status !== 'ready' ? (
        <Skeleton className="h-40" />
      ) : state.data.length === 0 ? (
        <p className="text-sm text-text-muted">No games have been played yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-text-faint">
                <th scope="col" className="py-2 pr-2 font-medium">#</th>
                <th scope="col" className="py-2 pr-2 font-medium">Team</th>
                <th scope="col" className="py-2 pr-2 text-right font-medium" title="Titles">Titles</th>
                <th scope="col" className="py-2 pr-2 text-right font-medium" title="Games played">P</th>
                <th scope="col" className="py-2 pr-2 text-right font-medium" title="Won">W</th>
                <th scope="col" className="py-2 pr-2 text-right font-medium" title="Drawn">D</th>
                <th scope="col" className="py-2 pr-2 text-right font-medium" title="Lost">L</th>
                <th scope="col" className="py-2 text-right font-medium" title="Goal difference">GD</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((r) => (
                <tr key={r.teamId} className="border-b border-border last:border-0">
                  <td className="py-2 pr-2 tabular-nums text-text-muted">{r.rank}</td>
                  <td className="py-2 pr-2">
                    <Link to={`/teams/${r.teamId}`} className="font-medium text-text hover:text-brand">
                      {r.teamName}
                    </Link>
                    <span className="ml-2 text-xs text-text-faint">{r.sportName}</span>
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">
                    {r.titles > 0 ? (
                      <span className="inline-flex items-center gap-1 text-warning">
                        <Trophy size={12} aria-hidden="true" /> {r.titles}
                      </span>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{r.played}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{r.won}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{r.drawn}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{r.lost}</td>
                  <td className="py-2 text-right tabular-nums">{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
