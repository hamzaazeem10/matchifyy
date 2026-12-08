import { Link } from 'react-router-dom';
import { Clock, MapPin, Star } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { formatDateLabel, formatPKR, formatTime12 } from '@/utils/formatters';
import { formatDistance } from '@/utils/geo';
import type { DiscoverFacility } from '@/types';

function availabilityLine(f: DiscoverFacility): { text: string; tone: string } {
  if (f.openSlotsToday > 0) return { text: `${f.openSlotsToday} ${f.openSlotsToday === 1 ? 'slot' : 'slots'} open today`, tone: 'text-brand' };
  if (f.nextSlot) return { text: `Next: ${formatDateLabel(f.nextSlot.date)}, ${formatTime12(f.nextSlot.startTime)}`, tone: 'text-text-muted' };
  return { text: 'No open slots this week', tone: 'text-text-faint' };
}

export function FacilityCard({ facility: f }: { facility: DiscoverFacility }) {
  const availability = availabilityLine(f);
  return (
    <Link
      to={`/discover/${f.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface transition-all hover:-translate-y-0.5 hover:border-brand/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${f.name}, ${f.area}, ${f.region}`}. </span>
      <div className="relative flex h-28 items-end bg-gradient-to-br from-brand/25 via-surface-hover to-surface-raised p-3">
        <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-ink/70 px-2.5 py-1 text-xs text-warning">
          <Star size={12} fill="currentColor" /> {f.rating.toFixed(1)} <span className="text-text-faint">({f.reviewsCount})</span>
        </span>
        {f.distanceKm !== undefined && <span className="absolute right-3 top-3 rounded-full bg-ink/70 px-2.5 py-1 text-xs text-text">{formatDistance(f.distanceKm)} away</span>}
        <span className="font-display text-3xl font-extrabold text-text/15" aria-hidden="true">
          {f.name
            .split(' ')
            .map((w) => w[0])
            .slice(0, 2)
            .join('')}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-[15px] text-text group-hover:text-brand">{f.name}</h3>
        <p className="mt-1 flex items-center gap-1 text-xs text-text-muted">
          <MapPin size={12} /> {f.area}, {f.region}
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {f.sports.map((s) => (
            <Badge key={s.id}>{s.name}</Badge>
          ))}
        </div>
        <div className="mt-auto flex items-end justify-between gap-3 pt-4">
          <p className="text-xs text-text-muted">
            From <span className="text-sm font-semibold text-text">{formatPKR(f.startingPricePerHour)}</span> / hr
          </p>
          <p className={['flex items-center gap-1 text-xs', availability.tone].join(' ')}>
            <Clock size={12} /> {availability.text}
          </p>
        </div>
      </div>
    </Link>
  );
}
