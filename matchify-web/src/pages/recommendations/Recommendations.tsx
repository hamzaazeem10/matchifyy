import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle, Navigation, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Switch } from '@/components/ui/Switch';
import { NearbyPlaces } from '@/components/recommendations/NearbyPlaces';
import { RecommendationCard } from '@/components/recommendations/RecommendationCard';
import { sportsCatalog } from '@/data/sportsData';
import { useUserLocation } from '@/hooks/useUserLocation';
import { aiService } from '@/services/aiService';
import { AMENITY_FILTERS, amenityIcon } from '@/utils/amenities';
import type { RecommendationArea, RecommendationQuery, RecommendationResult, TimeOfDay } from '@/types';

/*
 * "For you": registered venues ranked for this player (sport, where they are, budget, rating, amenities, indoor or
 * outdoor, time of day, their history), each with the reasons it was picked. Map places nearby that aren't on Matchify
 * are listed below, apart, and never as bookable.
 *
 * Where the player is: their device's position (asked once, on the button) or an area they pick; with neither, the
 * backend measures from where they usually play, if it knows. Nothing is tracked continuously.
 */

interface Filters {
  sport: string;
  city: '' | 'Islamabad' | 'Rawalpindi';
  where: 'device' | 'area' | 'none';
  areaId: string;
  radiusKm: string;
  maxPrice: string;
  minRating: string;
  amenities: string[];
  indoor: '' | 'indoor' | 'outdoor';
  time: '' | TimeOfDay;
  includeFull: boolean;
}

const AREA_KEY = 'matchify_rec_area';
const readArea = () => {
  try {
    return localStorage.getItem(AREA_KEY) ?? '';
  } catch {
    return '';
  }
};
const saveArea = (id: string) => {
  try {
    if (id) localStorage.setItem(AREA_KEY, id);
    else localStorage.removeItem(AREA_KEY);
  } catch {
    /* private mode: the choice lasts for this visit */
  }
};

const empty = (areaId: string): Filters => ({
  sport: '', city: '', where: areaId ? 'area' : 'none', areaId, radiusKm: '', maxPrice: '', minRating: '', amenities: [], indoor: '', time: '', includeFull: false,
});

const TIME_LABELS: Record<TimeOfDay, string> = { morning: 'Morning (6 AM–12 PM)', afternoon: 'Afternoon (12–5 PM)', evening: 'Evening (5–9 PM)', night: 'Night (9 PM–12 AM)' };

