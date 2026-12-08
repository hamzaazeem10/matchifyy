import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { WEEKDAYS, applyRule, validateRule } from '@/services/pricingService';
import { formatPKR } from '@/utils/formatters';
import type { CourtWithDetails, FacilityWithDetails, IsoWeekday, PricingRule, PricingRuleInput } from '@/types';

interface Props {
  open: boolean;
  rule?: PricingRule;
  facilities: FacilityWithDetails[];
  courts: CourtWithDetails[];
  defaultFacilityId?: string;
  onClose: () => void;
  onSave: (input: PricingRuleInput) => Promise<void>;
}

type Errors = Partial<Record<keyof PricingRuleInput, string>>;

const PRESETS: { label: string; days: IsoWeekday[]; start: string; end: string }[] = [
  { label: 'Weekday evenings', days: [1, 2, 3, 4, 5], start: '18:00', end: '24:00' },
  { label: 'Weekends', days: [6, 7], start: '00:00', end: '24:00' },
  { label: 'Weekday mornings', days: [1, 2, 3, 4, 5], start: '06:00', end: '12:00' },
];

export function PricingRuleModal({ open, rule, facilities, courts, defaultFacilityId, onClose, onSave }: Props) {
  const [values, setValues] = useState<PricingRuleInput>(() =>
    rule
      ? { facilityId: rule.facilityId, courtId: rule.courtId ?? null, name: rule.name, days: rule.days, startTime: rule.startTime, endTime: rule.endTime, adjustType: rule.adjustType, adjustValue: rule.adjustValue, validFrom: rule.validFrom ?? null, validTo: rule.validTo ?? null, active: rule.active }
      : { facilityId: defaultFacilityId ?? facilities[0]?.id ?? '', courtId: null, name: '', days: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '24:00', adjustType: 'percent', adjustValue: 20, validFrom: null, validTo: null, active: true }
  );
  const [valueText, setValueText] = useState(String(values.adjustValue));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const facilityCourts = courts.filter((c) => c.ground_id === values.facilityId);
  const exampleCourt = facilityCourts.find((c) => c.id === values.courtId) ?? facilityCourts[0];
  const patch = (p: Partial<PricingRuleInput>) => {
    setValues((v) => ({ ...v, ...p }));
    setErrors((e) => {
      const next = { ...e };
      (Object.keys(p) as (keyof PricingRuleInput)[]).forEach((k) => delete next[k]);
      return next;
    });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = { ...values, adjustValue: Number(valueText), name: values.name.trim() };
    const found = validateRule(input);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setFormError(null);
    try {
      await onSave(input);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong.');
      setSaving(false);
    }
  }

  const example =
    exampleCourt && Number.isFinite(Number(valueText)) && Number(valueText) !== 0
      ? (() => {
          const base = exampleCourt.base_price_per_hour;
          const after = applyRule({ adjustType: values.adjustType, adjustValue: Number(valueText) }, base, '18:00', '19:00');
          return `${exampleCourt.name}: ${formatPKR(base)} → ${formatPKR(after)} for an hour`;
        })()
      : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={rule ? 'Edit pricing rule' : 'New pricing rule'}
      description="Charge more at busy times (or less at quiet ones). New slots in these hours get this price automatically."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="pricing-rule-form" disabled={saving}>
            {saving ? 'Saving…' : rule ? 'Save rule' : 'Add rule'}
          </Button>
        </>
      }
    >
      <form id="pricing-rule-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {!rule && (
          <div className="flex flex-wrap gap-2" aria-label="Quick start">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => patch({ days: p.days, startTime: p.start, endTime: p.end, name: values.name || p.label })}
                className="rounded-full border border-border px-3 py-1 text-xs text-text-muted hover:border-brand/50 hover:text-text"
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
        <Input label="Name" value={values.name} onChange={(e) => patch({ name: e.target.value })} error={errors.name} placeholder="e.g. Weekday evening peak" required maxLength={60} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Facility" value={values.facilityId} onChange={(e) => patch({ facilityId: e.target.value, courtId: null })} error={errors.facilityId} required>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          <Select label="Courts" value={values.courtId ?? 'all'} onChange={(e) => patch({ courtId: e.target.value === 'all' ? null : e.target.value })}>
            <option value="all">All courts at this facility</option>
            {facilityCourts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} only
              </option>
            ))}
          </Select>
        </div>
        <MultiSelect
          label="Days"
          required
          options={WEEKDAYS.map((d) => ({ id: String(d.day), label: d.short }))}
          selectedIds={values.days.map(String)}
          onChange={(ids) => patch({ days: ids.map(Number).sort() as IsoWeekday[] })}
          error={errors.days}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="From" type="time" value={values.startTime} onChange={(e) => patch({ startTime: e.target.value })} error={errors.startTime} required />
          <Select label="Until" value={values.endTime === '24:00' ? '24:00' : 'time'} onChange={(e) => patch({ endTime: e.target.value === '24:00' ? '24:00' : '23:00' })}>
            <option value="time">A set time</option>
            <option value="24:00">Closing (end of day)</option>
          </Select>
        </div>
        {values.endTime !== '24:00' && (
          <Input label="Until (time)" type="time" value={values.endTime} onChange={(e) => patch({ endTime: e.target.value })} error={errors.endTime} required />
        )}
        {values.endTime === '24:00' && errors.endTime && (
          <p role="alert" className="text-xs text-danger">
            {errors.endTime}
          </p>
        )}
        <p className="-mt-2 text-xs text-text-muted">A slot uses this rule when it starts inside these hours.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Price change" value={values.adjustType} onChange={(e) => patch({ adjustType: e.target.value as PricingRuleInput['adjustType'] })}>
            <option value="percent">Percentage of the normal price</option>
            <option value="fixed">Fixed price per hour</option>
          </Select>
          <Input
            label={values.adjustType === 'percent' ? 'Change (%)' : 'Price per hour (PKR)'}
            type="number"
            inputMode="decimal"
            value={valueText}
            onChange={(e) => {
              setValueText(e.target.value);
              setErrors((x) => ({ ...x, adjustValue: undefined }));
            }}
            error={errors.adjustValue}
            hint={values.adjustType === 'percent' ? 'Use a minus sign for a discount, e.g. -20' : undefined}
            required
          />
        </div>
        {example && <p className="rounded-lg bg-surface-raised px-3 py-2 text-sm text-text-muted">Example: {example}</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Starts on (optional)" type="date" value={values.validFrom ?? ''} onChange={(e) => patch({ validFrom: e.target.value || null })} />
          <Input label="Ends on (optional)" type="date" value={values.validTo ?? ''} onChange={(e) => patch({ validTo: e.target.value || null })} error={errors.validTo} hint="For a season or an event, e.g. Ramadan evenings" />
        </div>
        <Switch checked={values.active ?? true} onChange={(active) => patch({ active })} label="Rule is on" description="Turn it off to keep it for later without it affecting new slots." />
        {formError && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
