import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { MAX_BULK_DAYS, MAX_BULK_SLOTS } from '@/services/slotService';
import { daysBetweenISO, generateTimeRanges, isEndAfterStart, todayISO } from '@/utils/slotTime';
import type { BulkSlotFormValues, BulkSlotResult, CourtWithDetails } from '@/types';

type Errors = Partial<Record<keyof BulkSlotFormValues, string>>;

const durations = [30, 45, 60, 90, 120];

interface BulkSlotModalProps {
  initial: BulkSlotFormValues;
  courts: CourtWithDetails[];
  facilityNameFor: (groundId: string) => string;
  onSubmit: (values: BulkSlotFormValues) => Promise<BulkSlotResult>;
  onClose: () => void;
}

export function BulkSlotModal({ initial, courts, facilityNameFor, onSubmit, onClose }: BulkSlotModalProps) {
  const [values, setValues] = useState<BulkSlotFormValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function setField<K extends keyof BulkSlotFormValues>(key: K, value: BulkSlotFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    setServerError(null);
  }

  const days =
    values.startDate && values.endDate && values.endDate >= values.startDate
      ? daysBetweenISO(values.startDate, values.endDate) + 1
      : 0;
  const perDay =
    values.startTime && values.endTime && isEndAfterStart(values.startTime, values.endTime)
      ? generateTimeRanges(values.startTime, values.endTime, Number(values.durationMinutes) || 0).length
      : 0;
  const total = days * perDay;

  function validate(): Errors {
    const next: Errors = {};
    if (!values.courtId) next.courtId = 'Choose a court.';
    if (!values.startDate) next.startDate = 'Start date is required.';
    else if (values.startDate < todayISO()) next.startDate = 'Slots cannot be created in the past.';
    if (!values.endDate) next.endDate = 'End date is required.';
    else if (values.startDate && values.endDate < values.startDate) next.endDate = 'End date must be on or after the start date.';
    else if (days > MAX_BULK_DAYS) next.endDate = `Choose a range of ${MAX_BULK_DAYS} days or fewer.`;
    if (!values.startTime) next.startTime = 'Start time is required.';
    if (!values.endTime) next.endTime = 'End time is required.';
    else if (values.startTime && !isEndAfterStart(values.startTime, values.endTime)) next.endTime = 'End time must be after the start time.';
    else if (values.startTime && perDay === 0) next.endTime = 'This window is shorter than one slot.';
    if (!values.price.trim()) next.price = 'Price is required.';
    else if (!(Number(values.price) > 0)) next.price = 'Price must be greater than zero.';
    if (!next.startDate && !next.endDate && !next.startTime && !next.endTime && total > MAX_BULK_SLOTS) {
      next.endDate = `That would create ${total} slots. The limit is ${MAX_BULK_SLOTS} at once.`;
    }
    return next;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSubmitting(true);
    setServerError(null);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !submitting && onClose()}
      title="Generate slots"
      description="Create a whole schedule for one court in one go."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="bulk-slot-form" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Generating…
              </>
            ) : (
              'Generate slots'
            )}
          </Button>
        </>
      }
    >
      <form id="bulk-slot-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Select
          label="Court"
          required
          value={values.courtId}
          onChange={(e) => {
            const court = courts.find((c) => c.id === e.target.value);
            setField('courtId', e.target.value);
            if (court && !values.price) setField('price', String(court.base_price_per_hour));
          }}
          error={errors.courtId}
        >
          <option value="">Select a court</option>
          {courts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {c.sport.name} ({facilityNameFor(c.ground_id)})
            </option>
          ))}
        </Select>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Start date" type="date" required min={todayISO()} value={values.startDate} onChange={(e) => setField('startDate', e.target.value)} error={errors.startDate} />
          <Input label="End date" type="date" required min={values.startDate || todayISO()} value={values.endDate} onChange={(e) => setField('endDate', e.target.value)} error={errors.endDate} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="From" type="time" required value={values.startTime} onChange={(e) => setField('startTime', e.target.value)} error={errors.startTime} />
          <Input label="Until" type="time" required value={values.endTime} onChange={(e) => setField('endTime', e.target.value)} error={errors.endTime} />
          <Select label="Slot length" required value={values.durationMinutes} onChange={(e) => setField('durationMinutes', e.target.value)}>
            {durations.map((d) => (
              <option key={d} value={d}>
                {d} minutes
              </option>
            ))}
          </Select>
        </div>

        <Input
          label="Price per slot (PKR)"
          type="number"
          inputMode="numeric"
          min={1}
          required
          value={values.price}
          onChange={(e) => setField('price', e.target.value)}
          error={errors.price}
          hint="Your normal price. Slots that start in peak or off-peak hours get the price from your Pricing rules."
        />

        <p className="rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-sm text-text-muted" aria-live="polite">
          {total > 0 ? (
            <>
              Up to <span className="font-semibold text-text">{total}</span> slots ({perDay} per day × {days} {days === 1 ? 'day' : 'days'}).
              Times that overlap an existing slot are skipped, nothing is overwritten.
            </>
          ) : (
            'Choose dates and a time window to preview how many slots will be created.'
          )}
        </p>

        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}
