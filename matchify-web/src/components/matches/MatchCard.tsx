import { Link } from 'react-router-dom';
import { Clock, MapPin, User } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { PlayersProgress, SkillBadge } from '@/components/matches/MatchBits';
import { matchStatusText } from '@/utils/matchStatus';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import { sportImage } from '@/utils/sportImages';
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
        'group flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-2 transition-all hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-22px_rgba(11,13,7,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        inactive ? 'opacity-75' : '',
      ].join(' ')}
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${m.title}, ${formatDateLabel(m.date)} ${formatTimeRange(m.startTime, m.endTime)}`}. </span>
      <div className="relative h-28 overflow-hidden rounded-[20px] bg-pitch-deep">
        <img src={sportImage(m.sportName)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/70 to-black/10" />
        <div aria-hidden="true" className="absolute left-3 top-3 flex w-14 flex-col items-center overflow-hidden rounded-xl bg-white text-[#0b0d07]">
          <span className="w-full bg-[#b4471e] not-dark:bg-brand py-0.5 text-center text-[10px] font-bold uppercase tracking-wider text-white">
            {new Date(`${m.date}T00:00:00`).toLocaleDateString('en-PK', { month: 'short' })}
          </span>
          <span className="font-display text-2xl font-bold leading-8">{new Date(`${m.date}T00:00:00`).getDate()}</span>
        </div>
        <span className="absolute bottom-3 right-3 rounded-full bg-white/15 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-wider text-white ring-1 ring-white/25 backdrop-blur">
          {m.sportName}
        </span>
      </div>
      <div className="flex flex-1 flex-col px-3 pb-3 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <SkillBadge level={m.skillLevel} />
        <RelationBadge match={m} />
        {m.pendingRequestsCount > 0 && <Badge tone="warning">{m.pendingRequestsCount} {m.pendingRequestsCount === 1 ? 'request' : 'requests'}</Badge>}
      </div>

      <h3 className="mt-3 font-display text-lg font-semibold uppercase leading-tight text-text group-hover:text-brand">{m.title}</h3>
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

      <div className="mt-auto pt-4">
        <PlayersProgress count={m.playersCount} max={m.maxPlayers} />
        <p className={['mt-1.5 text-xs font-medium', status.tone].join(' ')}>{status.text}</p>
      </div>
      </div>
    </Link>
  );
}
