import { approvalStatusOf } from '@/data/moderation';
import { MapPin, Star, Layers, CalendarCheck, Eye, Pencil, LandPlot, CalendarClock, PauseCircle, PlayCircle, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dropdown } from '@/components/ui/Dropdown';
import type { DropdownMenuItem } from '@/components/ui/Dropdown';
import { FacilityStatusBadge } from './FacilityStatusBadge';
import { formatPKR } from '@/utils/formatters';
import type { FacilityWithDetails } from '@/types';

interface FacilityCardProps {
  facility: FacilityWithDetails;
  onViewDetails: (facility: FacilityWithDetails) => void;
  onEdit: (facility: FacilityWithDetails) => void;
  onManageCourts: (facility: FacilityWithDetails) => void;
  onManageSlots: (facility: FacilityWithDetails) => void;
  onToggleClose: (facility: FacilityWithDetails) => void;
  onDelete: (facility: FacilityWithDetails) => void;
}

export function FacilityCard({
  facility,
  onViewDetails,
  onEdit,
  onManageCourts,
  onManageSlots,
  onToggleClose,
  onDelete,
}: FacilityCardProps) {
  const isClosed = facility.status === 'temporarily_closed';

  const menuItems: DropdownMenuItem[] = [
    { id: 'view', label: 'View Details', icon: Eye, onClick: () => onViewDetails(facility) },
    { id: 'edit', label: 'Edit Facility', icon: Pencil, onClick: () => onEdit(facility) },
    { id: 'courts', label: 'Manage Courts', icon: LandPlot, onClick: () => onManageCourts(facility) },
    { id: 'slots', label: 'Manage Slots', icon: CalendarClock, onClick: () => onManageSlots(facility) },
    {
      id: 'toggle-close',
      label: isClosed ? 'Reactivate Facility' : 'Temporarily Close',
      icon: isClosed ? PlayCircle : PauseCircle,
      onClick: () => onToggleClose(facility),
      divider: true,
    },
    {
      id: 'delete',
      label: 'Delete Facility',
      icon: Trash2,
      onClick: () => onDelete(facility),
      danger: true,
    },
  ];

  return (
    <Card padding="md" className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base text-text">{facility.name}</h2>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-text-faint">
            <MapPin size={13} className="shrink-0" />
            <span className="truncate">{facility.city}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <FacilityStatusBadge status={facility.status} />
            {(facility.approvalStatus ?? approvalStatusOf(facility.id)) === 'pending' && <Badge tone="warning">Awaiting approval</Badge>}
            {(facility.approvalStatus ?? approvalStatusOf(facility.id)) === 'rejected' && <Badge tone="danger">Not approved</Badge>}
          <Dropdown items={menuItems} label={`Actions for ${facility.name}`} />
        </div>
      </div>

      <p className="line-clamp-2 text-sm leading-relaxed text-text-muted">
        {facility.description}
      </p>

      <div className="flex flex-wrap gap-1.5">
        {facility.sports.map((sport) => (
          <Badge key={sport.id} tone="neutral">
            {sport.name}
          </Badge>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-surface-raised p-3">
        <div className="flex flex-col items-center gap-1 text-center">
          <Layers size={15} className="text-text-faint" />
          <span className="text-sm font-semibold text-text tabular-nums">
            {facility.courtsCount}
          </span>
          <span className="text-[11px] text-text-faint">Courts</span>
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          <Star size={15} className="text-text-faint" />
          <span className="text-sm font-semibold text-text tabular-nums">
            {facility.rating.toFixed(1)}
          </span>
          <span className="text-[11px] text-text-faint">{facility.reviewsCount} reviews</span>
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          <CalendarCheck size={15} className="text-text-faint" />
          <span className="text-sm font-semibold text-text tabular-nums">
            {facility.todaysBookingsCount}
          </span>
          <span className="text-[11px] text-text-faint">Today</span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border pt-4">
        <div>
          <p className="text-[11px] text-text-faint">Starting from</p>
          <p className="text-sm font-semibold text-text tabular-nums">
            {formatPKR(facility.startingPricePerHour)}/hr
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onViewDetails(facility)}>
          View Details
        </Button>
      </div>
    </Card>
  );
}
