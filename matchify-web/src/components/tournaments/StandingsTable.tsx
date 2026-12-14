import { Link } from 'react-router-dom';
import type { StandingRow } from '@/types';

/** League table. Position, then the usual columns; the leader is marked in words as well as colour. */
export function StandingsTable({ rows, finished }: { rows: StandingRow[]; finished: boolean }) {
  return (
    <div tabIndex={0} className="relative overflow-x-auto">
      <table className="w-full min-w-[34rem] text-sm">
        <caption className="sr-only">League table: 3 points for a win, 1 for a draw. Ties are split by goal difference, then goals scored.</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-text-faint">
            <th scope="col" className="py-2 pr-2 font-medium">#</th>
            <th scope="col" className="py-2 pr-2 font-medium">Team</th>
            <th scope="col" className="px-2 py-2 text-right font-medium" title="Played"><abbr title="Played">P</abbr></th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Won">W</abbr></th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Drawn">D</abbr></th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Lost">L</abbr></th>
            <th scope="col" className="px-2 py-2 text-right font-medium"><abbr title="Goal difference">GD</abbr></th>
            <th scope="col" className="py-2 pl-2 text-right font-medium"><abbr title="Points">Pts</abbr></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.teamId} className={['border-b border-border last:border-0', i === 0 && r.played > 0 ? 'bg-brand-soft' : ''].join(' ')}>
              <td className="py-2.5 pr-2 tabular-nums text-text-muted">{i + 1}</td>
              <td className="py-2.5 pr-2">
                <Link to={`/teams/${r.teamId}`} className="text-text hover:text-brand">
                  {r.teamName}
                </Link>
                {i === 0 && r.played > 0 && <span className="ml-2 text-xs text-brand">{finished ? 'Champions' : 'Leading'}</span>}
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">{r.played}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{r.won}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{r.drawn}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{r.lost}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td>
              <td className="py-2.5 pl-2 text-right font-semibold tabular-nums text-text">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
