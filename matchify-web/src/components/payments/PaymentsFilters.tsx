import { Search, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { paymentMethodLabels } from '@/utils/paymentLabels';
import type { PaymentFilterState, PaymentMethod, PaymentSort } from '@/types';

interface PaymentsFiltersProps {
  filters: PaymentFilterState;
  onChange: (patch: Partial<PaymentFilterState>) => void;
  hasFilters: boolean;
  onClear: () => void;
}

const dateInput =
  'h-10 w-full rounded-lg border border-border bg-surface-raised px-3 text-sm text-text outline-none focus:border-brand focus:ring-4 focus:ring-brand/15';

export function PaymentsFilters({ filters, onChange, hasFilters, onClear }: PaymentsFiltersProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-3">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          type="search"
          value={filters.search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search by transaction, booking ID, player or court…"
          aria-label="Search payments"
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          Paid from
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => onChange({ from: e.target.value })} className={dateInput} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          Paid to
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => onChange({ to: e.target.value })} className={dateInput} />
        </label>
        <div className="flex flex-col justify-end">
          <Select value={filters.method} onChange={(e) => onChange({ method: e.target.value as PaymentMethod | 'all' })} aria-label="Filter by payment method">
            <option value="all">All methods</option>
            {(Object.keys(paymentMethodLabels) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {paymentMethodLabels[m]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col justify-end">
          <Select value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as PaymentSort })} aria-label="Sort payments">
            <option value="date_desc">Date: newest first</option>
            <option value="date_asc">Date: oldest first</option>
            <option value="amount_desc">Amount: high to low</option>
            <option value="amount_asc">Amount: low to high</option>
          </Select>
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
