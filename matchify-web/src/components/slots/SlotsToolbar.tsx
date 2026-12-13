import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { sportsCatalog } from '@/data/sportsData';
import { formatDateLabel } from '@/utils/formatters';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { CourtWithDetails, FacilityWithDetails, SlotStatus } from '@/types';

interface SlotsToolbarProps {
  date: string;
  onDateChange: (date: string) => void;
  facilities: FacilityWithDetails[];
  facilityId: string;
  onFacilityChange: (id: string) => void;
  courts: CourtWithDetails[]; // courts selectable in the filter (already limited to operating ones)
  courtId: string;
  onCourtChange: (id: string) => void;
  sportId: string;
  onSportChange: (id: string) => void;
  status: SlotStatus | 'all';
  onStatusChange: (status: SlotStatus | 'all') => void;
  hasFilters: boolean;
  onClear: () => void;
}

const navButton =
  'flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text-muted transition-colors hover:bg-surface-raised hover:text-text';

export function SlotsToolbar(props: SlotsToolbarProps) {
  const { date, onDateChange, facilities, facilityId, courts, courtId, sportId, status, hasFilters } = props;
  const courtsInFacility = facilityId === 'all' ? courts : courts.filter((c) => c.ground_id === facilityId);

  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => onDateChange(addDaysISO(date, -1))} className={navButton} aria-label="Previous day">
          <ChevronLeft size={16} />
        </button>
        <div className="flex h-9 min-w-[8rem] items-center justify-center rounded-lg border border-border bg-surface-raised px-3 text-sm font-medium text-text">
          {formatDateLabel(date)}
        </div>
        <button onClick={() => onDateChange(addDaysISO(date, 1))} className={navButton} aria-label="Next day">
          <ChevronRight size={16} />
        </button>
        <input
          type="date"
          value={date}
          onChange={(e) => e.target.value && onDateChange(e.target.value)}
          aria-label="Pick a date"
          className="h-9 rounded-lg border border-border bg-surface-raised px-3 text-sm text-text outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
        {date !== todayISO() && (
          <Button size="sm" variant="secondary" onClick={() => onDateChange(todayISO())}>
            Today
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Select
          value={facilityId}
          onChange={(e) => {
            props.onFacilityChange(e.target.value);
            props.onCourtChange('all');
          }}
          aria-label="Filter by facility"
        >
          <option value="all">All facilities</option>
          {facilities.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        <Select value={courtId} onChange={(e) => props.onCourtChange(e.target.value)} aria-label="Filter by court">
          <option value="all">All courts</option>
          {courtsInFacility.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={sportId} onChange={(e) => props.onSportChange(e.target.value)} aria-label="Filter by sport">
          <option value="all">All sports</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select
          value={status}
          onChange={(e) => props.onStatusChange(e.target.value as SlotStatus | 'all')}
          aria-label="Filter by slot status"
        >
          <option value="all">All statuses</option>
          <option value="available">Available</option>
          <option value="booked">Booked</option>
          <option value="blocked">Blocked</option>
        </Select>
      </div>

      {hasFilters && (
        <div>
          <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={props.onClear}>
            Clear filters
          </Button>
        </div>
      )}
    </Card>
  );
}
