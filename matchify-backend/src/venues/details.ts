import { z } from 'zod';
import type { Queryable } from '../db.js';
import { AMENITIES, type Amenity } from './amenities.js';

/*
 * Lighting, parking and equipment as proper fields (proposal 6.2, migration 022). Players still filter on the amenities
 * list, so the three names that say the same thing there ("Floodlights", "Parking", "Equipment rental") follow these
 * fields. A client that only knows the list (an older app) keeps working: its list sets the fields instead.
 */

export const LIGHTING = ['none', 'partial', 'full'] as const;
export type Lighting = (typeof LIGHTING)[number];
export interface EquipmentItem {
  name: string;
  quantity: number;
}
export interface FacilityDetails {
  lighting: Lighting;
  parkingAvailable: boolean;
  parkingSpaces: number | null;
  equipment: EquipmentItem[];
}

/** Typed as text in the forms; blank means "not stated". */
const spaces = z
  .union([z.string(), z.number(), z.null()])
  .transform((v) => (v === null || String(v).trim() === '' ? null : Number(v)))
  .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 5000), 'Parking spaces must be a whole number from 1 to 5,000.');

const equipmentItem = z
  .object({
    name: z.string().trim().min(1, 'Name each item.').max(60, 'Item names can be up to 60 characters.'),
    quantity: z.coerce.number({ error: 'Enter how many there are.' }).int('Quantities are whole numbers.').min(1, 'Quantities start at 1.').max(1000, 'Quantities can be up to 1,000.'),
  })
  .strict();

/** The parts of the facility form this file looks after. All optional: see `resolveDetails`. */
export const detailFields = {
  lighting: z.enum(LIGHTING, { error: 'Choose the lighting.' }).optional(),
  parkingAvailable: z.boolean().optional(),
  parkingSpaces: spaces.optional(),
  equipment: z
    .array(equipmentItem)
    .max(30, 'List up to 30 items.')
    .refine((list) => new Set(list.map((i) => i.name.toLowerCase())).size === list.length, 'Each item can be listed once.')
    .optional(),
};

const NONE: FacilityDetails = { lighting: 'none', parkingAvailable: false, parkingSpaces: null, equipment: [] };

/** What to store: the fields that were sent, and for the rest what the amenities list says (keeping details already known). */
export function resolveDetails(body: Partial<FacilityDetails> & { amenities: Amenity[] }, current: FacilityDetails = NONE): FacilityDetails & { amenities: Amenity[] } {
  const listed = (a: Amenity) => body.amenities.includes(a);
  const lighting = body.lighting ?? (!listed('Floodlights') ? 'none' : current.lighting === 'none' ? 'full' : current.lighting);
  const parkingAvailable = body.parkingAvailable ?? listed('Parking');
  const parkingSpaces = !parkingAvailable ? null : body.parkingSpaces === undefined ? current.parkingSpaces : body.parkingSpaces;
  const equipment = body.equipment ?? (listed('Equipment rental') ? current.equipment : []);
  const has: Partial<Record<Amenity, boolean>> = {
    Floodlights: lighting !== 'none',
    Parking: parkingAvailable,
    // A venue may rent equipment without listing it item by item.
    'Equipment rental': equipment.length > 0 || listed('Equipment rental'),
  };
  return { lighting, parkingAvailable, parkingSpaces, equipment, amenities: AMENITIES.filter((a) => has[a] ?? listed(a)) };
}

export interface DetailRow {
  lighting: Lighting;
  parking_available: boolean;
  parking_spaces: number | null;
  equipment: EquipmentItem[];
}
/** The columns of DetailRow; expects the venue as g. */
export const DETAIL_COLUMNS = `g.lighting, g.parking_available, g.parking_spaces,
         coalesce((SELECT json_agg(json_build_object('name', fe.name, 'quantity', fe.quantity) ORDER BY fe.equipment_id)
                     FROM facility_equipment fe WHERE fe.ground_id = g.ground_id), '[]'::json) AS equipment`;

export const toDetails = (r: DetailRow): FacilityDetails => ({ lighting: r.lighting, parkingAvailable: r.parking_available, parkingSpaces: r.parking_spaces, equipment: r.equipment });

export async function loadDetails(db: Queryable, groundId: string): Promise<FacilityDetails> {
  const { rows } = await db.query<DetailRow>(`SELECT ${DETAIL_COLUMNS} FROM grounds g WHERE g.ground_id = $1`, [groundId]);
  return rows[0] ? toDetails(rows[0]) : NONE;
}

export async function saveDetails(db: Queryable, groundId: string, d: FacilityDetails): Promise<void> {
  await db.query('UPDATE grounds SET lighting = $2, parking_available = $3, parking_spaces = $4 WHERE ground_id = $1', [groundId, d.lighting, d.parkingAvailable, d.parkingSpaces]);
  await db.query('DELETE FROM facility_equipment WHERE ground_id = $1', [groundId]);
  if (d.equipment.length) {
    await db.query(
      `INSERT INTO facility_equipment (ground_id, name, quantity)
       SELECT $1, t.name, t.quantity FROM unnest($2::text[], $3::int[]) WITH ORDINALITY AS t(name, quantity, n) ORDER BY t.n`,
      [groundId, d.equipment.map((i) => i.name), d.equipment.map((i) => i.quantity)],
    );
  }
}
