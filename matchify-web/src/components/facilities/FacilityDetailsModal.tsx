import { MapPin, Phone, Mail, Star, Layers, CalendarCheck, Pencil } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { FacilityStatusBadge } from './FacilityStatusBadge';
import { formatPKR } from '@/utils/formatters';
import type { FacilityWithDetails } from '@/types';
import { describeDetails } from '@/utils/facilityDetails';
import { FacilityMap } from '@/components/map/LazyMaps';

interface FacilityDetailsModalProps {
  facility: FacilityWithDetails | null;
  onClose: () => void;
  onEdit: (facility: FacilityWithDetails) => void;
}

export function FacilityDetailsModal({ facility, onClose, onEdit }: FacilityDetailsModalProps) {
  if (!facility) return null;

  return (
    <Modal
      open={!!facility}
      onClose={onClose}
      title={facility.name}
      description={facility.city}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            icon={<Pencil size={15} />}
            onClick={() => {
              onEdit(facility);
            }}
          >
            Edit Facility
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <FacilityStatusBadge status={facility.status} />
          <div className="flex items-center gap-1 text-sm text-text">
            <Star size={15} className="text-warning" fill="currentColor" />
            <span className="font-semibold tabular-nums">{facility.rating.toFixed(1)}</span>
            <span className="text-text-faint">({facility.reviewsCount} reviews)</span>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-text-muted">{facility.description}</p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-raised p-3">
            <MapPin size={16} className="mt-0.5 shrink-0 text-text-faint" />
            <div>
              <p className="text-xs text-text-faint">Address</p>
              <p className="text-sm text-text">{facility.address}</p>
              <p className="text-sm text-text-muted">{facility.city}</p>
            </div>
          </div>
          {facility.latitude != null && facility.longitude != null && (
            <div className="sm:col-span-2">
              <FacilityMap point={{ lat: facility.latitude, lng: facility.longitude }} name={facility.name} />
            </div>
          )}
          <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-raised p-3">
            <Phone size={16} className="mt-0.5 shrink-0 text-text-faint" />
            <div>
              <p className="text-xs text-text-faint">Contact</p>
              <p className="text-sm text-text">{facility.phone}</p>
              <p className="flex items-center gap-1 text-sm text-text-muted">
                <Mail size={12} />
                {facility.email}
              </p>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs text-text-faint">Sports Offered</p>
          <div className="flex flex-wrap gap-1.5">
            {facility.sports.map((sport) => (
              <Badge key={sport.id} tone="neutral">
                {sport.name}
              </Badge>
            ))}
          </div>
        </div>

        {describeDetails(facility).length > 0 && (
          <dl className="flex flex-col gap-2 text-sm">
            {describeDetails(facility).map((d) => (
              <div key={d.label} className="flex gap-3">
                <dt className="w-20 shrink-0 text-text-faint">{d.label}</dt>
                <dd className="min-w-0 text-text">{d.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-surface-raised p-4">
          <div className="flex flex-col items-center gap-1 text-center">
            <Layers size={16} className="text-text-faint" />
            <span className="text-base font-semibold text-text tabular-nums">
              {facility.courtsCount}
            </span>
            <span className="text-[11px] text-text-faint">Courts</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <CalendarCheck size={16} className="text-text-faint" />
            <span className="text-base font-semibold text-text tabular-nums">
              {facility.todaysBookingsCount}
            </span>
            <span className="text-[11px] text-text-faint">Bookings Today</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <span className="text-base font-semibold text-brand tabular-nums">
              {formatPKR(facility.startingPricePerHour)}
            </span>
            <span className="text-[11px] text-text-faint">Starting / hr</span>
          </div>
        </div>
      </div>
    </Modal>
  );
}
