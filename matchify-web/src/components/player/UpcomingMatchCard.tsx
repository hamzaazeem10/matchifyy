import { Link } from 'react-router-dom';
import { Swords } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { formatDateLabel, formatTime12 } from '@/utils/formatters';
import type { PlayerUpcomingMatch } from '@/types';

export function UpcomingMatchCard({ match }: { match: PlayerUpcomingMatch | null }) {
  const needed = match ? match.playersRequired - match.playersJoined : 0;
  const percent = match ? Math.round((match.playersJoined / match.playersRequired) * 100) : 0;

  return (
    <Card className="flex flex-col">
      <CardHeader title="Upcoming match" description="The next game you're playing" />
      {!match ? (
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <Swords size={26} className="mb-3 text-text-faint" />
          <p className="text-sm text-text">No upcoming matches</p>
          <p className="mt-1 text-xs text-text-muted">Join a match and it will show up here.</p>
          <Link to="/matches" className="mt-3 text-sm text-brand hover:underline">
            Find a match
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-lg font-bold text-text">{match.sportName}</p>
              <p className="text-sm text-text-muted">
                {match.facilityName} · {match.courtName}
              </p>
            </div>
            <Badge tone="info">{match.skillLevel}</Badge>
          </div>

          <p className="text-sm text-text">
            {formatDateLabel(match.date)} · {formatTime12(match.startTime)}
          </p>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="text-text-muted">
                {match.playersJoined} / {match.playersRequired} players
              </span>
              <span className={needed > 0 ? 'font-medium text-warning' : 'font-medium text-brand'}>
                {needed > 0 ? `${needed} needed` : 'Squad complete'}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Players joined"
              className="h-1.5 overflow-hidden rounded-full bg-border"
            >
              <div className="h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${percent}%` }} />
            </div>
          </div>

          <p className="text-xs text-text-faint">Organised by {match.organizer}</p>
          <Link to={`/matches/${match.id}`} className="text-sm text-brand hover:underline">
            View match
          </Link>
        </div>
      )}
    </Card>
  );
}
