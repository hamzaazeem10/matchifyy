import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { List, Map as MapIcon, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { DiscoverFilters } from '@/components/discover/DiscoverFilters';
import { DiscoverMapView } from '@/components/discover/DiscoverMapView';
import { FacilityCard } from '@/components/discover/FacilityCard';
import { LocationPicker } from '@/components/discover/LocationPicker';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useUserLocation } from '@/hooks/useUserLocation';
import { DEFAULT_DISCOVER_PAGE_SIZE, discoveryService } from '@/services/discoveryService';
import type { DiscoverFilterState, DiscoverQuery, DiscoverResult } from '@/types';

const defaultFilters: DiscoverFilterState = {
  search: '',
  sportId: 'all',
  region: 'all',
  maxPrice: 'any',
  minRating: 'any',
  hasOpenSlots: false,
  maxDistanceKm: 'any',
  sort: 'recommended',
};

export function Discover() {
  const { location, locating, error: locationError, setLocation, locateDevice } = useUserLocation();
  const [filters, setFilters] = useState<DiscoverFilterState>(defaultFilters);
  const [page, setPage] = useState(1);
  // List or map; kept in the URL so the back button and shared links keep the view.
  const [params, setParams] = useSearchParams();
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
      sort: effectiveSort,
      origin,
      page,
      pageSize: DEFAULT_DISCOVER_PAGE_SIZE,
    }),
    [debouncedSearch, filters.sportId, filters.region, filters.maxPrice, filters.minRating, filters.hasOpenSlots, effectiveDistance, effectiveSort, origin, page]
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
    filters.search !== '' || filters.sportId !== 'all' || filters.region !== 'all' || filters.maxPrice !== 'any' || filters.minRating !== 'any' || filters.hasOpenSlots || filters.maxDistanceKm !== 'any' || filters.sort !== 'recommended';

  function clearFilters() {
    setFilters(defaultFilters);
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl text-text">Discover</h1>
        <p className="mt-1 text-sm text-text-muted">Find indoor courts in Islamabad and Rawalpindi.</p>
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
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading facilities">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      ) : result.total === 0 ? (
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
