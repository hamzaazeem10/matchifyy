import { Link } from 'react-router-dom';
import { approvalStatusOf } from '@/data/moderation';
import { MapPin, Star, Layers, CalendarCheck, ArrowRight, Pencil, LandPlot, CalendarClock, PauseCircle, PlayCircle, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Dropdown } from '@/components/ui/Dropdown';
import type { DropdownMenuItem } from '@/components/ui/Dropdown';
import { FacilityStatusBadge } from './FacilityStatusBadge';
import { formatPKR } from '@/utils/formatters';
import { sportImage } from '@/utils/sportImages';
import type { FacilityWithDetails } from '@/types';

interface FacilityCardProps {
  facility: FacilityWithDetails;
  onEdit: (facility: FacilityWithDetails) => void;
  onToggleClose: (facility: FacilityWithDetails) => void;
  onDelete: (facility: FacilityWithDetails) => void;
  /** Opens another owner page (courts, slots) filtered to this facility. */
  onNavigate: (path: string) => void;
}

/** One of the owner's facilities. The card opens its own page; the menu holds the quick actions. */
export function FacilityCard({ facility, onEdit, onToggleClose, onDelete, onNavigate }: FacilityCardProps) {
  const isClosed = facility.status === 'temporarily_closed';
  const approval = facility.approvalStatus ?? approvalStatusOf(facility.id);
  const page = `/facilities/${facility.id}`;
  const q = `?facility=${encodeURIComponent(facility.id)}`;

  const menuItems: DropdownMenuItem[] = [
    { id: 'edit', label: 'Edit details', icon: Pencil, onClick: () => onEdit(facility) },
    { id: 'courts', label: 'Manage courts', icon: LandPlot, onClick: () => onNavigate(`/courts${q}`) },
    { id: 'slots', label: 'Manage slots', icon: CalendarClock, onClick: () => onNavigate(`/slots${q}`) },
    {
      id: 'toggle-close',
      label: isClosed ? 'Reopen facility' : 'Close temporarily',
      icon: isClosed ? PlayCircle : PauseCircle,
      onClick: () => onToggleClose(facility),
      divider: true,
    },
    { id: 'delete', label: 'Delete facility', icon: Trash2, onClick: () => onDelete(facility), danger: true },
  ];

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-[var(--card-shadow)] transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-brand/40">
      <div className="relative h-32 overflow-hidden bg-pitch-deep">
        <img
          src={sportImage(facility.sports[0]?.name)}
          alt=""
          aria-hidden="true"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
        <div className="absolute left-4 top-4 flex flex-wrap gap-1.5">
          <FacilityStatusBadge status={facility.status} />
          {approval === 'pending' && <Badge tone="warning">Awaiting approval</Badge>}
          {approval === 'rejected' && <Badge tone="danger">Not approved</Badge>}
        </div>
        {/* Above the card-wide link, so the menu opens instead of the page. */}
        <div className="absolute right-3 top-3 z-10">
          <Dropdown items={menuItems} label={`Actions for ${facility.name}`} tone="image" />
        </div>
        <div className="absolute inset-x-4 bottom-3">
          <h2 className="truncate text-lg font-semibold text-white">
            {/* The whole card is the link (::after covers it); the heading names it for screen readers. */}
            <Link to={page} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
              {facility.name}
            </Link>
          </h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/75">
            <MapPin size={12} className="shrink-0" aria-hidden="true" />
            <span className="truncate">
              {facility.address}, {facility.city}
            </span>
          </p>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex flex-wrap gap-1.5">
          {facility.sports.map((sport) => (
            <Badge key={sport.id} tone="neutral">
              {sport.name}
            </Badge>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-2xl border border-border bg-surface-raised p-3 text-center">
          <div className="flex flex-col items-center gap-1">
            <Layers size={15} className="text-text-faint" aria-hidden="true" />
            <p className="text-sm font-semibold text-text tabular-nums">{facility.courtsCount}</p>
            <p className="text-[11px] text-text-faint">Courts</p>
          </div>
          <div className="flex flex-col items-center gap-1">
            <CalendarCheck size={15} className="text-text-faint" aria-hidden="true" />
            <p className="text-sm font-semibold text-text tabular-nums">{facility.todaysBookingsCount}</p>
            <p className="text-[11px] text-text-faint">Booked today</p>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Star size={15} className="text-text-faint" aria-hidden="true" />
            <p className="text-sm font-semibold text-text tabular-nums">{facility.reviewsCount ? facility.rating.toFixed(1) : '—'}</p>
            <p className="text-[11px] text-text-faint">{facility.reviewsCount} reviews</p>
          </div>
        </div>

        <div className="mt-auto flex items-center justify-between border-t border-border pt-4">
          <div>
            <p className="text-[11px] text-text-faint">Starting from</p>
            <p className="text-sm font-semibold text-text tabular-nums">
              {facility.courtsCount ? `${formatPKR(facility.startingPricePerHour)}/hr` : 'No courts yet'}
            </p>
          </div>
          <span aria-hidden="true" className="inline-flex items-center gap-1 text-sm font-semibold text-brand">
            Manage <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </div>
      </div>
    </article>
  );
}
