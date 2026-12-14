import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import type { FacilityFormValues, Lighting } from '@/types';
import { LIGHTING_LABELS } from '@/utils/facilityDetails';

interface Props {
  values: FacilityFormValues;
  errors: Partial<Record<keyof FacilityFormValues, string>>;
  onChange: <K extends keyof FacilityFormValues>(key: K, value: FacilityFormValues[K]) => void;
}

/** Lighting, parking and the equipment the venue lends or rents out. */
export function FacilityDetailFields({ values, errors, onChange }: Props) {
  const equipment = values.equipment ?? [];
  const setRow = (index: number, patch: Partial<(typeof equipment)[number]>) => onChange('equipment', equipment.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <>
      <Select label="Lighting" value={values.lighting ?? 'none'} onChange={(e) => onChange('lighting', e.target.value as Lighting)}>
        {(Object.keys(LIGHTING_LABELS) as Lighting[]).map((l) => (
          <option key={l} value={l}>
            {LIGHTING_LABELS[l]}
          </option>
        ))}
      </Select>

      <div className="flex flex-col gap-3">
        <Switch label="Parking" description="Players can park at the venue" checked={values.parkingAvailable ?? false} onChange={(on) => onChange('parkingAvailable', on)} />
        {values.parkingAvailable && (
          <Input label="Parking spaces" inputMode="numeric" value={values.parkingSpaces ?? ''} onChange={(e) => onChange('parkingSpaces', e.target.value)} placeholder="e.g. 25" hint="Optional" error={errors.parkingSpaces} />
        )}
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-text-muted">Equipment players can use</legend>
        {equipment.map((row, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
            <Input label={`Item ${i + 1}`} value={row.name} maxLength={60} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="e.g. Footballs" />
            <Input label={`How many (item ${i + 1})`} inputMode="numeric" value={row.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} placeholder="6" />
            <Button type="button" variant="ghost" size="sm" className="mb-1" aria-label={`Remove item ${i + 1}`} onClick={() => onChange('equipment', equipment.filter((_, x) => x !== i))}>
              <Trash2 size={15} aria-hidden />
            </Button>
          </div>
        ))}
        {errors.equipment && (
          <p role="alert" className="text-xs text-danger">
            {errors.equipment}
          </p>
        )}
        {equipment.length < 30 && (
          <div>
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange('equipment', [...equipment, { name: '', quantity: '' }])}>
              <Plus size={15} aria-hidden /> Add equipment
            </Button>
          </div>
        )}
      </fieldset>
    </>
  );
}
