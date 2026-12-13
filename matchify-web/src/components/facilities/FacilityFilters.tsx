import { Search } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { facilityStatusOptions } from '@/utils/facilityConstants';
import { sportsCatalog } from '@/data/sportsData';
import type { GroundStatus, FacilitySortOption } from '@/types';

interface FacilityFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  status: GroundStatus | 'all';
  onStatusChange: (value: GroundStatus | 'all') => void;
  sportId: string | 'all';
  onSportChange: (value: string) => void;
  sort: FacilitySortOption;
  onSortChange: (value: FacilitySortOption) => void;
}

const sortOptions: { value: FacilitySortOption; label: string }[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'rating_desc', label: 'Rating (High to Low)' },
  { value: 'bookings_desc', label: "Most Bookings Today" },
  { value: 'newest', label: 'Newest First' },
];

export function FacilityFilters({
  search,
  onSearchChange,
  status,
  onStatusChange,
  sportId,
  onSportChange,
  sort,
  onSortChange,
}: FacilityFiltersProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="relative flex-1 min-w-[200px]">
        <Search
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by facility name or location…"
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text placeholder:text-text-faint outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:w-auto lg:shrink-0 lg:flex">
        <div className="lg:w-44">
          <Select
            value={status}
            onChange={(e) => onStatusChange(e.target.value as GroundStatus | 'all')}
            aria-label="Filter by status"
          >
            <option value="all">All Statuses</option>
            {facilityStatusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="lg:w-40">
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
        </div>

        <div className="lg:w-48">
          <Select
            value={sort}
            onChange={(e) => onSortChange(e.target.value as FacilitySortOption)}
            aria-label="Sort facilities"
          >
            {sortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </Card>
  );
}
