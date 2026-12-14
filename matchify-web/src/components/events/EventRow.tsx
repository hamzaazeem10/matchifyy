import { Link } from 'react-router-dom';
import { MapPin, Trophy, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import type { UpcomingEvent } from '@/types';

const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y!, m! - 1, d);
  return { number: d, month: date.toLocaleDateString('en-GB', { month: 'short' }), weekday: date.toLocaleDateString('en-GB', { weekday: 'short' }) };
};

function when(e: UpcomingEvent): string {
  if (e.startTime && e.endTime) return `${formatDateLabel(e.date)}, ${formatTimeRange(e.startTime, e.endTime)}`;
  if (e.endDate && e.endDate !== e.date) return `${formatDateLabel(e.date)} to ${formatDateLabel(e.endDate)}`;
  return formatDateLabel(e.date);
}

/** What someone can do about it, in words: the room left, or where it stands. */
function roomLeft(e: UpcomingEvent): string {
  const left = Math.max(0, e.capacity - e.filled);
  if (e.state === 'in_progress') return 'Under way';
  if (e.state === 'closed') return e.kind === 'tournament' ? 'Registration closed' : 'Full';
  return e.kind === 'tournament' ? `${left} team ${left === 1 ? 'place' : 'places'} left` : `${left} ${left === 1 ? 'spot' : 'spots'} left`;
}

/** One tournament or match, as a row with its date on the left. The whole row opens it. */
export function EventRow({ event: e, compact = false }: { event: UpcomingEvent; compact?: boolean }) {
  const d = day(e.date);
  const Icon = e.kind === 'tournament' ? Trophy : Users;
  return (
    <article className={['lift group relative flex items-center gap-4 rounded-2xl border border-border', compact ? 'bg-surface-raised p-3' : 'bg-surface p-4 shadow-[var(--card-shadow)]'].join(' ')}>
      <div className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-brand-soft py-1.5 text-brand" aria-hidden="true">
        <span className="text-[11px] font-semibold uppercase">{d.weekday}</span>
        <span className="font-display text-2xl font-bold leading-none tabular-nums">{d.number}</span>
        <span className="text-[11px] font-semibold uppercase">{d.month}</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-xs text-text-muted">
          <Icon size={13} aria-hidden="true" className="text-brand" />
          {e.kind === 'tournament' ? 'Tournament' : 'Match'} · {e.sportName}
        </p>
        <h3 className="truncate text-sm font-semibold text-text sm:text-base">
          <Link to={e.path} className="after:absolute after:inset-0 hover:text-brand">
            {e.title}
          </Link>
        </h3>
        <p className="mt-0.5 text-xs text-text-muted">{when(e)}</p>
        {!compact && (
          <p className="mt-0.5 flex items-center gap-1 text-xs text-text-muted">
            <MapPin size={12} aria-hidden="true" className="shrink-0" />
            <span className="truncate">
              {e.facilityName}, {e.area}
            </span>
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {e.mine && (
          <Badge tone="brand" dot>
            You’re in
          </Badge>
        )}
        <span className={['text-xs', e.state === 'open' ? 'font-medium text-brand' : 'text-text-muted'].join(' ')}>{roomLeft(e)}</span>
      </div>
    </article>
  );
}
