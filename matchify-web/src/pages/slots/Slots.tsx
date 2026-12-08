import { Plus, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CourtSlotGroup } from '@/components/slots/CourtSlotGroup';
import { SlotDayLayout } from '@/components/slots/SlotDayLayout';
import { SlotManagerDialogs } from '@/components/slots/SlotManagerDialogs';
import { useSlotManager } from '@/hooks/useSlotManager';

export function Slots() {
  const m = useSlotManager();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl text-text">Slots</h1>
          <p className="mt-1 text-sm text-text-muted">Create and manage the time slots players can book.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={<Wand2 size={16} />} disabled={m.operatingCourts.length === 0} onClick={() => m.setBulkOpen(true)}>
            Generate slots
          </Button>
          <Button icon={<Plus size={16} />} disabled={m.operatingCourts.length === 0} onClick={() => m.openCreate()}>
            Add slot
          </Button>
        </div>
      </div>

      <SlotDayLayout manager={m}>
        <div className="flex flex-col gap-4">
          {m.groups.map(({ court, slots: courtSlots }) => (
            <CourtSlotGroup
              key={court.id}
              court={court}
              facilityName={m.facilityNameFor(court.ground_id)}
              slots={courtSlots}
              onSlotClick={(s) => m.setDetailId(s.id)}
              onAddSlots={(id) => m.openCreate(id)}
            />
          ))}
        </div>
      </SlotDayLayout>

      <SlotManagerDialogs manager={m} />
    </div>
  );
}
