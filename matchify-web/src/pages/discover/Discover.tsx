import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { List, Map as MapIcon, SearchX, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { AdvertStrip } from '@/components/adverts/AdvertStrip';
import { DiscoverFilters } from '@/components/discover/DiscoverFilters';
import { DiscoverMapView } from '@/components/discover/DiscoverMapView';
import { FacilityCard } from '@/components/discover/FacilityCard';
import { LocationPicker } from '@/components/discover/LocationPicker';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useUserLocation } from '@/hooks/useUserLocation';
import { useAuth } from '@/hooks/useAuth';
import { DEFAULT_DISCOVER_PAGE_SIZE, discoveryService } from '@/services/discoveryService';
import type { DiscoverFilterState, DiscoverQuery, DiscoverResult, DiscoverSort } from '@/types';

const defaultFilters: DiscoverFilterState = {
  search: '',
  sportId: 'all',
  region: 'all',
  maxPrice: 'any',
  minRating: 'any',
  hasOpenSlots: false,
  maxDistanceKm: 'any',
  amenities: [],
  sort: 'recommended',
};

/** The next distance to offer when a radius finds nothing (5 → 10 → 20 → 50 km). */
const wider = (km: number): number | null => [10, 20, 50].find((n) => n > km) ?? null;

const SORTS: readonly DiscoverSort[] = ['recommended', 'rating', 'price_asc', 'price_desc', 'distance'];
const sortParam = (v: string | null): DiscoverSort | null => (v && (SORTS as readonly string[]).includes(v) ? (v as DiscoverSort) : null);

