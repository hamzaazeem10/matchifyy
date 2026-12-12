import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPinOff, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { VenueMap } from '@/components/map/LazyMaps';
import { discoveryService } from '@/services/discoveryService';
import { MAX_AREA_DEGREES, type DiscoverQuery, type GeoBounds, type GeoPoint, type MapResult } from '@/types';

interface DiscoverMapViewProps {
  /** The same filters as the list; paging is ignored because the map shows every match. */
  query: DiscoverQuery;
  origin?: GeoPoint;
}

const tooLarge = (b: GeoBounds) => b.maxLat - b.minLat > MAX_AREA_DEGREES || b.maxLng - b.minLng > MAX_AREA_DEGREES;

export function DiscoverMapView({ query, origin }: DiscoverMapViewProps) {
  // The area the user has moved the map to (offered as "Search this area") and the one actually searched.
  const [moved, setMoved] = useState<GeoBounds | null>(null);
  const [area, setArea] = useState<GeoBounds | null>(null);
  const mapQuery = useMemo<DiscoverQuery>(() => ({ ...query, page: undefined, pageSize: undefined, ...(area ? { bbox: area } : {}) }), [query, area]);
  const [attempt, setAttempt] = useState(0);
  const key = `${JSON.stringify(mapQuery)}#${attempt}`;
  const [state, setState] = useState<{ key: string; result?: MapResult; error?: boolean } | null>(null);

  useEffect(() => {
    let active = true; // a newer search makes this one's answer irrelevant
    discoveryService
      .mapPins(mapQuery)
      .then((result) => active && setState({ key, result }))
      .catch(() => active && setState({ key, error: true }));
    return () => {
      active = false;
    };
  }, [mapQuery, key]);

  if (state?.error && state.key === key) {
    return <ErrorState title="We couldn't load the map" onRetry={() => setAttempt((a) => a + 1)} />;
  }
  const result = state?.result;
  if (!result) return <Skeleton className="h-[32rem] w-full rounded-2xl" aria-label="Loading map" />;

  const loading = state?.key !== key;
  const { pins, withoutLocation } = result;
  const offerSearch = moved !== null && JSON.stringify(moved) !== JSON.stringify(area);
  return (
    <section aria-label="Facilities on the map" className="flex flex-col gap-3" aria-busy={loading}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-text-muted" aria-live="polite">
          {pins.length} {pins.length === 1 ? 'facility' : 'facilities'} {area ? 'in this area' : 'on the map'}
          {!area && withoutLocation > 0 && ` · ${withoutLocation} more ${withoutLocation === 1 ? 'hasn’t' : 'haven’t'} added a map location yet (switch to List to see ${withoutLocation === 1 ? 'it' : 'them'})`}
        </p>
        {area && (
          <button
            type="button"
            onClick={() => {
              setArea(null);
              setMoved(null);
            }}
            className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs text-text hover:bg-surface-raised"
          >
            Showing this map area <X size={12} aria-hidden /> <span className="sr-only">Clear the area and show all matches</span>
          </button>
        )}
      </div>
      {pins.length === 0 && (
        <p role="note" className="flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">
          <MapPinOff className="size-4 shrink-0" aria-hidden />
          {area ? 'No facilities in this area. Zoom out or move the map, then search again.' : 'None of the matching facilities have a map location yet.'}
        </p>
      )}
      <div className={['relative', loading ? 'opacity-60 transition-opacity' : 'transition-opacity'].join(' ')}>
        <VenueMap pins={pins} origin={origin} radiusKm={query.maxDistanceKm} onAreaChange={setMoved} fit={!area} />
        {offerSearch && (
          <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] flex justify-center">
            {tooLarge(moved) ? (
              <p className="pointer-events-auto rounded-full bg-surface px-3 py-1.5 text-xs text-text-muted shadow">Zoom in to search this area</p>
            ) : (
              <Button type="button" size="sm" className="pointer-events-auto shadow" onClick={() => setArea(moved)}>
                <Search size={14} aria-hidden /> Search this area
              </Button>
            )}
          </div>
        )}
      </div>
      {/* Screen-reader and keyboard friendly list of what's on the map. */}
      {pins.length > 0 && (
        <details className="rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer text-text">List the facilities on this map</summary>
          <ul className="mt-2 flex flex-col gap-1 text-text-muted">
            {pins.map((p) => (
              <li key={p.id}>
                <Link className="text-brand hover:underline" to={`/discover/${p.id}`}>
                  {p.name}
                </Link>{' '}
                — {p.area}, {p.region}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
