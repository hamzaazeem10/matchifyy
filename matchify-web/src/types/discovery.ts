import type { Sport } from './entities';
import type { EquipmentItem, Lighting } from './facility';
import type { PaginatedResponse } from './api';
import type { BookingRules } from './settings';
import type { ReviewEligibility } from './profile';

export type Region = 'Islamabad' | 'Rawalpindi';
export type DiscoverSort = 'recommended' | 'rating' | 'price_asc' | 'price_desc' | 'distance';

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Where the player is (or says they are), used for distance and "nearest" sorting. */
export interface UserLocation extends GeoPoint {
  label: string;
  /** preset: a listed area; device: the browser's position (only when asked); map: a point the player clicked. */
  source: 'preset' | 'device' | 'map';
}

export interface DiscoverQuery {
  search?: string;
  sportId?: string;
  region?: Region | 'all';
  maxPrice?: number; // PKR per hour; facilities whose cheapest court is above this are hidden
  minRating?: number;
  hasOpenSlots?: boolean; // at least one bookable slot in the coming days
  maxDistanceKm?: number; // needs `origin`
  /** The venue must offer all of these. */
  amenities?: string[];
  sort?: DiscoverSort;
  origin?: GeoPoint;
  /** "Search this area": only venues inside this map area. */
  bbox?: GeoBounds;
  page?: number;
  pageSize?: number;
}

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** Largest area (degrees per side) the API searches; the same limit as GEO_MAX_BBOX_DEGREES on the server. */
export const MAX_AREA_DEGREES = 2;

export interface NextSlot {
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  courtName: string;
}

/** A facility as shown on a discovery card. Courts, sports and prices reflect courts that are actually bookable. */
export interface DiscoverFacility {
  id: string;
  name: string;
  address: string;
  area: string; // e.g. "F-7"
  region: Region;
  rating: number;
  reviewsCount: number;
  sports: Sport[];
  courtsCount: number;
  startingPricePerHour: number;
  openSlotsToday: number;
  nextSlot?: NextSlot;
  distanceKm?: number;
  /** Where the owner placed the facility on the map, if they have. */
  latitude?: number;
  longitude?: number;
  /** What the venue offers (floodlights, parking...). */
  amenities?: string[];
}

export type DiscoverResult = PaginatedResponse<DiscoverFacility>;

/** A facility on the Discover map. */
export interface MapPin extends GeoPoint {
  id: string;
  name: string;
  area: string;
  region: Region;
  sports: string[];
  startingPricePerHour: number;
  rating: number;
  reviewsCount: number;
  distanceKm?: number;
  nextSlot?: NextSlot;
}

/** Every facility matching the filters (not one page), plus how many matching ones aren't on the map yet. */
export interface MapResult {
  pins: MapPin[];
  withoutLocation: number;
}

export interface PlayerCourt {
  id: string;
  name: string;
  sport: Sport;
  surface?: string;
  isIndoor: boolean;
  capacity?: number;
  pricePerHour: number;
  description?: string;
}

export interface FacilityReview {
  id: string;
  playerName: string;
  rating: number;
  comment: string;
  createdAt: string; // ISO
}

export interface FacilityDetail extends DiscoverFacility {
  description?: string;
  phone: string;
  latitude?: number;
  longitude?: number;
  amenities: string[];
  lighting?: Lighting;
  parkingAvailable?: boolean;
  parkingSpaces?: number | null;
  equipment?: EquipmentItem[];
  /** Despite the name: the slot times on offer this week, as a sentence from the backend (there are no opening hours). */
  openingHours: string;
  rules: BookingRules;
  /** Whether the signed-in player can review this facility (they must have played there). */
  canReview: ReviewEligibility;
  courts: PlayerCourt[];
  reviews: FacilityReview[];
}

export interface AvailableSlot {
  id: string;
  startTime: string;
  endTime: string;
  price: number;
}

export interface CourtAvailability {
  courtId: string;
  slots: AvailableSlot[];
}

export interface DiscoverFilterState {
  search: string;
  sportId: string;
  region: Region | 'all';
  maxPrice: number | 'any';
  minRating: number | 'any';
  hasOpenSlots: boolean;
  maxDistanceKm: number | 'any';
  amenities: string[];
  sort: DiscoverSort;
}
