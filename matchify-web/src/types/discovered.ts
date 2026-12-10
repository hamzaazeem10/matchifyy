/*
 * Discovered sports facilities (GET /api/discovered-facilities): real places found on OpenStreetMap and Wikidata in
 * Islamabad and Rawalpindi. They are not Matchify venues: no owner, no prices, no slots, nothing to book here.
 */
export type DiscoveredCity = 'Islamabad' | 'Rawalpindi';
export type DiscoveredVerification = 'verified' | 'partially_verified' | 'unverified';

export interface VenueRef {
  id: string;
  name: string;
}

export interface DiscoveredSummary {
  /** URL-safe id: "osm-way-123", "wikidata-Q42". */
  id: string;
  name: string;
  city: DiscoveredCity;
  area: string | null;
  facilityType: string;
  sports: string[];
  verification: DiscoveredVerification;
  latitude: number;
  longitude: number;
  courtsCount: number;
  /** A registered Matchify venue a person confirmed is this place. */
  registeredVenue: VenueRef | null;
  /** A registered venue at the same spot with a similar name: a suggestion only. */
  possibleVenue: (VenueRef & { metres: number }) | null;
}

export interface DiscoveredSource {
  source: 'OpenStreetMap' | 'Wikidata';
  id: string;
  url: string;
  retrievedOn: string;
  licence: string;
}

export interface DiscoveredDetail extends DiscoveredSummary {
  nameUr: string | null;
  areaSource: 'osm-address' | 'nearest-osm-place' | null;
  address: string | null;
  matchifySports: string[];
  indoor: boolean | null;
  surface: string | null;
  amenities: string[];
  courts: { name: string | null; sports: string[]; surface: string | null; floodlit: boolean | null }[];
  phone: string | null;
  website: string | null;
  access: string | null;
  parent: VenueRef | null;
  contains: VenueRef[];
  verificationNotes: string[];
  sources: DiscoveredSource[];
  discoveredOn: string;
  bookable: false;
  attribution: string;
}

export interface DiscoveredQuery {
  city?: DiscoveredCity;
  sport?: string;
  verification?: DiscoveredVerification;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface DiscoveredResult {
  data: DiscoveredSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  facets: { cities: Record<DiscoveredCity, number>; verification: Record<DiscoveredVerification, number>; sports: { name: string; count: number }[] };
  attribution: string;
  dataAsOf: string | null;
}

export interface DiscoveredPoint {
  id: string;
  name: string;
  city: DiscoveredCity;
  area: string | null;
  lat: number;
  lng: number;
  sports: string[];
  verification: DiscoveredVerification;
  /** Already a registered venue (linked, or standing on the same spot under a similar name): drawn once, as the venue. */
  sameAsVenueId: string | null;
}

export interface DiscoveredMapResult {
  points: DiscoveredPoint[];
  attribution: string;
  dataAsOf: string | null;
}