export function Recommendations() {
  const device = useUserLocation();
  const [filters, setFilters] = useState<Filters>(() => {
    const areaId = readArea();
    const f = empty(areaId);
    return device.location?.source === 'device' && !areaId ? { ...f, where: 'device' } : f;
  });
  const [page, setPage] = useState(1);
  const [areas, setAreas] = useState<RecommendationArea[]>([]);
  const [state, setState] = useState<{ key: string; result?: RecommendationResult; error?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const set = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  useEffect(() => {
    let active = true;
    aiService
      .recommendationAreas(undefined, filters.city || undefined)
      .then((list) => active && setAreas(list))
      .catch(() => active && setAreas([]));
    return () => {
      active = false;
    };
  }, [filters.city]);

  const query = useMemo<RecommendationQuery>(() => {
    const deviceAt = filters.where === 'device' && device.location?.source === 'device' ? device.location : null;
    return {
      sport: filters.sport || undefined,
      city: filters.city || undefined,
      ...(deviceAt ? { lat: deviceAt.lat, lng: deviceAt.lng } : filters.where === 'area' && filters.areaId ? { area: filters.areaId } : {}),
      radiusKm: filters.radiusKm ? Number(filters.radiusKm) : undefined,
      maxPrice: filters.maxPrice ? Number(filters.maxPrice) : undefined,
      minRating: filters.minRating ? Number(filters.minRating) : undefined,
      amenities: filters.amenities,
      indoor: filters.indoor || undefined,
      time: filters.time || undefined,
      includeFull: filters.includeFull,
      page,
      pageSize: 6,
    };
  }, [filters, page, device.location]);
  const key = `${JSON.stringify(query)}#${attempt}`;

  useEffect(() => {
    let active = true;
    aiService
      .recommendVenues(query)
      .then((result) => active && setState({ key, result }))
      .catch(() => active && setState({ key, error: true }));
    return () => {
      active = false;
    };
  }, [key, query]);

  const current = state?.key === key ? state : null;
  const result = current?.result;
  const hasLocation = query.lat !== undefined || query.area !== undefined;
  const filtered =
    filters.sport !== '' || filters.city !== '' || filters.radiusKm !== '' || filters.maxPrice !== '' || filters.minRating !== '' || filters.amenities.length > 0 || filters.indoor !== '' || filters.time !== '' || filters.includeFull;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">For you</h1>
        <p className="mt-2 max-w-2xl text-sm text-text-muted">
          Courts picked for you from Matchify’s bookable venues, by your sport, where you are, your budget and what you’ve played before. Each pick says why it’s here.
        </p>
      </div>

      <Card padding="sm" className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-display text-xs font-semibold uppercase tracking-[0.14em] text-text-faint">Where are you?</legend>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              variant={filters.where === 'device' && device.location?.source === 'device' ? 'primary' : 'secondary'}
              size="sm"
              icon={device.locating ? <LoaderCircle size={14} className="animate-spin" /> : <Navigation size={14} />}
              onClick={() => {
                set({ where: 'device' });
                if (device.location?.source !== 'device') device.locateDevice();
              }}
            >
              Use my location
            </Button>
            <span className="text-xs text-text-faint">or</span>
            <Select
              aria-label="Choose your area"
              value={filters.where === 'area' ? filters.areaId : ''}
              onChange={(e) => {
                saveArea(e.target.value);
                set(e.target.value ? { where: 'area', areaId: e.target.value } : { where: 'none', areaId: '' });
              }}
              className="sm:max-w-xs"
            >
              <option value="">Pick an area…</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}, {a.city}
                </option>
              ))}
            </Select>
            {filters.where !== 'none' && (
              <Button type="button" variant="ghost" size="sm" icon={<X size={14} />} onClick={() => { saveArea(''); set({ where: 'none', areaId: '' }); }}>
                Clear
              </Button>
            )}
          </div>
          {device.error && filters.where === 'device' && <p className="text-xs text-danger" role="alert">{device.error}</p>}
          <p className="text-xs text-text-faint">Your location is used once for this search and isn’t tracked. Areas come from OpenStreetMap.</p>
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select aria-label="Sport" value={filters.sport} onChange={(e) => set({ sport: e.target.value })}>
            <option value="">Your sports</option>
            {sportsCatalog.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          <Select aria-label="City" value={filters.city} onChange={(e) => set({ city: e.target.value as Filters['city'] })}>
            <option value="">Islamabad &amp; Rawalpindi</option>
            <option value="Islamabad">Islamabad</option>
            <option value="Rawalpindi">Rawalpindi</option>
          </Select>
          <Select aria-label="Distance" value={filters.radiusKm} disabled={!hasLocation} onChange={(e) => set({ radiusKm: e.target.value })}>
            <option value="">{hasLocation ? 'Any distance' : 'Distance (set where you are)'}</option>
            {[3, 5, 10, 20].map((d) => <option key={d} value={d}>Within {d} km</option>)}
          </Select>
          <Select aria-label="Budget" value={filters.maxPrice} onChange={(e) => set({ maxPrice: e.target.value })}>
            <option value="">Any budget</option>
            {[2000, 3000, 4000, 5000].map((p) => <option key={p} value={p}>Up to PKR {p.toLocaleString('en-PK')}/hr</option>)}
          </Select>
          <Select aria-label="Rating" value={filters.minRating} onChange={(e) => set({ minRating: e.target.value })}>
            <option value="">Any rating</option>
            <option value="4">4+ stars</option>
            <option value="4.5">4.5+ stars</option>
          </Select>
          <Select aria-label="Indoor or outdoor" value={filters.indoor} onChange={(e) => set({ indoor: e.target.value as Filters['indoor'] })}>
            <option value="">Indoor or outdoor</option>
            <option value="indoor">Prefer indoor</option>
            <option value="outdoor">Prefer outdoor</option>
          </Select>
          <Select aria-label="Time of day" value={filters.time} onChange={(e) => set({ time: e.target.value as Filters['time'] })}>
            <option value="">Any time</option>
            {(Object.keys(TIME_LABELS) as TimeOfDay[]).map((t) => <option key={t} value={t}>{TIME_LABELS[t]}</option>)}
          </Select>
          <Switch label="Include fully booked" checked={filters.includeFull} onChange={(v) => set({ includeFull: v })} />
        </div>

        <div role="group" aria-label="Must have" className="flex flex-wrap items-center gap-2">
          <span className="mr-1 font-display text-xs font-semibold uppercase tracking-[0.14em] text-text-faint">Must have</span>
          {AMENITY_FILTERS.map((a) => {
            const on = filters.amenities.includes(a);
            const Icon = amenityIcon(a);
            return (
              <button
                key={a}
                type="button"
                aria-pressed={on}
                onClick={() => set({ amenities: on ? filters.amenities.filter((x) => x !== a) : [...filters.amenities, a] })}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  on ? 'border-selected bg-selected text-on-selected' : 'border-border bg-surface text-text-muted hover:border-brand/50 hover:text-brand dark:hover:border-text dark:hover:text-text',
                ].join(' ')}
              >
                <Icon size={14} aria-hidden="true" /> {a}
              </button>
            );
          })}
          {filtered && (
            <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => { setFilters((f) => ({ ...empty(f.areaId), where: f.where })); setPage(1); }}>
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {current?.error ? (
        <ErrorState title="We couldn’t load your recommendations" onRetry={() => setAttempt((a) => a + 1)} />
      ) : !result ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading recommendations">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-96 rounded-3xl" />)}
        </div>
      ) : (
        <>
          <p className="text-sm text-text-muted" aria-live="polite">
            {result.total} {result.total === 1 ? 'venue fits' : 'venues fit'}
            {result.location ? `, measured from ${result.location.label}` : ''}
            {result.preferences.sports.length && result.preferences.sportSource === 'profile' ? ` · using your sports: ${result.preferences.sports.join(', ')}` : ''}
            {!result.preferences.hasHistory ? ' · no booking history yet, so picks use your filters and venue data' : ''}
            {result.fullyBooked > 0 && !filters.includeFull ? ` · ${result.fullyBooked} fully booked left out` : ''}
          </p>

          {result.data.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No venues fit right now"
              description={filtered ? 'Try a wider distance, a higher budget or fewer must-haves.' : 'No bookable venues have open slots in the coming days. Check back soon.'}
            />
          ) : (
            <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3" aria-label="Recommended venues">
              {result.data.map((r, i) => (
                <li key={r.facility.id} className="flex">
                  <div className="flex-1">
                    <RecommendationCard rec={r} rank={(result.page - 1) * result.pageSize + i + 1} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={setPage} itemLabel="venues" />

          {result.nearbyUnlisted && result.location && <NearbyPlaces nearby={result.nearbyUnlisted} label={result.location.label} />}
        </>
      )}
    </div>
  );
}
