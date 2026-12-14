import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Info, List, Map as MapIcon, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { ExploreMap } from '@/components/map/LazyMaps';
import { DataAttribution, DiscoveredCard } from '@/components/explore/DiscoveredParts';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { discoveredService } from '@/services/discoveredService';
import { discoveryService } from '@/services/discoveryService';
import { VERIFICATION } from '@/utils/discovered';
import type { DiscoveredCity, DiscoveredMapResult, DiscoveredQuery, DiscoveredResult, DiscoveredVerification, MapPin } from '@/types';

const CITIES: DiscoveredCity[] = ['Islamabad', 'Rawalpindi'];
const LEVELS = Object.keys(VERIFICATION) as DiscoveredVerification[];
const PAGE_SIZE = 12;

/**
 * Explore: real sports facilities found on public map data in Islamabad and Rawalpindi. Kept apart from Discover
 * (Matchify's own bookable venues): each place is labelled as discovered, with how well it is confirmed.
 */
export function Explore() {
  const [params, setParams] = useSearchParams();
  const city = CITIES.find((c) => c === params.get('city'));
  const sport = params.get('sport') || undefined;
  const verification = LEVELS.find((v) => v === params.get('verification'));
  const view: 'list' | 'map' = params.get('view') === 'map' ? 'map' : 'list';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebouncedValue(search, 300);

  const set = (patch: Record<string, string | undefined>, keepPage = false) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!keepPage) next.delete('page');
        return next;
      },
      { replace: true },
    );
  // The search box writes to the URL once typing pauses (adjusted while rendering, not in an effect).
  const [seenQ, setSeenQ] = useState(q);
  if (q !== seenQ) {
    setSeenQ(q);
    if ((params.get('q') ?? '') !== q.trim()) set({ q: q.trim() || undefined });
  }

  const query = useMemo<DiscoveredQuery>(() => ({ city, sport, verification, q: q.trim() || undefined, page, pageSize: PAGE_SIZE }), [city, sport, verification, q, page]);
  const key = JSON.stringify(query);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; result?: DiscoveredResult; error?: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    discoveredService
      .list(query)
      .then((result) => active && setState({ key: `${key}#${attempt}`, result }))
      .catch(() => active && setState({ key: `${key}#${attempt}`, error: true }));
    return () => {
      active = false;
    };
  }, [query, key, attempt]);

  const current = state?.key === `${key}#${attempt}` ? state : null;
  const result = current?.result ?? state?.result; // keep the last list on screen while the next one loads
  const filtered = Boolean(city || sport || verification || q.trim());

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Explore facilities</h1>
        <p className="mt-1 text-sm text-text-muted">Sports grounds, courts and clubs in Islamabad and Rawalpindi, from public map data.</p>
      </div>

      <div role="note" className="flex gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">
        <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-text-faint" />
        <p>
          These are <strong className="text-text">discovered places</strong>, not Matchify venues. They may not be open to the public, and booking is not available or confirmed here. To book a court, use{' '}
          <Link to="/discover" className="font-medium text-brand hover:underline">
            Discover
          </Link>
          .
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
        <div role="group" aria-label="City" className="flex flex-wrap gap-2">
          {[undefined, ...CITIES].map((c) => (
            <button
              key={c ?? 'all'}
              type="button"
              aria-pressed={city === c}
              onClick={() => set({ city: c })}
              className={['min-h-10 rounded-full border px-4 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand', city === c ? 'border-brand/40 bg-brand-soft font-medium text-brand' : 'border-border text-text-muted hover:text-text'].join(' ')}
            >
              {c ?? 'Both cities'}
              {c && result ? <span className="ml-1.5 text-xs opacity-70">{result.facets.cities[c]}</span> : null}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-text-muted">Search name or area</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={100}
              placeholder="e.g. G-9, cricket, Jinnah"
              className="h-11 rounded-xl border border-border bg-surface-raised px-3 text-base text-text placeholder:text-text-faint focus:border-brand/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 sm:text-sm"
            />
          </label>
          <Select label="Sport" value={sport ?? ''} onChange={(e) => set({ sport: e.target.value || undefined })}>
            <option value="">All sports</option>
            {(result?.facets.sports ?? []).map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({s.count})
              </option>
            ))}
            {sport && !result?.facets.sports.some((s) => s.name === sport) && <option value={sport}>{sport}</option>}
          </Select>
          <Select label="How confirmed" value={verification ?? ''} onChange={(e) => set({ verification: e.target.value || undefined })}>
            <option value="">Any</option>
            {LEVELS.map((v) => (
              <option key={v} value={v}>
                {VERIFICATION[v].label}
                {result ? ` (${result.facets.verification[v]})` : ''}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-text-muted" aria-live="polite">
          {result ? `${result.total} ${result.total === 1 ? 'place' : 'places'} found` : ''}
        </p>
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
              onClick={() => set({ view: v === 'map' ? 'map' : undefined }, true)}
              className={['inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand', view === v ? 'bg-surface-raised text-text' : 'text-text-muted hover:text-text'].join(' ')}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === 'map' ? (
        <ExploreMapView query={query} city={city} />
      ) : current?.error ? (
        <ErrorState title="We couldn't load these places" description="The facility list comes from the Matchify server. Check your connection and try again." onRetry={() => setAttempt((a) => a + 1)} />
      ) : !result ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading places">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : result.total === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No places match"
          description="Try the other city, another sport or a shorter search."
          action={
            filtered ? (
              <Button variant="secondary" onClick={() => { setSearch(''); set({ city: undefined, sport: undefined, verification: undefined, q: undefined }); }}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <h2 className="sr-only">Places</h2>
          <div className={['grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3', current ? '' : 'opacity-60'].join(' ')} aria-busy={!current}>
            {result.data.map((f) => (
              <DiscoveredCard key={f.id} facility={f} />
            ))}
          </div>
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={(p) => set({ page: String(p) }, true)} itemLabel="places" />
        </>
      )}

      <DataAttribution asOf={result?.dataAsOf} />
    </div>
  );
}

function ExploreMapView({ query, city }: { query: DiscoveredQuery; city?: DiscoveredCity }) {
  const key = JSON.stringify({ ...query, page: undefined, pageSize: undefined });
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; points?: DiscoveredMapResult; venues?: MapPin[]; error?: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    // Registered venues come from the venue API (a separate layer); if they can't load, the discovered places still show.
    Promise.all([discoveredService.map(query), discoveryService.mapPins({}).then((r) => r.pins).catch(() => [] as MapPin[])])
      .then(([points, venues]) => active && setState({ key: `${key}#${attempt}`, points, venues }))
      .catch(() => active && setState({ key: `${key}#${attempt}`, error: true }));
    return () => {
      active = false;
    };
  }, [query, key, attempt]);

  if (state?.error && state.key === `${key}#${attempt}`) return <ErrorState title="We couldn't load the map" onRetry={() => setAttempt((a) => a + 1)} />;
  if (!state?.points) return <Skeleton className="h-[32rem] w-full rounded-2xl" aria-label="Loading map" />;

  const venues = (state.venues ?? []).filter((v) => !city || v.region.toLowerCase() === city.toLowerCase());
  const venueIds = new Set(venues.map((v) => v.id));
  const points = state.points.points;
  const asVenue = points.filter((p) => p.sameAsVenueId && venueIds.has(p.sameAsVenueId)).length;
  return (
    <section aria-label="Places on the map" className="flex flex-col gap-3">
      <p className="text-sm text-text-muted" aria-live="polite">
        {points.length - asVenue} discovered {points.length - asVenue === 1 ? 'place' : 'places'} and {venues.length} Matchify {venues.length === 1 ? 'venue' : 'venues'} on the map
        {asVenue > 0 && ` (${asVenue} discovered ${asVenue === 1 ? 'place is' : 'places are'} shown as the Matchify venue at the same spot)`}
      </p>
      <ul aria-label="Map key" className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-text-muted">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-3 rotate-45 rounded-[50%_50%_50%_0] bg-brand" /> Matchify venue (bookable)
        </li>
        {LEVELS.map((v) => (
          <li key={v} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-3 rounded-full border-[3px] bg-white" style={{ borderColor: VERIFICATION[v].color }} /> {VERIFICATION[v].label} discovered place
          </li>
        ))}
      </ul>
      <ExploreMap points={points} venues={venues} />
      {points.length > 0 && (
        <details className="rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer text-text">List the places on this map</summary>
          <ul className="mt-2 flex flex-col gap-1 text-text-muted">
            {points.map((p) => (
              <li key={p.id}>
                <Link className="text-brand hover:underline" to={`/explore/${p.id}`}>
                  {p.name}
                </Link>{' '}
                — {[p.area, p.city].filter(Boolean).join(', ')} · {VERIFICATION[p.verification].label}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
