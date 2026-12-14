import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Building2, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/LoadingState';
import { FacilityCard } from '@/components/facilities/FacilityCard';
import { FacilityFilters } from '@/components/facilities/FacilityFilters';
import { FacilityForm } from '@/components/facilities/FacilityForm';
import { emptyFacilityFormValues } from '@/utils/facilityConstants';
import { FacilityDetailsModal } from '@/components/facilities/FacilityDetailsModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/hooks/useToast';
import { groundService } from '@/services/groundService';
import { detailFormValues } from '@/utils/facilityDetails';
import type {
  FacilityWithDetails,
  FacilityFormValues,
  GroundStatus,
  FacilitySortOption,
} from '@/types';

type FormMode = { type: 'add' } | { type: 'edit'; facility: FacilityWithDetails };
type ConfirmAction =
  | { type: 'delete'; facility: FacilityWithDetails }
  | { type: 'toggle-close'; facility: FacilityWithDetails };

export function Facilities() {
  const navigate = useNavigate();

  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<GroundStatus | 'all'>('all');
  const [sportFilter, setSportFilter] = useState('all');
  const [sort, setSort] = useState<FacilitySortOption>('name_asc');

  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [detailsFacility, setDetailsFacility] = useState<FacilityWithDetails | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  // A rejected save (duplicate name, invalid value, lost session) keeps the form open and says why.
  const saveFailed = (err: unknown) => toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });

  useEffect(() => {
    let active = true;
    groundService.getAll().then((data) => {
      if (active) {
        setFacilities(data);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const filteredFacilities = useMemo(() => {
    let result = [...facilities];

    if (search.trim()) {
      const query = search.trim().toLowerCase();
      result = result.filter(
        (f) =>
          f.name.toLowerCase().includes(query) ||
          f.city.toLowerCase().includes(query) ||
          f.address.toLowerCase().includes(query)
      );
    }

    if (statusFilter !== 'all') {
      result = result.filter((f) => f.status === statusFilter);
    }

    if (sportFilter !== 'all') {
      result = result.filter((f) => f.sports.some((s) => s.id === sportFilter));
    }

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

  const hasFiltersApplied = search.trim() !== '' || statusFilter !== 'all' || sportFilter !== 'all';

  function clearFilters() {
    setSearch('');
    setStatusFilter('all');
    setSportFilter('all');
  }

  async function handleFormSubmit(values: FacilityFormValues, sports: FacilityWithDetails['sports']) {
    setSubmitting(true);
    try {
      if (formMode?.type === 'edit') {
        const updated = await groundService.update(formMode.facility.id, values, sports);
        setFacilities((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      } else {
        const created = await groundService.create(values, sports);
        setFacilities((prev) => [created, ...prev]);
      }
      setFormMode(null);
    } catch (err) {
      saveFailed(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleClose(facility: FacilityWithDetails) {
    const nextStatus: GroundStatus =
      facility.status === 'temporarily_closed' ? 'active' : 'temporarily_closed';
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
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">My Facilities</h1>
          <p className="mt-1 text-sm text-text-muted">
            Manage your sports facilities, courts, availability and information.
          </p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setFormMode({ type: 'add' })}>
          Add Facility
        </Button>
      </div>

      {loading ? (
        <LoadingState />
      ) : facilities.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No facilities yet"
          description="Add your first sports facility to start managing courts, slots and bookings."
          action={
            <Button icon={<Plus size={16} />} onClick={() => setFormMode({ type: 'add' })}>
              Add Facility
            </Button>
          }
        />
      ) : (
        <>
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

          {filteredFacilities.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No facilities match your filters"
              description="Try adjusting your search or filters to see more results."
              action={
                hasFiltersApplied ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear Filters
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
                  onViewDetails={setDetailsFacility}
                  onEdit={(f) => setFormMode({ type: 'edit', facility: f })}
                  onManageCourts={() => navigate('/courts')}
                  onManageSlots={() => navigate('/slots')}
                  onToggleClose={(f) => setConfirmAction({ type: 'toggle-close', facility: f })}
                  onDelete={(f) => setConfirmAction({ type: 'delete', facility: f })}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={!!formMode}
        onClose={() => setFormMode(null)}
        title={formMode?.type === 'edit' ? 'Edit Facility' : 'Add Facility'}
        description={
          formMode?.type === 'edit'
            ? 'Update the details for this facility.'
            : 'Add a new sports facility to your portfolio.'
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormMode(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" form="facility-form" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save Facility'}
            </Button>
          </>
        }
      >
        {formMode && (
          <FacilityForm
            formId="facility-form"
            initialValues={
              formMode.type === 'edit'
                ? {
                    name: formMode.facility.name,
                    description: formMode.facility.description ?? '',
                    address: formMode.facility.address,
                    city: formMode.facility.city,
                    phone: formMode.facility.phone,
                    email: formMode.facility.email,
                    latitude: formMode.facility.latitude?.toString() ?? '',
                    longitude: formMode.facility.longitude?.toString() ?? '',
                    sportIds: formMode.facility.sports.map((s) => s.id),
                    status: formMode.facility.status,
                    amenities: formMode.facility.amenities ?? [],
                    ...detailFormValues(formMode.facility),
                  }
                : emptyFacilityFormValues
            }
            onSubmit={handleFormSubmit}
          />
        )}
      </Modal>

      <FacilityDetailsModal
        facility={detailsFacility}
        onClose={() => setDetailsFacility(null)}
        onEdit={(f) => {
          setDetailsFacility(null);
          setFormMode({ type: 'edit', facility: f });
        }}
      />

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmAction?.type === 'delete' ? 'Delete Facility' : 'Change Facility Status'}
        description={
          confirmAction?.type === 'delete'
            ? `Are you sure you want to delete "${confirmAction.facility.name}"? This action cannot be undone.`
            : confirmAction?.type === 'toggle-close'
              ? confirmAction.facility.status === 'temporarily_closed'
                ? `Reactivate "${confirmAction.facility.name}"? It will become bookable again.`
                : `Temporarily close "${confirmAction.facility.name}"? Players won't be able to book it until reactivated.`
              : ''
        }
        confirmLabel={
          confirmAction?.type === 'delete'
            ? 'Delete'
            : confirmAction?.type === 'toggle-close' &&
                confirmAction.facility.status === 'temporarily_closed'
              ? 'Reactivate'
              : 'Temporarily Close'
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
