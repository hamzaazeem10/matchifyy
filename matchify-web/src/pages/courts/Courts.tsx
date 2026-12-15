import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, LandPlot, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/LoadingState';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CourtCard } from '@/components/courts/CourtCard';
import { CourtFilters } from '@/components/courts/CourtFilters';
import { CourtForm } from '@/components/courts/CourtForm';
import { CourtDetailsModal } from '@/components/courts/CourtDetailsModal';
import { FacilitySelector } from '@/components/courts/FacilitySelector';
import { emptyCourtFormValues } from '@/utils/courtConstants';
import { useToast } from '@/hooks/useToast';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import type {
  CourtWithDetails,
  CourtFormValues,
  CourtStatus,
  FacilityWithDetails,
} from '@/types';

type FormMode = { type: 'add' } | { type: 'edit'; court: CourtWithDetails };
type ConfirmAction =
  | { type: 'delete'; court: CourtWithDetails }
  | { type: 'status'; court: CourtWithDetails; status: CourtStatus };

export function Courts() {
  const navigate = useNavigate();

  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [loading, setLoading] = useState(true);

  // A facility's own page links here with ?facility=<id>, so its courts show first.
  const [searchParams] = useSearchParams();
  const [facilityId, setFacilityId] = useState<string | 'all'>(() => searchParams.get('facility') ?? 'all');
  const [search, setSearch] = useState('');
  const [sportId, setSportId] = useState<string | 'all'>('all');
  const [status, setStatus] = useState<CourtStatus | 'all'>('all');
  const [indoorOutdoor, setIndoorOutdoor] = useState<'indoor' | 'outdoor' | 'all'>('all');

  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [detailsCourt, setDetailsCourt] = useState<CourtWithDetails | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  // A rejected save (duplicate name, invalid value, lost session) keeps the form open and says why.
  const saveFailed = (err: unknown) => toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });

  useEffect(() => {
    let active = true;
    Promise.all([courtService.getAll(), groundService.getAll()]).then(([courtsData, facilitiesData]) => {
      if (active) {
        setCourts(courtsData);
        setFacilities(facilitiesData);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const facilitiesById = useMemo(() => {
    const map: Record<string, FacilityWithDetails> = {};
    facilities.forEach((f) => {
      map[f.id] = f;
    });
    return map;
  }, [facilities]);

  const facilityName = useCallback(
    (groundId: string): string => facilitiesById[groundId]?.name ?? 'Unknown Facility',
    [facilitiesById]
  );

  const courtCountByFacility = useMemo(() => {
    const counts: Record<string, number> = {};
    courts.forEach((c) => {
      counts[c.ground_id] = (counts[c.ground_id] ?? 0) + 1;
    });
    return counts;
  }, [courts]);

  const filteredCourts = useMemo(() => {
    let result = [...courts];

    if (facilityId !== 'all') {
      result = result.filter((c) => c.ground_id === facilityId);
    }

    if (search.trim()) {
      const query = search.trim().toLowerCase();
      result = result.filter(
        (c) =>
          c.name.toLowerCase().includes(query) ||
          facilityName(c.ground_id).toLowerCase().includes(query) ||
          c.sport.name.toLowerCase().includes(query)
      );
    }

    if (sportId !== 'all') {
      result = result.filter((c) => c.sport_id === sportId);
    }

    if (status !== 'all') {
      result = result.filter((c) => c.status === status);
    }

    if (indoorOutdoor !== 'all') {
      result = result.filter((c) => (indoorOutdoor === 'indoor' ? c.is_indoor : !c.is_indoor));
    }

    return result.sort((a, b) => a.name.localeCompare(b.name));
  }, [courts, facilityId, search, sportId, status, indoorOutdoor, facilityName]);

  const hasFiltersApplied =
    search.trim() !== '' ||
    sportId !== 'all' ||
    status !== 'all' ||
    indoorOutdoor !== 'all' ||
    facilityId !== 'all';

  function clearFilters() {
    setSearch('');
    setSportId('all');
    setStatus('all');
    setIndoorOutdoor('all');
    setFacilityId('all');
  }

  async function handleFormSubmit(values: CourtFormValues) {
    setSubmitting(true);
    try {
      if (formMode?.type === 'edit') {
        const updated = await courtService.update(formMode.court.id, values);
        setCourts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } else {
        const created = await courtService.create(values);
        setCourts((prev) => [created, ...prev]);
      }
      setFormMode(null);
    } catch (err) {
      saveFailed(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChangeStatus(court: CourtWithDetails, nextStatus: CourtStatus) {
    try {
      const updated = await courtService.setStatus(court.id, nextStatus);
      setCourts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setDetailsCourt((prev) => (prev && prev.id === updated.id ? updated : prev));
    } catch (err) {
      toast({ title: 'Couldn’t change the court', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function handleDelete(court: CourtWithDetails) {
    try {
      await courtService.remove(court.id);
      setCourts((prev) => prev.filter((c) => c.id !== court.id));
      setDetailsCourt((prev) => (prev && prev.id === court.id ? null : prev));
    } catch (err) {
      toast({ title: 'Couldn’t delete the court', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  function courtFormInitialValues(mode: FormMode): CourtFormValues {
    if (mode.type === 'edit') {
      const c = mode.court;
      return {
        facilityId: c.ground_id,
        name: c.name,
        sportId: c.sport_id,
        courtType: c.surface_type ?? '',
        isIndoor: c.is_indoor ? 'indoor' : 'outdoor',
        capacity: c.capacity?.toString() ?? '',
        pricePerHour: c.base_price_per_hour.toString(),
        description: c.description ?? '',
        status: c.status,
      };
    }
    return {
      ...emptyCourtFormValues,
      facilityId: facilityId !== 'all' ? facilityId : '',
    };
  }

  const statusChangeLabel: Record<CourtStatus, string> = {
    active: 'Set Active',
    maintenance: 'Set to Maintenance',
    inactive: 'Set Inactive',
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Courts</h1>
          <p className="mt-1 text-sm text-text-muted">
            Manage the courts and playing areas across your facilities.
          </p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setFormMode({ type: 'add' })}>
          Add Court
        </Button>
      </div>

      {loading ? (
        <LoadingState />
      ) : courts.length === 0 ? (
        <EmptyState
          icon={LandPlot}
          title="No courts yet"
          description="Add your first court to a facility to start managing availability and bookings."
          action={
            <Button icon={<Plus size={16} />} onClick={() => setFormMode({ type: 'add' })}>
              Add Court
            </Button>
          }
        />
      ) : (
        <>
          <FacilitySelector
            facilities={facilities}
            selectedId={facilityId}
            onSelect={setFacilityId}
            courtCountByFacility={courtCountByFacility}
            totalCourtCount={courts.length}
          />

          <CourtFilters
            search={search}
            onSearchChange={setSearch}
            sportId={sportId}
            onSportChange={setSportId}
            status={status}
            onStatusChange={setStatus}
            indoorOutdoor={indoorOutdoor}
            onIndoorOutdoorChange={setIndoorOutdoor}
            hasFiltersApplied={hasFiltersApplied}
            onClearFilters={clearFilters}
          />

          {filteredCourts.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No courts found"
              description="Try adjusting your search or filters, or choose a different facility."
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Clear Filters
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {filteredCourts.map((court) => (
                <CourtCard
                  key={court.id}
                  court={court}
                  facilityName={facilityName(court.ground_id)}
                  onViewDetails={setDetailsCourt}
                  onEdit={(c) => setFormMode({ type: 'edit', court: c })}
                  onManageSlots={() => navigate('/slots')}
                  onChangeStatus={(c, s) => setConfirmAction({ type: 'status', court: c, status: s })}
                  onDelete={(c) => setConfirmAction({ type: 'delete', court: c })}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={!!formMode}
        onClose={() => setFormMode(null)}
        title={formMode?.type === 'edit' ? 'Edit Court' : 'Add Court'}
        description={
          formMode?.type === 'edit'
            ? 'Update the details for this court.'
            : 'Add a new court to one of your facilities.'
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormMode(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" form="court-form" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save Court'}
            </Button>
          </>
        }
      >
        {formMode && (
          <CourtForm
            formId="court-form"
            initialValues={courtFormInitialValues(formMode)}
            facilities={facilities}
            onSubmit={handleFormSubmit}
          />
        )}
      </Modal>

      <CourtDetailsModal
        court={detailsCourt}
        facilityName={detailsCourt ? facilityName(detailsCourt.ground_id) : ''}
        onClose={() => setDetailsCourt(null)}
        onEdit={(c) => {
          setDetailsCourt(null);
          setFormMode({ type: 'edit', court: c });
        }}
        onChangeStatus={(c, s) => setConfirmAction({ type: 'status', court: c, status: s })}
        onDelete={(c) => setConfirmAction({ type: 'delete', court: c })}
      />

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmAction?.type === 'delete' ? 'Delete Court' : 'Change Court Status'}
        description={
          confirmAction?.type === 'delete'
            ? `Are you sure you want to delete "${confirmAction.court.name}"? It will be removed from ${facilityName(confirmAction.court.ground_id)}'s court list. This action cannot be undone.`
            : confirmAction?.type === 'status'
              ? `Change the status of "${confirmAction.court.name}" to "${statusChangeLabel[confirmAction.status].replace('Set ', '').replace('to ', '')}"?`
              : ''
        }
        confirmLabel={
          confirmAction?.type === 'delete'
            ? 'Delete'
            : confirmAction?.type === 'status'
              ? statusChangeLabel[confirmAction.status]
              : 'Confirm'
        }
        danger={confirmAction?.type === 'delete'}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (!confirmAction) return;
          return confirmAction.type === 'delete' ? handleDelete(confirmAction.court) : handleChangeStatus(confirmAction.court, confirmAction.status);
        }}
      />
    </div>
  );
}
