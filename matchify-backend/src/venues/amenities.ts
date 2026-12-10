import { z } from 'zod';

/**
 * What a venue can offer (proposal 6.2: lighting, parking, equipment). A fixed list, the same as the database check in
 * migration 013, so players can filter on it and the web app can show an icon for each.
 */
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

export type Amenity = (typeof AMENITIES)[number];

const known = new Set<string>(AMENITIES);

/** A list from a form: known names only, each once, in the list's order. */
export const amenitiesField = z
  .array(z.string())
  .max(AMENITIES.length)
  .optional()
  .default([])
  .refine((list) => list.every((a) => known.has(a)), 'Choose amenities from the list.')
  .transform((list) => AMENITIES.filter((a) => list.includes(a)));

/** "Parking,Floodlights" from a query string -> known names (unknown ones are ignored). */
export function parseAmenityQuery(value: string | undefined): Amenity[] {
  if (!value) return [];
  const asked = value.split(',').map((v) => v.trim().toLowerCase());
  return AMENITIES.filter((a) => asked.includes(a.toLowerCase()));
}
