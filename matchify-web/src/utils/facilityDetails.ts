import type { EquipmentItem, FacilityFormValues, Lighting } from '@/types';
import { AMENITIES } from './amenities';

/*
 * Lighting, parking and equipment as proper fields (proposal 6.2). Players filter on the amenities list, so the names
 * that say the same thing there follow these fields, as the backend does (matchify-backend/src/venues/details.ts).
 */

export const LIGHTING_LABELS: Record<Lighting, string> = { none: 'No floodlights', partial: 'Some courts are lit', full: 'All courts are lit' };

/** Amenities the owner still ticks by name; lighting and parking have fields of their own. */
export const LISTED_AMENITIES = AMENITIES.filter((a) => a !== 'Floodlights' && a !== 'Parking');

interface Details {
  amenities?: string[];
  lighting?: Lighting;
  parkingAvailable?: boolean;
  parkingSpaces?: number | null;
  equipment?: EquipmentItem[];
}

/** What the venue offers, in words; empty when nothing is stated. */
export function describeDetails(f: Details): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  if (f.lighting && f.lighting !== 'none') out.push({ label: 'Lighting', value: LIGHTING_LABELS[f.lighting] });
  if (f.parkingAvailable) out.push({ label: 'Parking', value: f.parkingSpaces ? `${f.parkingSpaces} ${f.parkingSpaces === 1 ? 'space' : 'spaces'}` : 'Available' });
  if (f.equipment?.length) out.push({ label: 'Equipment', value: f.equipment.map((i) => `${i.name} (${i.quantity})`).join(', ') });
  return out;
}

/** The form's part for these fields, from a facility being edited. */
export function detailFormValues(f: Details): Pick<FacilityFormValues, 'lighting' | 'parkingAvailable' | 'parkingSpaces' | 'equipment'> {
  return {
    lighting: f.lighting ?? (f.amenities?.includes('Floodlights') ? 'full' : 'none'),
    parkingAvailable: f.parkingAvailable ?? f.amenities?.includes('Parking') ?? false,
    parkingSpaces: f.parkingSpaces?.toString() ?? '',
    equipment: (f.equipment ?? []).map((i) => ({ name: i.name, quantity: String(i.quantity) })),
  };
}

/** Demo mode: the same amenities list the backend would store. */
export function amenitiesWithDetails(values: FacilityFormValues): string[] {
  const listed = new Set(values.amenities ?? []);
  const set = (name: string, on: boolean) => (on ? listed.add(name) : listed.delete(name));
  if (values.lighting !== undefined) set('Floodlights', values.lighting !== 'none');
  if (values.parkingAvailable !== undefined) set('Parking', values.parkingAvailable);
  if (values.equipment?.length) set('Equipment rental', true);
  return AMENITIES.filter((a) => listed.has(a));
}

/** Problems with these fields, per field; rows left completely blank are ignored. */
export function detailErrors(values: FacilityFormValues): Partial<Record<'parkingSpaces' | 'equipment', string>> {
  const errors: Partial<Record<'parkingSpaces' | 'equipment', string>> = {};
  const spaces = values.parkingSpaces?.trim();
  if (values.parkingAvailable && spaces && !(/^\d+$/.test(spaces) && Number(spaces) >= 1 && Number(spaces) <= 5000)) errors.parkingSpaces = 'Enter a whole number from 1 to 5,000, or leave it blank.';
  const rows = filledEquipment(values);
  if (rows.some((r) => !r.name.trim())) errors.equipment = 'Name each item, or remove the row.';
  else if (rows.some((r) => !/^\d+$/.test(r.quantity.trim()) || Number(r.quantity) < 1 || Number(r.quantity) > 1000)) errors.equipment = 'Quantities are whole numbers from 1 to 1,000.';
  else if (new Set(rows.map((r) => r.name.trim().toLowerCase())).size !== rows.length) errors.equipment = 'Each item can be listed once.';
  return errors;
}

export const filledEquipment = (values: FacilityFormValues) => (values.equipment ?? []).filter((r) => r.name.trim() || r.quantity.trim());
