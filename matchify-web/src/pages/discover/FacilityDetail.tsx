import { useEffect, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Lock, MapPin } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StarRating } from '@/components/ui/StarRating';
import { AvailabilityPanel, CourtList, FacilityInfo, ReviewsSection } from '@/components/facility/FacilitySections';
import { GettingThere } from '@/components/facility/GettingThere';
import { useAuth } from '@/hooks/useAuth';
import { useUserLocation } from '@/hooks/useUserLocation';
import { ApiRequestError } from '@/services/api';
import { discoveryService } from '@/services/discoveryService';
import { reviewService } from '@/services/reviewService';
import { ReviewModal } from '@/components/profile/ReviewParts';
import { VenueRivalries } from '@/components/ai/VenueRivalries';
import { useToast } from '@/hooks/useToast';
import { formatPKR } from '@/utils/formatters';
import { formatDistance, haversineKm } from '@/utils/geo';
import { sportImage } from '@/utils/sportImages';
import type { FacilityDetail as FacilityDetailData } from '@/types';

type State = { id: string; status: 'ready'; facility: FacilityDetailData } | { id: string; status: 'notfound' | 'error' };

const backLink = (
  <Link to="/discover" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> All facilities
  </Link>
);

export function FacilityDetail() {
  const { id = '' } = useParams();
  // A link can open the availability on a given day (the assistant's venue buttons send ?date=YYYY-MM-DD).
  const [params] = useSearchParams();
  const linkedDate = params.get('date');
  const where = useUserLocation();
  const { location } = where;
  const { user } = useAuth();
  const here = useLocation();
  // The page is public and read-only; booking is for player accounts (the /book route and the API both check).
  const canBook = user?.role === 'player' || user?.role === 'team_captain';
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
      <div className="flex flex-col gap-6" role="group" aria-busy="true" aria-label="Loading facility">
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

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Product-page style: a big photo with the name on it, and a booking card beside it. */}
        <div className="relative min-h-[300px] overflow-hidden rounded-3xl bg-pitch-deep sm:min-h-[360px]">
          <img src={sportImage(f.sports[0]?.name)} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/5" />
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8">
            <div className="flex flex-wrap gap-1.5">
              {f.sports.map((s) => (
                <span key={s.id} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white ring-1 ring-white/25 backdrop-blur">
                  {s.name}
                </span>
              ))}
            </div>
            <h1 className="display mt-4 text-4xl text-white sm:text-6xl">{f.name}</h1>
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/80">
              <span className="flex items-center gap-1">
                <MapPin size={14} /> {f.area}, {f.region}
              </span>
              {distance !== undefined && <span>{formatDistance(distance)} from {location?.label} (straight line)</span>}
              <span className="flex items-center gap-2 text-white">
                <StarRating rating={f.rating} size={15} className="text-[#f2c14e]" /> {f.rating.toFixed(1)} <span className="text-white/70">({f.reviewsCount} reviews)</span>
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-col rounded-3xl border border-border bg-surface p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-text-faint">Courts from</p>
          <p className="mt-1 font-display text-4xl font-bold text-text">
            {formatPKR(f.startingPricePerHour)}
            <span className="ml-1 font-body text-sm font-normal text-text-muted">/ hr</span>
          </p>
          <dl className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-surface-raised p-3">
              <dt className="text-xs text-text-muted">Courts</dt>
              <dd className="mt-0.5 font-display text-xl font-semibold text-text">{f.courtsCount}</dd>
            </div>
            <div className="rounded-2xl bg-surface-raised p-3">
              <dt className="text-xs text-text-muted">From</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text">{formatPKR(f.startingPricePerHour)} / hr</dd>
            </div>
            <div className="col-span-2 rounded-2xl bg-surface-raised p-3">
              <dt className="text-xs text-text-muted">Today</dt>
              <dd className={['mt-0.5 text-sm font-semibold', f.openSlotsToday > 0 ? 'text-brand' : 'text-text'].join(' ')}>{f.openSlotsToday > 0 ? `${f.openSlotsToday} slots open` : 'No more slots today'}</dd>
            </div>
          </dl>
          {canBook ? (
            <Link to={`/book/${f.id}`} className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand text-sm font-semibold uppercase tracking-wide text-on-brand transition-colors hover:bg-brand-dim">
              Book a court
            </Link>
          ) : !user ? (
            <>
              <Link
                to="/login"
                state={{ from: `${here.pathname}${here.search}` }}
                className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand text-sm font-semibold uppercase tracking-wide text-on-brand transition-colors hover:bg-brand-dim"
              >
                <Lock size={15} aria-hidden="true" /> Sign in to book
              </Link>
              <p className="mt-2 text-center text-xs text-text-muted">
                No account?{' '}
                <Link to="/register" className="font-medium text-brand hover:underline">
                  Sign up
                </Link>
              </p>
            </>
          ) : (
            <p className="mt-6 rounded-2xl bg-surface-raised p-3 text-center text-xs text-text-muted">Booking is for player accounts.</p>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {f.description && (
            <section aria-label="About">
              <h2 className="mb-2 text-xl font-semibold uppercase text-text">About</h2>
              <p className="text-sm leading-relaxed text-text-muted">{f.description}</p>
            </section>
          )}
          <GettingThere facility={f} where={where} />
          <CourtList courts={f.courts} />
          <AvailabilityPanel key={`${f.id}|${linkedDate ?? ''}`} facilityId={f.id} courts={f.courts} initialDate={linkedDate} canBook={canBook} />
          <ReviewsSection facility={f} onWrite={() => setReviewing(true)} />
        </div>
        <aside aria-label="Facility information" className="flex flex-col gap-6">
          <FacilityInfo facility={f} />
          {user && <VenueRivalries facilityId={f.id} />}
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
