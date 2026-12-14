import { Ban, CircleCheck, Lock } from 'lucide-react';
import { formatPKR, formatTimeRange } from '@/utils/formatters';
import type { Slot, SlotStatus } from '@/types';

const styles: Record<SlotStatus, string> = {
  available: 'border-brand/25 bg-brand-soft/60 text-brand hover:border-brand/50 hover:bg-brand-soft',
  booked: 'border-info/25 bg-info-soft text-info hover:border-info/50',
  blocked: 'border-border bg-surface-raised text-text-faint hover:border-border-strong',
};

const labels: Record<SlotStatus, string> = { available: 'Available', booked: 'Booked', blocked: 'Blocked' };
const icons = { available: CircleCheck, booked: Lock, blocked: Ban } as const;

/** Status is conveyed by icon + text as well as colour, so it never relies on colour alone. */
export function SlotChip({ slot, onClick }: { slot: Slot; onClick: (slot: Slot) => void }) {
  const Icon = icons[slot.status];
  return (
    <button
      type="button"
      onClick={() => onClick(slot)}
      aria-label={`${formatTimeRange(slot.start_time, slot.end_time)}, ${labels[slot.status]}, ${formatPKR(slot.price)}`}
      className={[
        'flex flex-col gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-brand/50',
        styles[slot.status],
      ].join(' ')}
    >
      <span className="text-xs font-semibold leading-tight">{formatTimeRange(slot.start_time, slot.end_time)}</span>
      <span className="flex items-center gap-1 text-[11px] font-medium">
        <Icon size={12} aria-hidden="true" /> {labels[slot.status]}
      </span>
      <span className="text-[11px] tabular-nums text-text-muted">{formatPKR(slot.price)}</span>
    </button>
  );
}
