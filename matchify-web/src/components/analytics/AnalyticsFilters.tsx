import { X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Tabs } from '@/components/ui/Tabs';
import { sportsCatalog } from '@/data/sportsData';
import { presetLabels } from '@/utils/analyticsRanges';
import type { AnalyticsFilterState, CourtWithDetails, FacilityWithDetails, RangePreset } from '@/types';

const presets: RangePreset[] = ['today', 'last7', 'week', 'month', 'custom'];
const dateInput =
  'h-10 w-full rounded-lg border border-border bg-surface-raised px-3 text-sm text-text outline-none focus:border-brand focus:ring-4 focus:ring-brand/15';

interface AnalyticsFiltersProps {
  filters: AnalyticsFilterState;
  onChange: (patch: Partial<AnalyticsFilterState>) => void;
  facilities: FacilityWithDetails[];
  courts: CourtWithDetails[];
  rangeError: string | null;
  hasFilters: boolean;
  onClear: () => void;
}

export function AnalyticsFilters({ filters, onChange, facilities, courts, rangeError, hasFilters, onClear }: AnalyticsFiltersProps) {
  const courtsInFacility = filters.facilityId === 'all' ? courts : courts.filter((c) => c.ground_id === filters.facilityId);

  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <Tabs
        label="Time period"
        tabs={presets.map((p) => ({ key: p, label: presetLabels[p] }))}
        value={filters.preset}
        onChange={(preset) => onChange({ preset })}
      />

      {filters.preset === 'custom' && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            From
            <input type="date" value={filters.customFrom} max={filters.customTo || undefined} onChange={(e) => onChange({ customFrom: e.target.value })} className={dateInput} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            To
            <input type="date" value={filters.customTo} min={filters.customFrom || undefined} onChange={(e) => onChange({ customTo: e.target.value })} className={dateInput} />
          </label>
        </div>
      )}
      {rangeError && (
        <p role="alert" className="text-sm text-warning">
          {rangeError}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select value={filters.facilityId} onChange={(e) => onChange({ facilityId: e.target.value, courtId: 'all' })} aria-label="Filter by facility">
          <option value="all">All facilities</option>
          {facilities.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        <Select value={filters.courtId} onChange={(e) => onChange({ courtId: e.target.value })} aria-label="Filter by court">
          <option value="all">All courts</option>
          {courtsInFacility.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={filters.sportId} onChange={(e) => onChange({ sportId: e.target.value })} aria-label="Filter by sport">
          <option value="all">All sports</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </div>

      {hasFilters && (
        <div>
          <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={onClear}>
            Reset filters
          </Button>
        </div>
      )}
    </Card>
  );
}
