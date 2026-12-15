import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Building2, SearchX, CalendarCheck, Layers, Star, Clock3 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { FacilityCard } from '@/components/facilities/FacilityCard';
import { FacilityFilters } from '@/components/facilities/FacilityFilters';
import { FacilityFormModal } from '@/components/facilities/FacilityFormModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { approvalStatusOf } from '@/data/moderation';
import { useToast } from '@/hooks/useToast';
import { groundService } from '@/services/groundService';
import type { FacilityWithDetails, FacilityFormValues, GroundStatus, FacilitySortOption } from '@/types';

type ConfirmAction = { type: 'delete'; facility: FacilityWithDetails } | { type: 'toggle-close'; facility: FacilityWithDetails };

/** Below this many facilities the search and filters are just clutter. */
const FILTER_FROM = 4;

/** The owner's portfolio: only their own facilities (the API lists nothing else). Each card opens that facility's page. */
export function Facilities() {
  const navigate = useNavigate();
  const toast = useToast();

  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [attempt, setAttempt] = useState(0);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<GroundStatus | 'all'>('all');
  const [sportFilter, setSportFilter] = useState('all');
  const [sort, setSort] = useState<FacilitySortOption>('name_asc');

  const [editing, setEditing] = useState<FacilityWithDetails | 'new' | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    groundService
      .getAll()
      .then((data) => {
        if (!active) return;
        setFacilities(data);
        setStatus('ready');
      })
      .catch(() => active && setStatus('error'));
    return () => {
      active = false;
    };
  }, [attempt]);

  const filteredFacilities = useMemo(() => {
    let result = [...facilities];
    if (search.trim()) {
      const query = search.trim().toLowerCase();
      result = result.filter((f) => [f.name, f.city, f.address].some((v) => v.toLowerCase().includes(query)));
    }
    if (statusFilter !== 'all') result = result.filter((f) => f.status === statusFilter);
    if (sportFilter !== 'all') result = result.filter((f) => f.sports.some((s) => s.id === sportFilter));
    switch (sort) {
      case 'name_asc':
        result.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'rating_desc':
        result.sort((a, b) => b.rating - a.rating);
        break;
      case 'bookings_desc':
        result.sort((a, b) => b.todaysBookingsCount - a.todaysBookingsCount);
        break;
      case 'newest':
        result.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        break;
    }
    return result;
  }, [facilities, search, statusFilter, sportFilter, sort]);

  const summary = useMemo(() => {
    const rated = facilities.filter((f) => f.reviewsCount > 0);
    const reviews = rated.reduce((n, f) => n + f.reviewsCount, 0);
    return {
      courts: facilities.reduce((n, f) => n + f.courtsCount, 0),
      today: facilities.reduce((n, f) => n + f.todaysBookingsCount, 0),
      rating: reviews ? rated.reduce((n, f) => n + f.rating * f.reviewsCount, 0) / reviews : null,
      reviews,
      open: facilities.filter((f) => f.status === 'active').length,
      pending: facilities.filter((f) => (f.approvalStatus ?? approvalStatusOf(f.id)) === 'pending').length,
    };
  }, [facilities]);

  const hasFiltersApplied = search.trim() !== '' || statusFilter !== 'all' || sportFilter !== 'all';

  function clearFilters() {
    setSearch('');
    setStatusFilter('all');
    setSportFilter('all');
  }

  async function handleFormSubmit(values: FacilityFormValues, sports: FacilityWithDetails['sports']) {
    setSubmitting(true);
    try {
      if (editing && editing !== 'new') {
        const updated = await groundService.update(editing.id, values, sports);
        setFacilities((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
        setEditing(null);
      } else {
        const created = await groundService.create(values, sports);
        setFacilities((prev) => [created, ...prev]);
        setEditing(null);
        // Straight to the new facility's page: adding its courts is the next step.
        navigate(`/facilities/${created.id}`);
      }
    } catch (err) {
      // A rejected save (duplicate name, invalid value, lost session) keeps the form open and says why.
      toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleClose(facility: FacilityWithDetails) {
    const nextStatus: GroundStatus = facility.status === 'temporarily_closed' ? 'active' : 'temporarily_closed';
    try {
      const updated = await groundService.setStatus(facility.id, nextStatus);
      setFacilities((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
    } catch (err) {
      toast({ title: 'Couldn’t change the facility', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function handleDelete(facility: FacilityWithDetails) {
    try {
      await groundService.remove(facility.id);
      setFacilities((prev) => prev.filter((f) => f.id !== facility.id));
    } catch (err) {
      toast({ title: 'Couldn’t delete the facility', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="page-title">My Facilities</h1>
          <p className="mt-1 text-sm text-text-muted">The venues you run on Matchify. Open one to manage its courts, slots and bookings.</p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>
          Add facility
        </Button>
      </div>

      {status === 'error' ? (
        <ErrorState title="We couldn’t load your facilities" onRetry={() => { setStatus('loading'); setAttempt((a) => a + 1); }} />
      ) : status === 'loading' ? (
        <div className="flex flex-col gap-6" role="group" aria-busy="true" aria-label="Loading facilities">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-80" />
            ))}
          </div>
        </div>
      ) : facilities.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No facilities yet"
          description="Add your first venue. Once an admin approves it, players can find and book it."
          action={
            <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>
              Add facility
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard id="facilities" label="Facilities" value={String(facilities.length)} helperText={`${summary.open} open for booking`} icon={Building2} />
            <StatCard id="courts" label="Courts" value={String(summary.courts)} helperText="Across all your venues" icon={Layers} />
            <StatCard id="today" label="Booked today" value={String(summary.today)} helperText="Games on your courts today" icon={CalendarCheck} />
            <StatCard
              id="rating"
              label="Average rating"
              value={summary.rating === null ? '—' : summary.rating.toFixed(1)}
              helperText={summary.reviews ? `${summary.reviews} player reviews` : 'No reviews yet'}
              icon={Star}
            />
          </div>

          {summary.pending > 0 && (
            <div role="status" className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-sm text-text">
              <Clock3 size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
              <p>
                <span className="font-semibold">
                  {summary.pending === 1 ? '1 facility is' : `${summary.pending} facilities are`} waiting for approval.
                </span>{' '}
                Set up courts and slots meanwhile; players see them once an admin approves.
              </p>
            </div>
          )}

          {facilities.length >= FILTER_FROM && (
            <FacilityFilters
              search={search}
              onSearchChange={setSearch}
              status={statusFilter}
              onStatusChange={setStatusFilter}
              sportId={sportFilter}
              onSportChange={setSportFilter}
              sort={sort}
              onSortChange={setSort}
            />
          )}

          {filteredFacilities.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No facilities match your filters"
              description="Try adjusting your search or filters to see more results."
              action={
                hasFiltersApplied ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {filteredFacilities.map((facility) => (
                <FacilityCard
                  key={facility.id}
                  facility={facility}
                  onEdit={setEditing}
                  onNavigate={navigate}
                  onToggleClose={(f) => setConfirmAction({ type: 'toggle-close', facility: f })}
                  onDelete={(f) => setConfirmAction({ type: 'delete', facility: f })}
                />
              ))}
            </div>
          )}
        </>
      )}

      <FacilityFormModal editing={editing} submitting={submitting} onClose={() => setEditing(null)} onSubmit={handleFormSubmit} />

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmAction?.type === 'delete' ? 'Delete facility' : confirmAction?.facility.status === 'temporarily_closed' ? 'Reopen facility' : 'Close facility for now'}
        description={
          confirmAction?.type === 'delete'
            ? `Delete "${confirmAction.facility.name}"? This can’t be undone.`
            : confirmAction?.type === 'toggle-close'
              ? confirmAction.facility.status === 'temporarily_closed'
                ? `Reopen "${confirmAction.facility.name}"? Players can book it again straight away.`
                : `Close "${confirmAction.facility.name}" for now? Players can’t book it until you reopen it.`
              : ''
        }
        confirmLabel={
          confirmAction?.type === 'delete' ? 'Delete' : confirmAction?.facility.status === 'temporarily_closed' ? 'Reopen' : 'Close for now'
        }
        danger={confirmAction?.type === 'delete'}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (!confirmAction) return;
          return confirmAction.type === 'delete' ? handleDelete(confirmAction.facility) : handleToggleClose(confirmAction.facility);
        }}
      />
    </div>
  );
}
