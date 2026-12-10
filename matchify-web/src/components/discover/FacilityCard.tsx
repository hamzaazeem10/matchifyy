import { Link } from 'react-router-dom';
import { Clock, MapPin, Star } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { formatDateLabel, formatPKR, formatTime12 } from '@/utils/formatters';
import { formatDistance } from '@/utils/geo';
import { sportImage } from '@/utils/sportImages';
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
      className="group flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-2 transition-all hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-22px_rgba(11,13,7,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${f.name}, ${f.area}, ${f.region}`}. </span>
      <div className="relative h-40 overflow-hidden rounded-[20px] bg-pitch-deep">
        <img src={sportImage(f.sports[0]?.name)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/35 to-transparent" />
        <span className="absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#0b0d07]">
          <Star size={12} fill="#c9952b" stroke="#c9952b" /> {f.rating.toFixed(1)} <span className="font-normal text-[#5b5f50]">({f.reviewsCount})</span>
        </span>
        {f.distanceKm !== undefined && <span className="absolute right-2.5 top-2.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur">{formatDistance(f.distanceKm)} away</span>}
      </div>

      <div className="flex flex-1 flex-col px-3 pb-3 pt-4">
        <h3 className="font-display text-lg font-semibold uppercase leading-tight text-text group-hover:text-brand">{f.name}</h3>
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
            From <span className="font-display text-base font-semibold text-text">{formatPKR(f.startingPricePerHour)}</span> / hr
          </p>
          <p className={['flex items-center gap-1 text-xs', availability.tone].join(' ')}>
            <Clock size={12} /> {availability.text}
          </p>
        </div>
      </div>
    </Link>
  );
}
