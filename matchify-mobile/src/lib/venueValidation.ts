import { z } from 'zod';

/*
 * The server's rules for facilities, courts and slots (matchify-backend/src/venues/*.ts), checked on the phone first so
 * owners see a problem at once. The server checks everything again, including ownership; its answer is final.
 */

/** The same fixed list as the server (venues/amenities.ts) and the database check in migration 013. */
export const AMENITIES = [
  'Floodlights',
  'Parking',
  'Changing rooms',
  'Showers',
  'Washrooms',
  'Drinking water',
  'Cafeteria',
  'Equipment rental',
  'Air conditioning',
  'Spectator seating',
  'First aid',
  'Wi-Fi',
  'Prayer area',
  'Lockers',
] as const;

/** What the owner still ticks by name; lighting and parking have fields of their own. */
export const LISTED_AMENITIES = AMENITIES.filter((a) => a !== 'Floodlights' && a !== 'Parking');
export const LIGHTING = { none: 'None', partial: 'Some courts', full: 'All courts' } as const;

/** Slot lengths the server accepts by default (SLOT_DURATIONS). */
export const SLOT_LENGTHS = [30, 45, 60, 90, 120] as const;
export const MAX_BULK_DAYS = 62;
export const MAX_BULK_SLOTS = 500;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const minutesOf = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return h * 60 + m;
};
/** "7:5" or "0730" typed on a phone keyboard -> "07:05" / "07:30"; anything else is left as typed. */
export function normaliseTime(value: string): string {
  const v = value.trim();
  const colon = /^(\d{1,2}):(\d{1,2})$/.exec(v);
  const plain = /^(\d{1,2})(\d{2})$/.exec(v);
  const parts = colon ?? plain;
  if (!parts) return /^\d{1,2}$/.test(v) ? `${v.padStart(2, '0')}:00` : v;
  return `${parts[1]!.padStart(2, '0')}:${parts[2]!.padStart(2, '0')}`;
}

const coordinate = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || (Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max), `${label} must be between ${min} and ${max}.`)
    .transform((v) => (v === '' ? null : Number(v)));

const wholeNumber = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max;

/** Rows left completely blank are dropped. */
const equipmentRows = z
  .array(z.object({ name: z.string(), quantity: z.string() }))
  .transform((rows) => rows.map((r) => ({ name: r.name.trim(), quantity: r.quantity.trim() })).filter((r) => r.name || r.quantity))
  .refine((rows) => rows.every((r) => r.name), 'Name each item, or remove the row.')
  .refine((rows) => rows.every((r) => wholeNumber(r.quantity, 1000)), 'Quantities are whole numbers from 1 to 1,000.')
  .refine((rows) => new Set(rows.map((r) => r.name.toLowerCase())).size === rows.length, 'Each item can be listed once.')
  .transform((rows) => rows.map((r) => ({ name: r.name, quantity: Number(r.quantity) })));

export const facilitySchema = z
  .object({
    name: z.string().trim().min(3, 'Name must be at least 3 characters.').max(150, 'Name is too long.'),
    description: z.string().trim().max(2000, 'Description is too long.'),
    address: z.string().trim().min(1, 'Address is required.').max(300, 'Address is too long.'),
    city: z.string().trim().min(1, 'City or area is required.').max(100, 'City is too long.'),
    phone: z.string().trim().min(1, 'Phone number is required.').max(20, 'Phone number is too long.').regex(/^\+?[0-9][0-9\s\-()]{5,}$/, 'Enter a valid phone number.'),
    email: z.string().trim().toLowerCase().min(1, 'Email is required.').max(255, 'That email address is too long.').pipe(z.email('Enter a valid email address.')),
    latitude: coordinate(-90, 90, 'Latitude'),
    longitude: coordinate(-180, 180, 'Longitude'),
    sportIds: z.array(z.string()).min(1, 'Select at least one sport offered.').max(20),
    amenities: z.array(z.enum(AMENITIES)),
    lighting: z.enum(['none', 'partial', 'full']),
    parkingAvailable: z.boolean(),
    parkingSpaces: z.string().trim(),
    equipment: equipmentRows,
  })
  .refine((v) => !v.parkingAvailable || v.parkingSpaces === '' || wholeNumber(v.parkingSpaces, 5000), { message: 'Enter a whole number from 1 to 5,000, or leave it blank.', path: ['parkingSpaces'] })
  .refine((v) => (v.latitude === null) === (v.longitude === null), { message: 'Enter both latitude and longitude, or neither.', path: ['longitude'] })
  .transform((v) => ({ ...v, parkingSpaces: v.parkingAvailable && v.parkingSpaces ? Number(v.parkingSpaces) : null }));

const positive = (message: string, max: number, maxMessage: string) =>
  z
    .string()
    .trim()
    .refine((v) => v !== '' && Number.isFinite(Number(v)) && Number(v) > 0, message)
    .transform(Number)
    .refine((v) => v <= max, maxMessage);

export const courtSchema = z.object({
  name: z.string().trim().min(1, 'Court name is required.').max(100, 'Court name is too long.'),
  sportId: z.string().min(1, 'Sport is required.'),
  courtType: z.string().trim().min(1, 'Court type is required.').max(50, 'Court type is too long.'),
  isIndoor: z.enum(['indoor', 'outdoor'], { error: 'Select Indoor or Outdoor.' }),
  capacity: positive('Capacity must be a positive number.', 1000, 'Capacity must be a whole number.').refine(Number.isInteger, 'Capacity must be a whole number.'),
  pricePerHour: positive('Price must be a positive number.', 1_000_000, 'Price is too high.'),
  description: z.string().trim().max(2000, 'Description is too long.'),
});

const timeField = (label: string) => z.string().trim().transform(normaliseTime).pipe(z.string().regex(TIME, `${label}: use 24-hour time, e.g. 18:00.`));
const priceField = positive('Price must be greater than zero.', 1_000_000, 'Price is too high.');

export const slotSchema = z
  .object({ start: timeField('Start'), end: timeField('End'), price: priceField })
  .refine((v) => minutesOf(v.end) > minutesOf(v.start), { message: 'End time must be after the start time.', path: ['end'] })
  .refine((v) => (SLOT_LENGTHS as readonly number[]).includes(minutesOf(v.end) - minutesOf(v.start)), {
    message: `A slot must last one of: ${SLOT_LENGTHS.join(', ')} minutes.`,
    path: ['end'],
  });

export const bulkSchema = z
  .object({ start: timeField('From'), end: timeField('Until'), length: z.number(), days: z.number().int().min(1).max(MAX_BULK_DAYS), price: priceField })
  .refine((v) => minutesOf(v.end) > minutesOf(v.start), { message: 'End time must be after the start time.', path: ['end'] })
  .refine((v) => Math.floor((minutesOf(v.end) - minutesOf(v.start)) / v.length) > 0, { message: 'That time window is shorter than one slot.', path: ['end'] })
  .refine((v) => Math.floor((minutesOf(v.end) - minutesOf(v.start)) / v.length) * v.days <= MAX_BULK_SLOTS, {
    message: `That would create more than ${MAX_BULK_SLOTS} slots at once. Choose fewer days.`,
    path: ['days'],
  });

/** How many slots a bulk request makes, before overlaps are skipped. */
export const bulkCount = (start: string, end: string, length: number, days: number) =>
  TIME.test(start) && TIME.test(end) ? Math.max(0, Math.floor((minutesOf(end) - minutesOf(start)) / length)) * days : 0;

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
