import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StarRating } from '@/components/ui/StarRating';
import { AvailabilityPanel, CourtList, FacilityInfo, ReviewsSection } from '@/components/facility/FacilitySections';
import { useAuth } from '@/hooks/useAuth';
import { useUserLocation } from '@/hooks/useUserLocation';
import { ApiRequestError } from '@/services/api';
import { discoveryService } from '@/services/discoveryService';
import { reviewService } from '@/services/reviewService';
import { ReviewModal } from '@/components/profile/ReviewParts';
import { useToast } from '@/hooks/useToast';
import { formatPKR } from '@/utils/formatters';
import { formatDistance, haversineKm } from '@/utils/geo';
import type { FacilityDetail as FacilityDetailData } from '@/types';

type State = { id: string; status: 'ready'; facility: FacilityDetailData } | { id: string; status: 'notfound' | 'error' };

const backLink = (
  <Link to="/discover" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> All facilities
  </Link>
);

export function FacilityDetail() {
  const { id = '' } = useParams();
  const { location } = useUserLocation();
  const { user } = useAuth();
  const toast = useToast();
  const [reviewing, setReviewing] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    discoveryService
      .getFacility(id, user ?? undefined)
      .then((facility) => active && setState({ id, status: 'ready', facility }))
      .catch((err) => {
        if (!active) return;
        setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' });
      });
    return () => {
      active = false;
    };
  }, [id, user, attempt]);

  const current = state?.id === id ? state : null;

  if (!current) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading facility">
        {backLink}
        <Skeleton className="h-44" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (current.status !== 'ready') {
    return (
      <div className="flex flex-col gap-6">
        {backLink}
        {current.status === 'notfound' ? (
          <ErrorState title="Facility not found" description="This facility may no longer be available, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this facility" onRetry={() => { setState(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const f = current.facility;
  const distance =
    location && f.latitude !== undefined && f.longitude !== undefined ? haversineKm(location, { lat: f.latitude, lng: f.longitude }) : undefined;

  return (
    <div className="flex flex-col gap-6">
      {backLink}

      <section className="overflow-hidden rounded-2xl border border-border bg-surface">
        <div className="flex h-40 items-end bg-gradient-to-br from-brand/30 via-surface-hover to-surface-raised p-5 sm:h-48">
          <span className="font-display text-6xl font-extrabold text-text/10" aria-hidden="true">
            {f.name
              .split(' ')
              .map((w) => w[0])
              .slice(0, 2)
              .join('')}
          </span>
        </div>
        <div className="p-5 sm:p-6">
          <h1 className="text-2xl text-text">{f.name}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-muted">
            <span className="flex items-center gap-1">
              <MapPin size={14} /> {f.area}, {f.region}
            </span>
            {distance !== undefined && <span>{formatDistance(distance)} from {location?.label}</span>}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex items-center gap-2 text-sm text-text">
              <StarRating rating={f.rating} size={15} /> {f.rating.toFixed(1)} <span className="text-text-muted">({f.reviewsCount} reviews)</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {f.sports.map((s) => (
                <Badge key={s.id}>{s.name}</Badge>
              ))}
            </div>
          </div>
          <Link to={`/book/${f.id}`} className="mt-5 inline-flex h-11 items-center rounded-xl bg-brand px-6 text-sm font-semibold text-ink transition-colors hover:bg-brand-dim">
            Book a court
          </Link>
          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-text-muted">Courts</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text">{f.courtsCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">From</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text">{formatPKR(f.startingPricePerHour)} / hr</dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-xs text-text-muted">Today</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text">{f.openSlotsToday > 0 ? `${f.openSlotsToday} slots open` : 'No more slots today'}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {f.description && (
            <section aria-label="About">
              <h2 className="mb-2 text-lg text-text">About</h2>
              <p className="text-sm leading-relaxed text-text-muted">{f.description}</p>
            </section>
          )}
          <CourtList courts={f.courts} />
          <AvailabilityPanel facilityId={f.id} courts={f.courts} />
          <ReviewsSection facility={f} onWrite={() => setReviewing(true)} />
        </div>
        <aside aria-label="Facility information" className="flex flex-col gap-6">
          <FacilityInfo facility={f} />
        </aside>
      </div>

      {reviewing && (
        <ReviewModal
          playerName={f.name}
          onClose={() => setReviewing(false)}
          onSubmit={async (rating, comment) => {
            if (!user) return;
            await reviewService.create(user, f.id, { rating, comment });
            toast({ title: 'Review posted', description: `Thanks for rating ${f.name}.`, tone: 'success' });
            setAttempt((a) => a + 1);
          }}
        />
      )}
    </div>
  );
}
