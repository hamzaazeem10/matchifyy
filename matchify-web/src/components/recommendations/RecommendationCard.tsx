import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Clock, MapPin, Star } from 'lucide-react';
import { aiService } from '@/services/aiService';
import { formatPKR } from '@/utils/formatters';
import { formatDistance } from '@/utils/geo';
import { sportImage } from '@/utils/sportImages';
import type { VenueRecommendation } from '@/types';

/**
 * One recommended venue: photo, how well it matches, and the reasons. Every figure shown comes from the venue's own
 * data; where the data is missing the card says so ("No reviews yet", "Price not listed") instead of filling a gap.
 */
export function RecommendationCard({ rec, rank }: { rec: VenueRecommendation; rank: number }) {
  const f = rec.facility;
  const slots = rec.openSlotsInTime ?? rec.openSlots;
  return (
    <Link
      to={`/discover/${f.id}`}
      onClick={() => aiService.track('recommendation', 'opened')}
      className="group flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-2 transition-all hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-22px_rgba(11,13,7,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <span className="sr-only">{`${f.name}, ${f.area}, ${f.region}. `}</span>
      <div className="relative h-36 overflow-hidden rounded-[20px] bg-pitch-deep">
        <img src={sportImage(f.sports[0]?.name)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
        <span aria-hidden="true" className="absolute left-2.5 top-2.5 flex h-7 min-w-7 items-center justify-center rounded-full bg-white px-2 font-display text-sm font-bold text-[#0b0d07]">
          {rank}
        </span>
        {rec.matchScore !== null && (
          <span className="absolute right-2.5 top-2.5 rounded-full bg-[#b4471e] px-2.5 py-1 text-xs font-bold text-white not-dark:bg-brand">
            {rec.matchScore}% match
          </span>
        )}
        <div className="absolute bottom-2.5 left-3 flex flex-wrap gap-1.5">
          {f.sports.map((s) => (
            <span key={s.id} className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white ring-1 ring-white/25 backdrop-blur">
              {s.name}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col px-3 pb-3 pt-4">
        <h3 className="font-display text-lg font-semibold uppercase leading-tight text-text group-hover:text-brand">{f.name}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
          <span className="flex items-center gap-1">
            <MapPin size={12} aria-hidden="true" /> {f.area}, {f.region}
          </span>
          {rec.distanceKm !== undefined && <span>{formatDistance(rec.distanceKm)} away</span>}
        </p>

        <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl bg-surface-raised px-2.5 py-2">
            <dt className="text-text-faint">Rating</dt>
            <dd className="mt-0.5 flex items-center gap-1 font-semibold text-text">
              {f.reviewsCount > 0 ? (
                <>
                  <Star size={12} className="text-warning" fill="currentColor" aria-hidden="true" /> {f.rating.toFixed(1)}
                  <span className="font-normal text-text-faint">({f.reviewsCount})</span>
                </>
              ) : (
                <span className="font-normal text-text-muted">No reviews yet</span>
              )}
            </dd>
          </div>
          <div className="rounded-xl bg-surface-raised px-2.5 py-2">
            <dt className="text-text-faint">From</dt>
            <dd className="mt-0.5 font-semibold text-text">
              {f.startingPricePerHour > 0 ? <>{formatPKR(f.startingPricePerHour)}<span className="font-normal text-text-faint">/hr</span></> : <span className="font-normal text-text-muted">Price not listed</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-surface-raised px-2.5 py-2">
            <dt className="text-text-faint">Open</dt>
            <dd className="mt-0.5 flex items-center gap-1 font-semibold text-text">
              <Clock size={12} aria-hidden="true" /> {slots} {slots === 1 ? 'slot' : 'slots'}
            </dd>
          </div>
        </dl>

        {rec.reasons.length > 0 && (
          <div className="mt-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-faint">Why it’s here</p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {rec.reasons.slice(0, 4).map((r) => (
                <li key={r} className="flex items-start gap-1.5 text-sm text-text">
                  <Check size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" /> {r}
                </li>
              ))}
            </ul>
          </div>
        )}

        <span className="mt-auto flex items-center justify-end gap-1 pt-4 text-sm font-semibold text-brand">
          View and book <ArrowUpRight size={15} aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}
