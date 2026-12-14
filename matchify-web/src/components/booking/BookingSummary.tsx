import type { ReactNode } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { AvailableSlot, FacilityDetail, PlayerCourt } from '@/types';

export interface ChosenSlot {
  court: PlayerCourt;
  date: string;
  slot: AvailableSlot;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-right text-sm font-medium text-text">{value}</dd>
    </div>
  );
}

/** The running summary beside every step. There are no extra fees: the total is the slot's price. */
export function BookingSummary({ facility, chosen, children }: { facility: FacilityDetail; chosen: ChosenSlot | null; children?: ReactNode }) {
  return (
    <Card className="lg:sticky lg:top-0">
      <CardHeader title="Your booking" description={facility.name} />
      <dl className="divide-y divide-border" aria-label="Booking summary">
        <Row label="Court" value={chosen ? chosen.court.name : 'Not chosen yet'} />
        <Row label="Sport" value={chosen ? chosen.court.sport.name : '—'} />
        <Row label="Date" value={chosen ? formatDateLabel(chosen.date) : '—'} />
        <Row label="Time" value={chosen ? formatTimeRange(chosen.slot.startTime, chosen.slot.endTime) : '—'} />
      </dl>
      <div className="mt-3 flex items-baseline justify-between border-t border-border pt-4">
        <span className="text-sm text-text-muted">Total</span>
        <span className="font-display text-2xl font-bold tabular-nums text-text" aria-live="polite">
          {chosen ? formatPKR(chosen.slot.price) : '—'}
        </span>
      </div>
      <p className="mt-1 text-xs text-text-faint">No booking fees. You pay the slot price.</p>
      {children && <div className="mt-5 flex flex-col gap-3">{children}</div>}
    </Card>
  );
}
