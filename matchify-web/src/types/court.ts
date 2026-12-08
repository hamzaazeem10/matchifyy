import type { Court, CourtStatus, Sport } from './entities';

// A Court enriched with joined/derived data. Facility name is intentionally
// NOT stored here — it's resolved by looking up ground_id against the
// facilities list at render time, so it can never go stale relative to the
// Facilities module (the source of truth for facility data).
export interface CourtWithDetails extends Court {
  sport: Sport;
  todaysBookingsCount: number;
  totalSlotsToday: number;
}

// Shape used by the Add/Edit court form. Kept separate from the entity type
// since form state deals in raw strings (inputs) before validation.
export interface CourtFormValues {
  facilityId: string;
  name: string;
  sportId: string;
  courtType: string;
  isIndoor: 'indoor' | 'outdoor' | '';
  capacity: string;
  pricePerHour: string;
  description: string;
  status: CourtStatus;
}

export const courtTypeOptions = [
  'Standard',
  'Premium',
  'Synthetic Turf',
  'Hardcourt',
  'Clay Court',
  'Wooden Flooring',
  'Concrete',
] as const;
