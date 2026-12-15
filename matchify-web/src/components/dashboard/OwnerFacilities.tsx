import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Plus } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { FacilityStatusBadge } from '@/components/facilities/FacilityStatusBadge';
import { groundService } from '@/services/groundService';
import { sportImage } from '@/utils/sportImages';
import type { FacilityWithDetails } from '@/types';

const SHOWN = 4;

/** The owner's own venues on their dashboard, each a shortcut to that venue's page. */
export function OwnerFacilities() {
  const [facilities, setFacilities] = useState<FacilityWithDetails[] | null>(null);

  useEffect(() => {
    let active = true;
    groundService
      .getAll()
      .then((data) => active && setFacilities(data))
      // The rest of the dashboard still works; this card just says where to go instead.
      .catch(() => active && setFacilities([]));
    return () => {
      active = false;
    };
  }, []);

  // Busiest first: the venue that needs attention today leads.
  const shown = [...(facilities ?? [])].sort((a, b) => b.todaysBookingsCount - a.todaysBookingsCount).slice(0, SHOWN);

  return (
    <Card>
      <CardHeader
        title="Your facilities"
        description="Open one to run its courts, slots and bookings."
        action={
          <Link to="/facilities" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline">
            {facilities && facilities.length > SHOWN ? `All ${facilities.length}` : 'Manage'} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      {facilities === null ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Loading your facilities">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <Link
          to="/facilities"
          className="flex items-center gap-3 rounded-2xl border border-dashed border-border p-4 text-sm text-text-muted hover:border-brand hover:text-text"
        >
          <Plus size={18} aria-hidden="true" /> Add your first facility
        </Link>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shown.map((f) => (
            <li key={f.id}>
              <Link
                to={`/facilities/${f.id}`}
                className="group relative flex h-28 flex-col justify-end overflow-hidden rounded-2xl bg-pitch-deep p-3.5 text-white"
              >
                <img
                  src={sportImage(f.sports[0]?.name)}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/10" />
                <span className="absolute left-3 top-3">
                  <FacilityStatusBadge status={f.status} />
                </span>
                <span className="relative flex items-center gap-1.5 truncate text-sm font-semibold">
                  <Building2 size={14} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{f.name}</span>
                </span>
                <span className="relative mt-0.5 text-xs text-white/75">
                  {f.todaysBookingsCount} booked today · {f.courtsCount} {f.courtsCount === 1 ? 'court' : 'courts'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
