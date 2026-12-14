import type { Ground, GroundStatus, Sport } from './entities';

export type Lighting = 'none' | 'partial' | 'full';
export interface EquipmentItem {
  name: string;
  quantity: number;
}

// A Ground enriched with joined/aggregated data (sports offered, court count,
// ratings, today's bookings, pricing). In the real backend this would come
// from a joined query (grounds + ground_sports + sports + courts + reviews);
// for now the mock data layer composes it directly.
export interface FacilityWithDetails extends Ground {
  phone: string;
  email: string;
  sports: Sport[];
  courtsCount: number;
  rating: number;
  reviewsCount: number;
  todaysBookingsCount: number;
  startingPricePerHour: number;
  /** Sent by the backend. In demo mode the moderation store supplies it instead. */
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  /** What the venue offers (floodlights, parking...); see utils/amenities. */
  amenities?: string[];
  /** Optional: demo venues don't state them. */
  lighting?: Lighting;
  parkingAvailable?: boolean;
  parkingSpaces?: number | null;
  equipment?: EquipmentItem[];
}

// Shape used by the Add/Edit facility form. Kept separate from the entity
// type since form state deals in raw strings (inputs) before validation.
export interface FacilityFormValues {
  name: string;
  description: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  latitude: string;
  longitude: string;
  sportIds: string[];
  status: GroundStatus;
  /** Optional so older callers (and tests) without it still type-check; a missing list means none. */
  amenities?: string[];
  lighting?: Lighting;
  parkingAvailable?: boolean;
  parkingSpaces?: string;
  equipment?: { name: string; quantity: string }[];
}

export type FacilitySortOption = 'name_asc' | 'rating_desc' | 'bookings_desc' | 'newest';
