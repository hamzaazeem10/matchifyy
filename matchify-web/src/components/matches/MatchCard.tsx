import { Link } from 'react-router-dom';
import { Clock, MapPin, User } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { PlayersProgress, SkillBadge } from '@/components/matches/MatchBits';
import { matchStatusText } from '@/utils/matchStatus';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import type { MatchSummary } from '@/types';

function RelationBadge({ match }: { match: MatchSummary }) {
  if (match.relation === 'organizer')
    return (
      <Badge tone="brand" dot>
        You’re organising
      </Badge>
    );
  if (match.relation === 'player')
    return (
      <Badge tone="info" dot>
        You’re in
      </Badge>
    );
  if (match.relation === 'requested')
    return (
      <Badge tone="warning" dot>
        Request pending
      </Badge>
    );
  return null;
}

export function MatchCard({ match: m }: { match: MatchSummary }) {
  const status = matchStatusText(m);
  const inactive = m.lifecycle !== 'scheduled';
  return (
    <Link
      to={`/matches/${m.id}`}
      className={[
        'group flex flex-col rounded-2xl border border-border bg-surface p-5 transition-all hover:-translate-y-0.5 hover:border-brand/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        inactive ? 'opacity-75' : '',
      ].join(' ')}
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${m.title}, ${formatDateLabel(m.date)} ${formatTimeRange(m.startTime, m.endTime)}`}. </span>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{m.sportName}</Badge>
        <SkillBadge level={m.skillLevel} />
        <RelationBadge match={m} />
        {m.pendingRequestsCount > 0 && <Badge tone="warning">{m.pendingRequestsCount} {m.pendingRequestsCount === 1 ? 'request' : 'requests'}</Badge>}
      </div>

      <h3 className="mt-3 text-[15px] text-text group-hover:text-brand">{m.title}</h3>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-text-muted">
        <li className="flex items-center gap-1.5">
          <MapPin size={12} /> {m.facilityName} · {m.area}, {m.region}
        </li>
        <li className="flex items-center gap-1.5">
          <Clock size={12} /> {formatDateLabel(m.date)}, {formatTimeRange(m.startTime, m.endTime)}
        </li>
        <li className="flex items-center gap-1.5">
          <User size={12} /> Organised by {m.organizerName}
        </li>
      </ul>

      <div className="mt-4">
        <PlayersProgress count={m.playersCount} max={m.maxPlayers} />
        <p className={['mt-1.5 text-xs font-medium', status.tone].join(' ')}>{status.text}</p>
      </div>
    </Link>
  );
}
