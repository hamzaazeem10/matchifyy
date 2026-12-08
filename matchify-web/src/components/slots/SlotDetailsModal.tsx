import { Ban, Lock } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SlotStatusBadge } from '@/components/slots/SlotStatusBadge';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { CourtWithDetails, Slot } from '@/types';

interface SlotDetailsModalProps {
  slot: Slot;
  court: CourtWithDetails;
  facilityName: string;
  onClose: () => void;
  /** Leave out for front-desk staff, who can block and unblock but not change or delete slots. */
  onEdit?: (slot: Slot) => void;
  onToggleBlock: (slot: Slot) => void;
  onDelete?: (slot: Slot) => void;
  onViewBooking: (slot: Slot) => void;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-sm font-medium text-text">{children}</dd>
    </div>
  );
}

export function SlotDetailsModal({ slot, court, facilityName, onClose, onEdit, onToggleBlock, onDelete, onViewBooking }: SlotDetailsModalProps) {
  const booked = slot.status === 'booked';
  return (
    <Modal
      open
      onClose={onClose}
      title="Slot details"
      size="sm"
      footer={
        booked ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => onViewBooking(slot)}>View booking</Button>
          </>
        ) : (
          <>
            {onDelete && (
              <Button variant="danger" onClick={() => onDelete(slot)}>
                Delete
              </Button>
            )}
            <Button variant="secondary" onClick={() => onToggleBlock(slot)}>
              {slot.status === 'blocked' ? 'Unblock' : 'Block'}
            </Button>
            {onEdit && <Button onClick={() => onEdit(slot)}>Edit</Button>}
          </>
        )
      }
    >
      <dl className="divide-y divide-border">
        <Row label="Court">{court.name}</Row>
        <Row label="Facility">{facilityName}</Row>
        <Row label="Sport">{court.sport.name}</Row>
        <Row label="Date">{formatDateLabel(slot.date)}</Row>
        <Row label="Time">{formatTimeRange(slot.start_time, slot.end_time)}</Row>
        <Row label="Price">
          {formatPKR(slot.price)}
          {slot.pricing_rule && slot.base_price !== undefined && (
            <span className="block text-xs text-text-muted">
              {slot.pricing_rule.name} · normally {formatPKR(slot.base_price)}
            </span>
          )}
        </Row>
        <Row label="Status">
          <SlotStatusBadge status={slot.status} />
        </Row>
      </dl>

      {booked && (
        <p className="mt-4 flex items-start gap-2.5 rounded-lg border border-info/20 bg-info-soft px-3 py-2.5 text-xs text-info">
          <Lock size={14} className="mt-0.5 shrink-0" />
          This slot is booked by a player. It can only be changed from Bookings, so it can&apos;t be edited, blocked or deleted here.
        </p>
      )}
      {slot.status === 'blocked' && (
        <p className="mt-4 flex items-start gap-2.5 rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-xs text-text-muted">
          <Ban size={14} className="mt-0.5 shrink-0" />
          Blocked slots are hidden from players. Unblock it to make it bookable again.
        </p>
      )}
    </Modal>
  );
}
