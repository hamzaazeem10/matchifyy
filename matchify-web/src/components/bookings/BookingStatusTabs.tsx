import type { BookingCounts, BookingStatus } from '@/types';

const tabs: { key: BookingStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

interface BookingStatusTabsProps {
  value: BookingStatus | 'all';
  counts?: BookingCounts;
  onChange: (value: BookingStatus | 'all') => void;
}

export function BookingStatusTabs({ value, counts, onChange }: BookingStatusTabsProps) {
  return (
    <div role="tablist" aria-label="Filter bookings by status" className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1">
      {tabs.map((tab) => {
        const selected = value === tab.key;
        return (
          <button
            key={tab.key}
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.key)}
            className={[
              'flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm transition-colors',
              selected ? 'bg-brand-soft font-medium text-brand' : 'text-text-muted hover:bg-surface-raised hover:text-text',
            ].join(' ')}
          >
            {tab.label}
            {counts && (
              <span className={['rounded-full px-1.5 text-xs tabular-nums', selected ? 'bg-brand text-on-brand' : 'bg-surface-raised'].join(' ')}>
                {counts[tab.key]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
