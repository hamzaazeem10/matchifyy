import { useEffect, useState } from 'react';
import { amenityIcon } from '@/utils/amenities';
import { describeDetails } from '@/utils/facilityDetails';
import { Link } from 'react-router-dom';
import { Clock, ExternalLink, MapPin, Phone } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StarRating } from '@/components/ui/StarRating';
import { discoveryService } from '@/services/discoveryService';
import { formatDateLabel, formatPKR, formatRelativeTime, formatTimeRange } from '@/utils/formatters';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { CourtAvailability, FacilityDetail, PlayerCourt } from '@/types';
import { FacilityMap } from '@/components/map/LazyMaps';

export function CourtList({ courts }: { courts: PlayerCourt[] }) {
  return (
    <Card>
      <CardHeader title="Courts" description={`${courts.length} ${courts.length === 1 ? 'court' : 'courts'} you can book`} />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {courts.map((c) => (
          <li key={c.id} className="rounded-xl border border-border bg-surface-raised p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm text-text">{c.name}</h3>
                <p className="mt-0.5 text-xs text-text-muted">
                  {c.isIndoor ? 'Indoor' : 'Outdoor'}
                  {c.surface ? ` · ${c.surface}` : ''}
                  {c.capacity ? ` · up to ${c.capacity} players` : ''}
                </p>
              </div>
              <Badge tone="info">{c.sport.name}</Badge>
            </div>
            {c.description && <p className="mt-2 text-xs text-text-faint">{c.description}</p>}
            <p className="mt-3 text-sm">
              <span className="font-semibold text-text">{formatPKR(c.pricePerHour)}</span>
              <span className="text-xs text-text-muted"> / hour</span>
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

type AvailabilityState = { key: string; status: 'ready'; data: CourtAvailability[] } | { key: string; status: 'error' };

/**
 * `initialDate` (from a link such as the assistant's /discover/:id?date=…) is used only if it is one of the days shown.
 * `canBook`: each slot starts a booking. Otherwise (a visitor, or an account that can't book) the slots are shown
 * read-only.
 */
export function AvailabilityPanel({ facilityId, courts, initialDate, canBook = true }: { facilityId: string; courts: PlayerCourt[]; initialDate?: string | null; canBook?: boolean }) {
  const today = todayISO();
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(today, i));
  const [date, setDate] = useState(() => (initialDate && days.includes(initialDate) ? initialDate : today));
  const [state, setState] = useState<AvailabilityState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${facilityId}|${date}|${attempt}`;

  useEffect(() => {
    let active = true;
    discoveryService
      .getAvailability(facilityId, date)
      .then((data) => active && setState({ key, status: 'ready', data }))
      .catch(() => active && setState({ key, status: 'error' }));
    return () => {
      active = false;
    };
  }, [facilityId, date, key]);

  const current = state?.key === key ? state : null;
  const totalOpen = current?.status === 'ready' ? current.data.reduce((t, c) => t + c.slots.length, 0) : 0;

  return (
    <Card>
      <CardHeader title="Availability" description={canBook ? 'Pick a slot to start your booking. Prices are per slot.' : 'Open slots right now. Prices are per slot. Booking needs a player account.'} />

      <div role="group" aria-label="Choose a date" className="mb-5 flex gap-2 overflow-x-auto pb-1">
        {days.map((d) => (
          <button
            key={d}
            onClick={() => setDate(d)}
            aria-pressed={d === date}
            className={[
              'shrink-0 rounded-xl border px-3.5 py-2 text-sm transition-colors',
              d === date ? 'border-brand/40 bg-brand-soft font-medium text-brand' : 'border-border bg-surface-raised text-text-muted hover:text-text',
            ].join(' ')}
          >
            {formatDateLabel(d)}
          </button>
        ))}
      </div>

      {!current ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading availability">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : current.status === 'error' ? (
        <ErrorState title="We couldn't load availability" onRetry={() => setAttempt((a) => a + 1)} />
      ) : totalOpen === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">No open slots on {formatDateLabel(date)}. Try another day.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {current.data
            .filter((c) => c.slots.length > 0)
            .map((c) => {
              const court = courts.find((x) => x.id === c.courtId);
              return (
                <section key={c.courtId} aria-label={`${court?.name ?? 'Court'} availability`}>
                  <h3 className="mb-2 text-sm text-text">
                    {court?.name} <span className="text-xs text-text-muted">· {court?.sport.name}</span>
                  </h3>
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {c.slots.map((s) => (
                      <li key={s.id}>
                        {canBook ? (
                          <Link
                            to={`/book/${facilityId}?court=${c.courtId}&date=${date}&slot=${s.id}`}
                            aria-label={`Book ${court?.name} ${formatTimeRange(s.startTime, s.endTime)} on ${formatDateLabel(date)}, ${formatPKR(s.price)}`}
                            className="block rounded-xl border border-brand/25 bg-brand-soft/60 px-3 py-2 text-brand transition-colors hover:border-brand/60 hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                          >
                            <span className="block text-xs font-semibold">{formatTimeRange(s.startTime, s.endTime)}</span>
                            <span className="mt-0.5 block text-[11px] tabular-nums opacity-80">{formatPKR(s.price)}</span>
                          </Link>
                        ) : (
                          <div className="rounded-xl border border-border bg-surface-raised px-3 py-2 text-text">
                            <span className="block text-xs font-semibold">{formatTimeRange(s.startTime, s.endTime)}</span>
                            <span className="mt-0.5 block text-[11px] tabular-nums text-text-muted">{formatPKR(s.price)}</span>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
        </div>
      )}
    </Card>
  );
}

export function ReviewsSection({ facility, onWrite }: { facility: FacilityDetail; onWrite: () => void }) {
  return (
    <Card>
      <CardHeader
        title="Reviews"
        description="What players say about this facility"
        action={
          facility.canReview.allowed ? (
            <Button size="sm" onClick={onWrite}>
              Write a review
            </Button>
          ) : undefined
        }
      />
      <div className="mb-5 flex items-center gap-4 rounded-xl border border-border bg-surface-raised p-4">
        <p className="font-display text-4xl font-extrabold text-text">{facility.rating.toFixed(1)}</p>
        <div>
          <StarRating rating={facility.rating} size={16} />
          <p className="mt-1 text-xs text-text-muted">{facility.reviewsCount} reviews</p>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {facility.reviews.map((r) => (
          <li key={r.id} className="py-4 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-text">{r.playerName}</p>
              <p className="text-xs text-text-faint">{formatRelativeTime(r.createdAt)}</p>
            </div>
            <StarRating rating={r.rating} size={12} className="mt-1" />
            {r.comment && <p className="mt-2 text-sm text-text-muted">{r.comment}</p>}
          </li>
        ))}
      </ul>
      {!facility.canReview.allowed && facility.canReview.reason && <p className="mt-4 text-xs text-text-faint">{facility.canReview.reason}</p>}
    </Card>
  );
}

export function FacilityInfo({ facility }: { facility: FacilityDetail }) {
  const details = describeDetails(facility);
  const mapsUrl =
    facility.latitude !== undefined && facility.longitude !== undefined
      ? `https://www.google.com/maps/search/?api=1&query=${facility.latitude},${facility.longitude}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${facility.name}, ${facility.address}`)}`;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Details" />
        <ul className="flex flex-col gap-3 text-sm">
          {/* The backend's line about slot times this week ("Slot times this week: …" or "No slot times set …"). */}
          {facility.openingHours?.trim() && (
            <li className="flex items-start gap-2.5 text-text-muted">
              <Clock size={15} className="mt-0.5 shrink-0 text-text-faint" aria-hidden="true" /> {facility.openingHours}
            </li>
          )}
          <li className="flex items-start gap-2.5 text-text-muted">
            <MapPin size={15} className="mt-0.5 shrink-0 text-text-faint" />{' '}
            {[facility.address, facility.area, facility.region].filter((part, i, all) => part && all.indexOf(part) === i).join(', ')}
          </li>
          <li className="flex items-start gap-2.5">
            <Phone size={15} className="mt-0.5 shrink-0 text-text-faint" />
            <a href={`tel:${facility.phone.replace(/\s/g, '')}`} className="text-brand hover:underline">
              {facility.phone}
            </a>
          </li>
        </ul>
        {facility.latitude !== undefined && facility.longitude !== undefined && (
          <div className="mt-4">
            <FacilityMap point={{ lat: facility.latitude, lng: facility.longitude }} name={facility.name} />
          </div>
        )}
        <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1.5 text-sm text-brand hover:underline">
          Open in Maps <ExternalLink size={13} /> <span className="sr-only">(opens in a new tab)</span>
        </a>
      </Card>

      {facility.amenities.length > 0 && (
        <Card>
          <CardHeader title="Amenities" />
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {facility.amenities.map((a) => {
              const Icon = amenityIcon(a);
              return (
                <li key={a} className="flex items-center gap-2.5 text-sm text-text">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-raised text-brand">
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  {a}
                </li>
              );
            })}
          </ul>
          {details.length > 0 && (
            <dl className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm">
              {details.map((d) => (
                <div key={d.label} className="flex gap-3">
                  <dt className="w-20 shrink-0 text-text-faint">{d.label}</dt>
                  <dd className="min-w-0 text-text">{d.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      )}
    </div>
  );
}
