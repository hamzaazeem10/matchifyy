import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { CalendarClock, Info, LandPlot, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotsToolbar } from '@/components/slots/SlotsToolbar';
import type { SlotManager } from '@/hooks/useSlotManager';

interface SlotDayLayoutProps {
  manager: SlotManager;
  /** The day's content once courts and slots are loaded and at least one court is visible. */
  children: ReactNode;
}

/**
 * Loading, error and empty states, filters and the day summary around a day of slots.
 * Shared by the Slots list and the Schedule grid.
 */
export function SlotDayLayout({ manager: m, children }: SlotDayLayoutProps) {
  const isStaff = useAuth().user?.role === 'facility_staff';
  if (m.baseStatus === 'error') {
    return <ErrorState title="We couldn't load your courts" onRetry={m.retryBase} />;
  }
  if (m.baseStatus === 'loading') {
    return (
      <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading slots">
        <Skeleton className="h-28" />
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (m.courts.length === 0) {
    if (isStaff) {
      return <EmptyState icon={LandPlot} title="No courts yet" description="The facilities you work at don’t have any courts yet. Ask the owner to add them." />;
    }
    return (
      <EmptyState
        icon={LandPlot}
        title="Add a court first"
        description="Slots belong to courts. Add a court to one of your facilities, then come back to create its schedule."
        action={
          <Link to="/courts" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
            Go to Courts
          </Link>
        }
      />
    );
  }

  return (
    <>
      <SlotsToolbar
        date={m.date}
        onDateChange={m.setDate}
        facilities={m.facilities}
        facilityId={m.facilityId}
        onFacilityChange={m.setFacilityId}
        courts={m.operatingCourts}
        courtId={m.courtId}
        onCourtChange={m.setCourtId}
        sportId={m.sportId}
        onSportChange={m.setSportId}
        status={m.status}
        onStatusChange={m.setStatus}
        hasFilters={m.hasFilters}
        onClear={m.clearFilters}
      />

      <div className="grid grid-cols-3 gap-3" aria-label="Slot summary for this day">
        {(
          [
            ['Available', m.counts.available, 'text-brand'],
            ['Booked', m.counts.booked, 'text-info'],
            ['Blocked', m.counts.blocked, 'text-text-muted'],
          ] as const
        ).map(([label, value, tone]) => (
          <Card key={label} padding="sm">
            <p className="text-xs text-text-muted">{label}</p>
            <p className={['mt-1 font-display text-2xl font-bold tabular-nums', tone].join(' ')}>{m.loadingSlots ? '–' : value}</p>
          </Card>
        ))}
      </div>

      {m.hiddenCourtCount > 0 && (
        <p className="flex items-start gap-2 text-xs text-text-faint">
          <Info size={14} className="mt-0.5 shrink-0" />
          {m.hiddenCourtCount} {m.hiddenCourtCount === 1 ? 'court is' : 'courts are'} hidden because{' '}
          {m.hiddenCourtCount === 1 ? 'it is' : 'they are'} under maintenance, inactive, or in a closed facility.
        </p>
      )}

      {m.slotsError ? (
        <ErrorState title="We couldn't load slots for this day" onRetry={m.retrySlots} />
      ) : m.loadingSlots ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading slots">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : m.groups.length === 0 ? (
        <EmptyState
          icon={m.hasFilters ? SearchX : CalendarClock}
          title={m.hasFilters ? 'No slots match these filters' : 'No courts available to schedule'}
          description={
            m.hasFilters ? 'Try a different facility, sport or status.' : 'All of your courts are under maintenance, inactive, or in a closed facility.'
          }
          action={
            m.hasFilters ? (
              <Button variant="secondary" onClick={m.clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        children
      )}
    </>
  );
}
