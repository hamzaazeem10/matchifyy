import {
  Building2,
  Users,
  Home,
  Sun,
  CalendarCheck,
  Eye,
  Pencil,
  CalendarClock,
  Trash2,
  PlayCircle,
  Wrench,
  Ban,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dropdown } from '@/components/ui/Dropdown';
import type { DropdownMenuItem } from '@/components/ui/Dropdown';
import { CourtStatusBadge } from './CourtStatusBadge';
import { formatPKR } from '@/utils/formatters';
import type { CourtWithDetails, CourtStatus } from '@/types';

interface CourtCardProps {
  court: CourtWithDetails;
  facilityName: string;
  onViewDetails: (court: CourtWithDetails) => void;
  onEdit: (court: CourtWithDetails) => void;
  onManageSlots: (court: CourtWithDetails) => void;
  onChangeStatus: (court: CourtWithDetails, status: CourtStatus) => void;
  onDelete: (court: CourtWithDetails) => void;
}

export function CourtCard({
  court,
  facilityName,
  onViewDetails,
  onEdit,
  onManageSlots,
  onChangeStatus,
  onDelete,
}: CourtCardProps) {
  const statusMenuItems: DropdownMenuItem[] = [];
  if (court.status !== 'active') {
    statusMenuItems.push({
      id: 'set-active',
      label: 'Set to Active',
      icon: PlayCircle,
      onClick: () => onChangeStatus(court, 'active'),
    });
  }
  if (court.status !== 'maintenance') {
    statusMenuItems.push({
      id: 'set-maintenance',
      label: 'Set to Maintenance',
      icon: Wrench,
      onClick: () => onChangeStatus(court, 'maintenance'),
    });
  }
  if (court.status !== 'inactive') {
    statusMenuItems.push({
      id: 'set-inactive',
      label: 'Set to Inactive',
      icon: Ban,
      onClick: () => onChangeStatus(court, 'inactive'),
    });
  }

  const menuItems: DropdownMenuItem[] = [
    { id: 'view', label: 'View Details', icon: Eye, onClick: () => onViewDetails(court) },
    { id: 'edit', label: 'Edit Court', icon: Pencil, onClick: () => onEdit(court) },
    { id: 'slots', label: 'Manage Slots', icon: CalendarClock, onClick: () => onManageSlots(court) },
    ...statusMenuItems.map((item, i) => (i === 0 ? { ...item, divider: true } : item)),
    {
      id: 'delete',
      label: 'Delete Court',
      icon: Trash2,
      onClick: () => onDelete(court),
      danger: true,
      divider: true,
    },
  ];

  return (
    <Card padding="md" className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base text-text">{court.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-text-faint">
            <Building2 size={13} className="shrink-0" />
            <span className="truncate">{facilityName}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CourtStatusBadge status={court.status} />
          <Dropdown items={menuItems} label={`Actions for ${court.name}`} />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Badge tone="neutral">{court.sport.name}</Badge>
        <Badge tone="neutral">{court.surface_type}</Badge>
        <Badge tone="neutral">
          {court.is_indoor ? <Home size={11} /> : <Sun size={11} />}
          {court.is_indoor ? 'Indoor' : 'Outdoor'}
        </Badge>
      </div>

      {court.description && (
        <p className="line-clamp-2 text-sm leading-relaxed text-text-muted">
          {court.description}
        </p>
      )}

      <div className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-surface-raised p-3">
        <div className="flex flex-col items-center gap-1 text-center">
          <Users size={15} className="text-text-faint" />
          <span className="text-sm font-semibold text-text tabular-nums">{court.capacity}</span>
          <span className="text-[11px] text-text-faint">Capacity</span>
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          <CalendarCheck size={15} className="text-text-faint" />
          <span className="text-sm font-semibold text-text tabular-nums">
            {court.todaysBookingsCount}
          </span>
          <span className="text-[11px] text-text-faint">Today</span>
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          <span className="text-sm font-semibold text-text tabular-nums">
            {court.todaysBookingsCount}/{court.totalSlotsToday}
          </span>
          <span className="text-[11px] text-text-faint">Slots Booked</span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border pt-4">
        <div>
          <p className="text-[11px] text-text-faint">Price</p>
          <p className="text-sm font-semibold text-text tabular-nums">
            {formatPKR(court.base_price_per_hour)}/hr
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onViewDetails(court)}>
          View Details
        </Button>
      </div>
    </Card>
  );
}
