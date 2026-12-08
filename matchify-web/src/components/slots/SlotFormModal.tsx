import { useEffect, useState } from 'react';
import { pricingService } from '@/services/pricingService';
import type { PricePreview } from '@/types';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { formatPKR, formatTimeRange } from '@/utils/formatters';
import { doTimesOverlap, isEndAfterStart, todayISO } from '@/utils/slotTime';
import type { CourtWithDetails, Slot, SlotFormValues } from '@/types';

type Errors = Partial<Record<keyof SlotFormValues, string>>;

interface SlotFormModalProps {
  mode: 'create' | 'edit';
  initial: SlotFormValues;
  courts: CourtWithDetails[];
  facilityNameFor: (groundId: string) => string;
  /** The day currently loaded on the page — lets us flag overlaps instantly, before any request. */
  viewedDate: string;
  slotsForViewedDate: Slot[];
  ignoreSlotId?: string;
  onSubmit: (values: SlotFormValues) => Promise<void>;
  onClose: () => void;
}

/** Mounted only while open, so its state always starts fresh from `initial`. */
export function SlotFormModal({
  mode,
  initial,
  courts,
  facilityNameFor,
  viewedDate,
  slotsForViewedDate,
  ignoreSlotId,
  onSubmit,
  onClose,
}: SlotFormModalProps) {
  const [values, setValues] = useState<SlotFormValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const court = courts.find((c) => c.id === values.courtId);

  // New slots: show what the facility's peak / off-peak rules will charge for this time.
  const previewKey =
    mode === 'create' && values.courtId && values.date && values.startTime && values.endTime && isEndAfterStart(values.startTime, values.endTime) && Number(values.price) > 0
      ? [values.courtId, values.date, values.startTime, values.endTime, values.price].join('|')
      : null;
  const [preview, setPreview] = useState<{ key: string; value: PricePreview } | null>(null);
  useEffect(() => {
    if (!previewKey) return;
    let active = true;
    const timer = setTimeout(() => {
      const [courtId, date, start, end, price] = previewKey.split('|');
      pricingService.preview(courtId, date, start, end, Number(price)).then(
        (value) => active && setPreview({ key: previewKey, value }),
        () => undefined // only a hint; the server prices the slot either way
      );
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [previewKey]);
  const rulePrice = preview && preview.key === previewKey && preview.value.rule ? preview.value : null;

  function setField<K extends keyof SlotFormValues>(key: K, value: SlotFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    setServerError(null);
  }

  function validate(): Errors {
    const next: Errors = {};
    if (!values.courtId) next.courtId = 'Choose a court.';
    if (!values.date) next.date = 'Date is required.';
    else if (values.date < todayISO()) next.date = 'Slots cannot be created in the past.';
    if (!values.startTime) next.startTime = 'Start time is required.';
    if (!values.endTime) next.endTime = 'End time is required.';
    else if (values.startTime && !isEndAfterStart(values.startTime, values.endTime))
      next.endTime = 'End time must be after the start time.';
    if (!values.price.trim()) next.price = 'Price is required.';
    else if (!(Number(values.price) > 0)) next.price = 'Price must be greater than zero.';

    if (!next.startTime && !next.endTime && values.courtId && values.date === viewedDate) {
      const clash = slotsForViewedDate.find(
        (s) =>
          s.court_id === values.courtId &&
          s.id !== ignoreSlotId &&
          doTimesOverlap(values.startTime, values.endTime, s.start_time, s.end_time)
      );
      if (clash) {
        next.startTime = `Overlaps the existing ${formatTimeRange(clash.start_time, clash.end_time)} slot on this court.`;
      }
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
      // The backend is authoritative: show its rejection in plain language.
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !submitting && onClose()}
      title={mode === 'edit' ? 'Edit slot' : 'Add slot'}
      description={mode === 'edit' ? 'Change the date, time or price of this slot.' : 'Create a single bookable time slot.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="slot-form" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Saving…
              </>
            ) : mode === 'edit' ? (
              'Save changes'
            ) : (
              'Add slot'
            )}
          </Button>
        </>
      }
    >
      <form id="slot-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <Select
          label="Court"
          required
          value={values.courtId}
          disabled={mode === 'edit'}
          onChange={(e) => {
            const next = courts.find((c) => c.id === e.target.value);
            setField('courtId', e.target.value);
            if (next && !values.price) setField('price', String(next.base_price_per_hour));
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

        <Input
          label="Date"
          type="date"
          required
          min={todayISO()}
          value={values.date}
          onChange={(e) => setField('date', e.target.value)}
          error={errors.date}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Start time"
            type="time"
            required
            value={values.startTime}
            onChange={(e) => setField('startTime', e.target.value)}
            error={errors.startTime}
          />
          <Input
            label="End time"
            type="time"
            required
            value={values.endTime}
            onChange={(e) => setField('endTime', e.target.value)}
            error={errors.endTime}
          />
        </div>

        <Input
          label="Price (PKR)"
          type="number"
          inputMode="numeric"
          min={1}
          required
          value={values.price}
          onChange={(e) => setField('price', e.target.value)}
          placeholder={court ? String(court.base_price_per_hour) : 'e.g. 3000'}
          hint={court ? `${court.name}'s standard rate is ${formatPKR(court.base_price_per_hour)}/hr` : undefined}
          error={errors.price}
        />

        {rulePrice && (
          <div className="rounded-lg border border-brand/30 bg-brand/10 px-3 py-2.5 text-sm">
            <p className="text-text">
              {values.applyPricing === false ? 'This slot will cost ' : `${rulePrice.rule!.name}: this slot will cost `}
              <span className="font-medium tabular-nums">{formatPKR(values.applyPricing === false ? Number(values.price) : rulePrice.price)}</span>.
            </p>
            <label className="mt-1.5 flex items-center gap-2 text-xs text-text-muted">
              <input
                type="checkbox"
                checked={values.applyPricing !== false}
                onChange={(e) => setField('applyPricing', e.target.checked)}
                className="accent-[var(--color-brand)]"
              />
              Use the pricing rule (untick to charge exactly {formatPKR(Number(values.price))})
            </label>
          </div>
        )}

        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}
