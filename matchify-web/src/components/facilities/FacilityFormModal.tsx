import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FacilityForm } from './FacilityForm';
import { emptyFacilityFormValues } from '@/utils/facilityConstants';
import { facilityFormValuesOf } from '@/utils/facilityFormValues';
import type { FacilityFormValues, FacilityWithDetails } from '@/types';

interface FacilityFormModalProps {
  /** null: closed. 'new': add a facility. A facility: edit it. */
  editing: FacilityWithDetails | 'new' | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: FacilityFormValues, sports: FacilityWithDetails['sports']) => void;
}

/** Add or edit a facility: the same dialog on the facilities list and on a facility's own page. */
export function FacilityFormModal({ editing, submitting, onClose, onSubmit }: FacilityFormModalProps) {
  const isEdit = editing !== null && editing !== 'new';
  return (
    <Modal
      open={editing !== null}
      onClose={onClose}
      title={isEdit ? 'Edit facility' : 'Add facility'}
      description={isEdit ? 'Update the details players see for this facility.' : 'Add a new sports facility to your portfolio.'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="facility-form" disabled={submitting}>
            {submitting ? 'Saving…' : 'Save facility'}
          </Button>
        </>
      }
    >
      {editing !== null && (
        <FacilityForm
          formId="facility-form"
          initialValues={isEdit ? facilityFormValuesOf(editing) : emptyFacilityFormValues}
          onSubmit={onSubmit}
        />
      )}
    </Modal>
  );
}