export function Discover() {
  const { user } = useAuth();
  const { location, locating, error: locationError, setLocation, locateDevice } = useUserLocation();
  // List or map; kept in the URL so the back button and shared links keep the view.
  const [params, setParams] = useSearchParams();
  // A link may ask for an order (the assistant's "Cheapest first" opens /discover?sort=price_asc).
  const linkedSort = sortParam(params.get('sort'));
  const [filters, setFilters] = useState<DiscoverFilterState>(() => ({ ...defaultFilters, sort: linkedSort ?? defaultFilters.sort }));
  const [page, setPage] = useState(1);
  // Following such a link while already on Discover changes the order too (adjusted while rendering, not in an effect).
  const [seenSort, setSeenSort] = useState(linkedSort);
  if (linkedSort !== seenSort) {
    setSeenSort(linkedSort);
    if (linkedSort) setFilters((f) => ({ ...f, sort: linkedSort }));
  }
  const view: 'list' | 'map' = params.get('view') === 'map' ? 'map' : 'list';
  const setView = (v: 'list' | 'map') =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === 'map') next.set('view', 'map');
        else next.delete('view');
        return next;
      },
      { replace: true }
    );
  const debouncedSearch = useDebouncedValue(filters.search, 300);

  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Distance filtering/sorting only make sense once we know where the player is.
  const lat = location?.lat;
  const lng = location?.lng;
  const origin = useMemo(() => (lat !== undefined && lng !== undefined ? { lat, lng } : undefined), [lat, lng]);
  const effectiveSort = filters.sort === 'distance' && !origin ? 'recommended' : filters.sort;
  const effectiveDistance = origin ? filters.maxDistanceKm : 'any';

  const query = useMemo<DiscoverQuery>(
    () => ({
      search: debouncedSearch,
      sportId: filters.sportId,
      region: filters.region,
      maxPrice: filters.maxPrice === 'any' ? undefined : filters.maxPrice,
      minRating: filters.minRating === 'any' ? undefined : filters.minRating,
      hasOpenSlots: filters.hasOpenSlots,
      maxDistanceKm: effectiveDistance === 'any' ? undefined : effectiveDistance,
      amenities: filters.amenities,
      sort: effectiveSort,
      origin,
      page,
      pageSize: DEFAULT_DISCOVER_PAGE_SIZE,
    }),
    [debouncedSearch, filters.sportId, filters.region, filters.maxPrice, filters.minRating, filters.hasOpenSlots, filters.amenities, effectiveDistance, effectiveSort, origin, page]
  );
  const queryKey = `${JSON.stringify(query)}#${attempt}`;

  useEffect(() => {
    let active = true;
    if (view === 'map') return;
    discoveryService
      .search(query)
      .then((data) => {
        if (!active) return;
        setResult(data);
        setLoadedKey(queryKey);
        setError(false);
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [query, queryKey, view]);

  const loading = loadedKey !== queryKey && !error;

  const patchFilters = useCallback((patch: Partial<DiscoverFilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  }, []);

  const hasFilters =
    filters.search !== '' || filters.sportId !== 'all' || filters.region !== 'all' || filters.maxPrice !== 'any' || filters.minRating !== 'any' || filters.hasOpenSlots || filters.maxDistanceKm !== 'any' || filters.amenities.length > 0 || filters.sort !== 'recommended';

  function clearFilters() {
    setFilters(defaultFilters);
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Discover</h1>
        <p className="mt-1 text-sm text-text-muted">Find indoor courts in Islamabad and Rawalpindi.</p>
        <p className="mt-1 text-sm text-text-muted">
          These venues are listed on Matchify and can be booked.{' '}
          <Link to="/explore" className="font-medium text-brand hover:underline">
            Explore other sports places on the map
          </Link>{' '}
          (not bookable here).
        </p>
        {(user?.role === 'player' || user?.role === 'team_captain') && (
          <Link to="/recommendations" className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-selected px-4 py-2 text-sm font-semibold text-on-selected shadow-[var(--brand-glow)] hover:bg-brand-dim hover:text-on-brand dark:hover:bg-brand">
            <Sparkles size={15} aria-hidden="true" /> Picked for you
          </Link>
        )}
      </div>

      <LocationPicker
        location={location}
        locating={locating}
        error={locationError}
        onSelect={(l) => {
          setLocation(l);
          setPage(1);
        }}
        onLocateDevice={locateDevice}
      />

      <DiscoverFilters filters={filters} onChange={patchFilters} hasOrigin={!!origin} hasFilters={hasFilters} onClear={clearFilters} />

      {(user?.role === 'player' || user?.role === 'team_captain') && view === 'list' && <AdvertStrip />}

      <div className="flex justify-end">
        <div role="group" aria-label="View" className="inline-flex rounded-xl border border-border bg-surface p-1">
          {(
            [
              ['list', 'List', List],
              ['map', 'Map', MapIcon],
            ] as const
          ).map(([v, label, Icon]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={[
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand',
                view === v ? 'bg-surface-raised text-text' : 'text-text-muted hover:text-text',
              ].join(' ')}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === 'map' ? (
        <DiscoverMapView query={query} origin={origin} />
      ) : error ? (
        <ErrorState title="We couldn't load facilities" onRetry={() => { setError(false); setAttempt((a) => a + 1); }} />
      ) : !result ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading facilities">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      ) : result.total === 0 ? (
        query.maxDistanceKm !== undefined && wider(query.maxDistanceKm) !== null ? (
          <EmptyState
            icon={SearchX}
            title={`No facilities within ${query.maxDistanceKm} km`}
            description="Widen the search, or clear the filters to see everything."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => patchFilters({ maxDistanceKm: wider(query.maxDistanceKm!)! })}>Try {wider(query.maxDistanceKm)} km</Button>
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              </div>
            }
          />
        ) : (
          <EmptyState
            icon={SearchX}
            title="No facilities match these filters"
            description="Try a different sport, a wider area, or fewer filters."
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        )
      ) : (
        <>
          <h2 className="sr-only">Facilities</h2>
          <p className="text-sm text-text-muted" aria-live="polite">
            {result.total} {result.total === 1 ? 'facility' : 'facilities'} found
          </p>
          <div className={['grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 xl:grid-cols-3', loading ? 'opacity-60' : ''].join(' ')} aria-busy={loading}>
            {result.data.map((f) => (
              <FacilityCard key={f.id} facility={f} />
            ))}
          </div>
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={setPage} itemLabel="facilities" />
        </>
      )}
    </div>
  );
}
