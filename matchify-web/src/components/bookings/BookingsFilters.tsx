import { Search, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { sportsCatalog } from '@/data/sportsData';
import type { BookingFilterState, BookingSort, CourtWithDetails, FacilityWithDetails, PaymentStatus } from '@/types';

interface BookingsFiltersProps {
  filters: BookingFilterState;
  onChange: (patch: Partial<BookingFilterState>) => void;
  facilities: FacilityWithDetails[];
  courts: CourtWithDetails[];
  hasFilters: boolean;
  onClear: () => void;
}

const dateInput =
  'h-10 w-full rounded-lg border border-border bg-surface-raised px-3 text-sm text-text outline-none focus:border-brand focus:ring-4 focus:ring-brand/15';

export function BookingsFilters({ filters, onChange, facilities, courts, hasFilters, onClear }: BookingsFiltersProps) {
  const courtsInFacility = filters.facilityId === 'all' ? courts : courts.filter((c) => c.ground_id === filters.facilityId);

  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          type="search"
          value={filters.search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search by booking ID, player, phone, court…"
          aria-label="Search bookings"
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          From
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => onChange({ from: e.target.value })} className={dateInput} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          To
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => onChange({ to: e.target.value })} className={dateInput} />
        </label>
        <div className="col-span-2 grid grid-cols-2 gap-3 lg:col-span-2">
          <div className="flex flex-col justify-end">
            <Select value={filters.facilityId} onChange={(e) => onChange({ facilityId: e.target.value, courtId: 'all' })} aria-label="Filter by facility">
              <option value="all">All facilities</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col justify-end">
            <Select value={filters.courtId} onChange={(e) => onChange({ courtId: e.target.value })} aria-label="Filter by court">
              <option value="all">All courts</option>
              {courtsInFacility.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select value={filters.sportId} onChange={(e) => onChange({ sportId: e.target.value })} aria-label="Filter by sport">
          <option value="all">All sports</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select value={filters.paymentStatus} onChange={(e) => onChange({ paymentStatus: e.target.value as PaymentStatus | 'all' })} aria-label="Filter by payment status">
          <option value="all">All payment statuses</option>
          <option value="paid">Paid</option>
          <option value="pending">Payment pending</option>
          <option value="failed">Payment failed</option>
          <option value="refunded">Refunded</option>
          <option value="void">Not charged</option>
        </Select>
        <Select value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as BookingSort })} aria-label="Sort bookings">
          <option value="date_desc">Date: newest first</option>
          <option value="date_asc">Date: oldest first</option>
          <option value="amount_desc">Amount: high to low</option>
          <option value="amount_asc">Amount: low to high</option>
        </Select>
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
