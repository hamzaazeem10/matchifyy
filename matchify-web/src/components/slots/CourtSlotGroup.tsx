import { Plus } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { SlotChip } from '@/components/slots/SlotChip';
import { formatPKR } from '@/utils/formatters';
import type { CourtWithDetails, Slot } from '@/types';

interface CourtSlotGroupProps {
  court: CourtWithDetails;
  facilityName: string;
  slots: Slot[];
  onSlotClick: (slot: Slot) => void;
  onAddSlots?: (courtId: string) => void;
}

export function CourtSlotGroup({ court, facilityName, slots, onSlotClick, onAddSlots }: CourtSlotGroupProps) {
  const available = slots.filter((s) => s.status === 'available').length;
  const booked = slots.filter((s) => s.status === 'booked').length;

  return (
    <Card padding="sm" className="flex flex-col gap-4" aria-label={`${court.name} slots`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-[15px] text-text">{court.name}</h2>
          <p className="mt-0.5 text-xs text-text-muted">
            {court.sport.name} · {facilityName} · {formatPKR(court.base_price_per_hour)}/hr
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-text-faint tabular-nums">
            {slots.length === 0 ? 'No slots' : `${available} available · ${booked} booked`}
          </p>
          {onAddSlots && (
            <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => onAddSlots(court.id)}>
            Add slot
          </Button>
          )}
        </div>
      </div>

      {slots.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
          No slots on this day. Add one, or generate a whole week at once.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {slots.map((slot) => (
            <SlotChip key={slot.id} slot={slot} onClick={onSlotClick} />
          ))}
        </div>
      )}
    </Card>
  );
}
