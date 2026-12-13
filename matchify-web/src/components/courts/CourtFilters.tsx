import { Search, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { courtStatusOptions } from '@/utils/courtConstants';
import { sportsCatalog } from '@/data/sportsData';
import type { CourtStatus } from '@/types';

interface CourtFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  sportId: string | 'all';
  onSportChange: (value: string) => void;
  status: CourtStatus | 'all';
  onStatusChange: (value: CourtStatus | 'all') => void;
  indoorOutdoor: 'indoor' | 'outdoor' | 'all';
  onIndoorOutdoorChange: (value: 'indoor' | 'outdoor' | 'all') => void;
  hasFiltersApplied: boolean;
  onClearFilters: () => void;
}

export function CourtFilters({
  search,
  onSearchChange,
  sportId,
  onSportChange,
  status,
  onStatusChange,
  indoorOutdoor,
  onIndoorOutdoorChange,
  hasFiltersApplied,
  onClearFilters,
}: CourtFiltersProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="relative">
        <Search
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by court, facility or sport…"
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text placeholder:text-text-faint outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select
          value={sportId}
          onChange={(e) => onSportChange(e.target.value)}
          aria-label="Filter by sport"
        >
          <option value="all">All Sports</option>
          {sportsCatalog.map((sport) => (
            <option key={sport.id} value={sport.id}>
              {sport.name}
            </option>
          ))}
        </Select>

        <Select
          value={status}
          onChange={(e) => onStatusChange(e.target.value as CourtStatus | 'all')}
          aria-label="Filter by status"
        >
          <option value="all">All Statuses</option>
          {courtStatusOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>

        <Select
          value={indoorOutdoor}
          onChange={(e) => onIndoorOutdoorChange(e.target.value as 'indoor' | 'outdoor' | 'all')}
          aria-label="Filter by indoor or outdoor"
        >
          <option value="all">Indoor / Outdoor</option>
          <option value="indoor">Indoor</option>
          <option value="outdoor">Outdoor</option>
        </Select>
      </div>

      {hasFiltersApplied && (
        <div>
          <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={onClearFilters}>
            Clear Filters
          </Button>
        </div>
      )}
    </Card>
  );
}
