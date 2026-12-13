import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { AMENITY_FILTERS, amenityIcon } from '@/utils/amenities';
import { Switch } from '@/components/ui/Switch';
import { sportsCatalog } from '@/data/sportsData';
import type { DiscoverFilterState, DiscoverSort, Region } from '@/types';

const PRICE_OPTIONS = [2000, 3000, 4000, 5000];
const RATING_OPTIONS = [4, 4.5];
const DISTANCE_OPTIONS = [5, 10, 20, 50];
/** One-tap radii; picking one also sorts nearest first. */
const QUICK_RADII = [5, 10];

interface DiscoverFiltersProps {
  filters: DiscoverFilterState;
  onChange: (patch: Partial<DiscoverFilterState>) => void;
  hasOrigin: boolean;
  hasFilters: boolean;
  onClear: () => void;
}

export function DiscoverFilters({ filters, onChange, hasOrigin, hasFilters, onClear }: DiscoverFiltersProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          type="search"
          value={filters.search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search by facility, area or sport…"
          aria-label="Search facilities"
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Select value={filters.sportId} onChange={(e) => onChange({ sportId: e.target.value })} aria-label="Filter by sport">
          <option value="all">All sports</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select value={filters.region} onChange={(e) => onChange({ region: e.target.value as Region | 'all' })} aria-label="Filter by city">
          <option value="all">Islamabad &amp; Rawalpindi</option>
          <option value="Islamabad">Islamabad</option>
          <option value="Rawalpindi">Rawalpindi</option>
        </Select>
        <Select value={String(filters.maxPrice)} onChange={(e) => onChange({ maxPrice: e.target.value === 'any' ? 'any' : Number(e.target.value) })} aria-label="Filter by price">
          <option value="any">Any price</option>
          {PRICE_OPTIONS.map((p) => (
            <option key={p} value={p}>
              From up to PKR {p.toLocaleString('en-PK')}/hr
            </option>
          ))}
        </Select>
        <Select value={String(filters.minRating)} onChange={(e) => onChange({ minRating: e.target.value === 'any' ? 'any' : Number(e.target.value) })} aria-label="Filter by rating">
          <option value="any">Any rating</option>
          {RATING_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {r}+ stars
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-3">
        <Select value={String(filters.maxDistanceKm)} disabled={!hasOrigin} onChange={(e) => onChange({ maxDistanceKm: e.target.value === 'any' ? 'any' : Number(e.target.value) })} aria-label="Filter by distance">
          <option value="any">{hasOrigin ? 'Any distance' : 'Set your location to filter by distance'}</option>
          {DISTANCE_OPTIONS.map((d) => (
            <option key={d} value={d}>
              Within {d} km
            </option>
          ))}
        </Select>
        {hasOrigin && (
          <div role="group" aria-label="Quick distance" className="flex flex-wrap gap-2 sm:col-span-3 sm:row-start-2">
            {QUICK_RADII.map((km) => {
              const on = filters.maxDistanceKm === km;
              return (
                <button
                  key={km}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange({ maxDistanceKm: on ? 'any' : km, ...(on ? {} : { sort: 'distance' as DiscoverSort }) })}
                  className={['rounded-full border px-3 py-1 text-xs font-medium', on ? 'border-selected bg-selected text-on-selected' : 'border-border bg-surface text-text-muted hover:border-brand/50 hover:text-brand dark:hover:border-border dark:hover:text-text'].join(' ')}
                >
                  Within {km} km
                </button>
              );
            })}
          </div>
        )}
        <Select value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as DiscoverSort })} aria-label="Sort facilities">
          <option value="recommended">Recommended</option>
          <option value="rating">Highest rated</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
          <option value="distance" disabled={!hasOrigin}>
            {hasOrigin ? 'Nearest first' : 'Nearest first (set your location)'}
          </option>
        </Select>
        <Switch label="Only with open slots" checked={filters.hasOpenSlots} onChange={(v) => onChange({ hasOpenSlots: v })} />
      </div>

      <div role="group" aria-label="Filter by amenities" className="flex flex-wrap items-center gap-2">
        <span className="mr-1 font-display text-xs font-semibold uppercase tracking-[0.14em] text-text-faint">Amenities</span>
        {AMENITY_FILTERS.map((a) => {
          const on = filters.amenities.includes(a);
          const Icon = amenityIcon(a);
          return (
            <button
              key={a}
              type="button"
              aria-pressed={on}
              onClick={() => onChange({ amenities: on ? filters.amenities.filter((x) => x !== a) : [...filters.amenities, a] })}
              className={[
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                on ? 'border-selected bg-selected text-on-selected' : 'border-border bg-surface text-text-muted hover:border-brand/50 hover:text-brand dark:hover:border-text dark:hover:text-text',
              ].join(' ')}
            >
              <Icon size={14} aria-hidden="true" /> {a}
            </button>
          );
        })}
      </div>

      {hasFilters && (
        <div>
          <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={onClear}>
            Clear filters
          </Button>
        </div>
      )}
    </Card>
  );
}
