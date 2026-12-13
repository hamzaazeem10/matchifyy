import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { sportsCatalog } from '@/data/sportsData';
import { SKILL_LEVELS } from '@/types';
import type { MatchFilterState, Region, SkillLevel } from '@/types';

interface MatchFiltersProps {
  filters: MatchFilterState;
  onChange: (patch: Partial<MatchFilterState>) => void;
  hasFilters: boolean;
  onClear: () => void;
}

export function MatchFilters({ filters, onChange, hasFilters, onClear }: MatchFiltersProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          type="search"
          value={filters.search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search by game, facility, area or organiser…"
          aria-label="Search matches"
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
        <Select value={filters.skillLevel} onChange={(e) => onChange({ skillLevel: e.target.value as SkillLevel | 'all' })} aria-label="Filter by skill level">
          <option value="all">Any skill level</option>
          {SKILL_LEVELS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <Select value={filters.region} onChange={(e) => onChange({ region: e.target.value as Region | 'all' })} aria-label="Filter by city">
          <option value="all">Islamabad &amp; Rawalpindi</option>
          <option value="Islamabad">Islamabad</option>
          <option value="Rawalpindi">Rawalpindi</option>
        </Select>
        <div className="flex items-center">
          <Switch label="Only with spots" checked={filters.onlyWithSpots} onChange={(v) => onChange({ onlyWithSpots: v })} />
        </div>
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
