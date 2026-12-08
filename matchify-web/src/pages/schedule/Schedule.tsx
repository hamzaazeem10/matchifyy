import { Plus, RotateCw, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CourtSlotGroup } from '@/components/slots/CourtSlotGroup';
import { SlotDayLayout } from '@/components/slots/SlotDayLayout';
import { SlotManagerDialogs } from '@/components/slots/SlotManagerDialogs';
import { ScheduleGrid, ScheduleLegend } from '@/components/schedule/ScheduleGrid';
import { useSlotManager } from '@/hooks/useSlotManager';
import { useAuth } from '@/hooks/useAuth';
import { formatDateLabel } from '@/utils/formatters';

/**
 * The facility's day at a glance: courts as rows and time as columns on larger screens,
 * a list per court on phones. Shares data and actions with the Slots page.
 */
export function Schedule() {
  const m = useSlotManager();
  const canEdit = useAuth().user?.role === 'ground_owner'; // front-desk staff can block and unblock only

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl text-text">Schedule</h1>
          <p className="mt-1 text-sm text-text-muted">
            Every court for <span className="text-text">{formatDateLabel(m.date)}</span>.{' '}
            {canEdit ? 'Select a slot to manage it, or an empty hour to add one.' : 'Select a slot to see it, block it or open its booking.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" icon={<RotateCw size={16} />} onClick={m.retrySlots} aria-label="Refresh schedule">
            Refresh
          </Button>
          {canEdit && (
            <>
              <Button variant="secondary" icon={<Wand2 size={16} />} disabled={m.operatingCourts.length === 0} onClick={() => m.setBulkOpen(true)}>
                Generate slots
              </Button>
              <Button icon={<Plus size={16} />} disabled={m.operatingCourts.length === 0} onClick={() => m.openCreate()}>
                Add slot
              </Button>
            </>
          )}
        </div>
      </div>

      <SlotDayLayout manager={m}>
        <div className="hidden flex-col gap-3 md:flex">
          <ScheduleLegend />
          <ScheduleGrid
            date={m.date}
            rows={m.groups}
            occupiedByCourt={m.slotsByCourt}
            facilityNameFor={m.facilityNameFor}
            onSlotClick={(s) => m.setDetailId(s.id)}
            onCreate={canEdit ? (courtId, start, end) => m.openCreate(courtId, start, end) : undefined}
          />
        </div>

        {/* Phones: one card per court instead of a wide grid. */}
        <div className="flex flex-col gap-4 md:hidden">
          {m.groups.map(({ court, slots }) => (
            <CourtSlotGroup
              key={court.id}
              court={court}
              facilityName={m.facilityNameFor(court.ground_id)}
              slots={slots}
              onSlotClick={(s) => m.setDetailId(s.id)}
              onAddSlots={canEdit ? (id) => m.openCreate(id) : undefined}
            />
          ))}
        </div>
      </SlotDayLayout>

      <SlotManagerDialogs manager={m} canEdit={canEdit} />
    </div>
  );
}
