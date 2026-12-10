import { Car, Coffee, Droplets, Dumbbell, HeartPulse, KeyRound, Lightbulb, Moon, Shirt, ShowerHead, Snowflake, Toilet, Users, Wifi } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * What a venue can offer (proposal 6.2). The same list as the backend (src/venues/amenities.ts) and the database check
 * in migration 013; keep the three in step.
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

/** The ones players filter by most, offered as quick chips on Discover. */
export const AMENITY_FILTERS: Amenity[] = ['Floodlights', 'Parking', 'Changing rooms', 'Equipment rental', 'Air conditioning', 'Showers'];

const ICONS: Record<Amenity, LucideIcon> = {
  Floodlights: Lightbulb,
  Parking: Car,
  'Changing rooms': Shirt,
  Showers: ShowerHead,
  Washrooms: Toilet,
  'Drinking water': Droplets,
  Cafeteria: Coffee,
  'Equipment rental': Dumbbell,
  'Air conditioning': Snowflake,
  'Spectator seating': Users,
  'First aid': HeartPulse,
  'Wi-Fi': Wifi,
  'Prayer area': Moon,
  Lockers: KeyRound,
};

export function amenityIcon(name: string): LucideIcon {
  return ICONS[name as Amenity] ?? Lightbulb;
}
