import { Building2, Users, Home, Sun, CalendarCheck, Pencil, PlayCircle, Wrench, Ban, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CourtStatusBadge } from './CourtStatusBadge';
import { formatPKR } from '@/utils/formatters';
import type { CourtWithDetails, CourtStatus } from '@/types';

interface CourtDetailsModalProps {
  court: CourtWithDetails | null;
  facilityName: string;
  onClose: () => void;
  onEdit: (court: CourtWithDetails) => void;
  onChangeStatus: (court: CourtWithDetails, status: CourtStatus) => void;
  onDelete: (court: CourtWithDetails) => void;
}

export function CourtDetailsModal({
  court,
  facilityName,
  onClose,
  onEdit,
  onChangeStatus,
  onDelete,
}: CourtDetailsModalProps) {
  if (!court) return null;

  return (
    <Modal
      open={!!court}
      onClose={onClose}
      title={court.name}
      description={facilityName}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button icon={<Pencil size={15} />} onClick={() => onEdit(court)}>
            Edit Court
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <CourtStatusBadge status={court.status} />
          <span className="text-sm font-semibold text-text tabular-nums">
            {formatPKR(court.base_price_per_hour)}/hr
          </span>
        </div>

        {court.description && (
          <p className="text-sm leading-relaxed text-text-muted">{court.description}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          <Badge tone="neutral">{court.sport.name}</Badge>
          <Badge tone="neutral">{court.surface_type}</Badge>
          <Badge tone="neutral">
            {court.is_indoor ? <Home size={11} /> : <Sun size={11} />}
            {court.is_indoor ? 'Indoor' : 'Outdoor'}
          </Badge>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-raised p-3">
          <Building2 size={16} className="mt-0.5 shrink-0 text-text-faint" />
          <div>
            <p className="text-xs text-text-faint">Facility</p>
            <p className="text-sm text-text">{facilityName}</p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-surface-raised p-4">
          <div className="flex flex-col items-center gap-1 text-center">
            <Users size={16} className="text-text-faint" />
            <span className="text-base font-semibold text-text tabular-nums">
              {court.capacity}
            </span>
            <span className="text-[11px] text-text-faint">Capacity</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <CalendarCheck size={16} className="text-text-faint" />
            <span className="text-base font-semibold text-text tabular-nums">
              {court.todaysBookingsCount}
            </span>
            <span className="text-[11px] text-text-faint">Bookings Today</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <span className="text-base font-semibold text-text tabular-nums">
              {court.todaysBookingsCount}/{court.totalSlotsToday}
            </span>
            <span className="text-[11px] text-text-faint">Slots Booked Today</span>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs text-text-faint">Quick Actions</p>
          <div className="flex flex-wrap gap-2">
            {court.status !== 'active' && (
              <Button
                variant="secondary"
                size="sm"
                icon={<PlayCircle size={14} />}
                onClick={() => onChangeStatus(court, 'active')}
              >
                Set Active
              </Button>
            )}
            {court.status !== 'maintenance' && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Wrench size={14} />}
                onClick={() => onChangeStatus(court, 'maintenance')}
              >
                Set to Maintenance
              </Button>
            )}
            {court.status !== 'inactive' && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Ban size={14} />}
                onClick={() => onChangeStatus(court, 'inactive')}
              >
                Set Inactive
              </Button>
            )}
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={14} />}
              onClick={() => onDelete(court)}
            >
              Delete Court
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
