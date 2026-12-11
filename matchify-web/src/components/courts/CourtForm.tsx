import { useState } from 'react';
import type { FormEvent } from 'react';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { sportsCatalog } from '@/data/sportsData';
import { courtStatusOptions } from '@/utils/courtConstants';
import type { CourtFormValues, FacilityWithDetails } from '@/types';
import { courtTypeOptions } from '@/types';

type FormErrors = Partial<Record<keyof CourtFormValues, string>>;

function validate(values: CourtFormValues): FormErrors {
  const errors: FormErrors = {};

  if (!values.facilityId) errors.facilityId = 'Facility is required.';
  if (!values.name.trim()) errors.name = 'Court name is required.';
  if (!values.sportId) errors.sportId = 'Sport is required.';
  if (!values.courtType) errors.courtType = 'Court type is required.';
  if (!values.isIndoor) errors.isIndoor = 'Select Indoor or Outdoor.';

  if (!values.capacity.trim()) {
    errors.capacity = 'Capacity is required.';
  } else if (!(Number(values.capacity) > 0)) {
    errors.capacity = 'Capacity must be a positive number.';
  } else if (!Number.isInteger(Number(values.capacity)) || Number(values.capacity) > 1000) {
    errors.capacity = 'Capacity must be a whole number (up to 1000).';
  }

  if (!values.pricePerHour.trim()) {
    errors.pricePerHour = 'Price per hour is required.';
  } else if (!(Number(values.pricePerHour) > 0)) {
    errors.pricePerHour = 'Price must be a positive number.';
  }

  if (!values.status) errors.status = 'Status is required.';

  return errors;
}

interface CourtFormProps {
  formId: string;
  initialValues: CourtFormValues;
  facilities: FacilityWithDetails[];
  onSubmit: (values: CourtFormValues) => void;
}

export function CourtForm({ formId, initialValues, facilities, onSubmit }: CourtFormProps) {
  const [values, setValues] = useState<CourtFormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});

  function setField<K extends keyof CourtFormValues>(key: K, value: CourtFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    onSubmit(values);
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Select
        label="Facility"
        required
        value={values.facilityId}
        onChange={(e) => setField('facilityId', e.target.value)}
        error={errors.facilityId}
      >
        <option value="">Select a facility</option>
        {facilities.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </Select>

      <Input
        label="Court Name"
        required
        value={values.name}
        onChange={(e) => setField('name', e.target.value)}
        placeholder="e.g. Court 1, Premium Court"
        error={errors.name}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          label="Sport"
          required
          value={values.sportId}
          onChange={(e) => setField('sportId', e.target.value)}
          error={errors.sportId}
        >
          <option value="">Select a sport</option>
          {sportsCatalog.map((sport) => (
            <option key={sport.id} value={sport.id}>
              {sport.name}
            </option>
          ))}
        </Select>

        <Select
          label="Court Type"
          required
          value={values.courtType}
          onChange={(e) => setField('courtType', e.target.value)}
          error={errors.courtType}
        >
          <option value="">Select a type</option>
          {courtTypeOptions.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          label="Indoor / Outdoor"
          required
          value={values.isIndoor}
          onChange={(e) => setField('isIndoor', e.target.value as CourtFormValues['isIndoor'])}
          error={errors.isIndoor}
        >
          <option value="">Select one</option>
          <option value="indoor">Indoor</option>
          <option value="outdoor">Outdoor</option>
        </Select>

        <Input
          label="Capacity"
          type="number"
          min={1}
          required
          value={values.capacity}
          onChange={(e) => setField('capacity', e.target.value)}
          placeholder="e.g. 10"
          error={errors.capacity}
        />
      </div>

      <Input
        label="Price Per Hour (PKR)"
        type="number"
        min={1}
        required
        value={values.pricePerHour}
        onChange={(e) => setField('pricePerHour', e.target.value)}
        placeholder="e.g. 3000"
        error={errors.pricePerHour}
      />

      <Textarea
        label="Description"
        value={values.description}
        onChange={(e) => setField('description', e.target.value)}
        placeholder="Briefly describe the court, surface and highlights"
      />

      <Select
        label="Status"
        required
        value={values.status}
        onChange={(e) => setField('status', e.target.value as CourtFormValues['status'])}
        error={errors.status}
      >
        {courtStatusOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>
    </form>
  );
}
