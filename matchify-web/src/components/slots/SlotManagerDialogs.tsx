import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { BulkSlotModal } from '@/components/slots/BulkSlotModal';
import { SlotDetailsModal } from '@/components/slots/SlotDetailsModal';
import { SlotFormModal } from '@/components/slots/SlotFormModal';
import type { SlotManager } from '@/hooks/useSlotManager';
import { slotService } from '@/services/slotService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';

/** The create / edit / bulk / details / delete dialogs shared by the Slots and Schedule pages. */
/** `canEdit` is off for front-desk staff: they can block and unblock, not create, change or delete. */
export function SlotManagerDialogs({ manager: m, canEdit = true }: { manager: SlotManager; canEdit?: boolean }) {
  return (
    <>
      {m.form && (
        <SlotFormModal
          key={m.form.mode === 'edit' ? m.form.slot.id : 'create'}
          mode={m.form.mode}
          initial={
            m.form.mode === 'edit'
              ? {
                  courtId: m.form.slot.court_id,
                  date: m.form.slot.date,
                  startTime: m.form.slot.start_time,
                  endTime: m.form.slot.end_time,
                  price: String(m.form.slot.price),
                }
              : m.form.initial
          }
          courts={m.operatingCourts}
          facilityNameFor={m.facilityNameFor}
          viewedDate={m.date}
          slotsForViewedDate={m.slots}
          ignoreSlotId={m.form.mode === 'edit' ? m.form.slot.id : undefined}
          onSubmit={m.handleFormSubmit}
          onClose={() => m.setForm(null)}
        />
      )}

      {m.bulkOpen && (
        <BulkSlotModal
          initial={m.bulkInitial}
          courts={m.operatingCourts}
          facilityNameFor={m.facilityNameFor}
          onSubmit={m.handleBulkSubmit}
          onClose={() => m.setBulkOpen(false)}
        />
      )}

      {m.detailSlot && m.detailCourt && (
        <SlotDetailsModal
          slot={m.detailSlot}
          court={m.detailCourt}
          facilityName={m.facilityNameFor(m.detailCourt.ground_id)}
          onClose={() => m.setDetailId(null)}
          onEdit={
            canEdit
              ? (s) => {
                  m.setDetailId(null);
                  m.setForm({ mode: 'edit', slot: s });
                }
              : undefined
          }
          onToggleBlock={(s) => {
            m.setDetailId(null);
            const next = s.status === 'blocked' ? 'available' : 'blocked';
            m.perform(() => slotService.setStatus(s.id, next), next === 'blocked' ? 'Slot blocked' : 'Slot unblocked');
          }}
          onDelete={
            canEdit
              ? (s) => {
                  m.setDetailId(null);
                  m.setDeleteTarget(s);
                }
              : undefined
          }
          onViewBooking={(s) => {
            m.setDetailId(null);
            m.viewBooking(s);
          }}
        />
      )}

      <ConfirmDialog
        open={!!m.deleteTarget}
        title="Delete this slot?"
        description={
          m.deleteTarget
            ? `The ${formatTimeRange(m.deleteTarget.start_time, m.deleteTarget.end_time)} slot on ${formatDateLabel(m.deleteTarget.date)} will be removed and players will no longer see it. This can't be undone.`
            : ''
        }
        confirmLabel="Delete slot"
        danger
        onClose={() => m.setDeleteTarget(null)}
        onConfirm={() => {
          const target = m.deleteTarget;
          if (target) m.perform(() => slotService.remove(target.id), 'Slot deleted');
        }}
      />
    </>
  );
}
