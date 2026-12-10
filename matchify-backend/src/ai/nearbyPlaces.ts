/*
 * Sports places near the player that are NOT on Matchify: from the discovered-facilities dataset (OpenStreetMap and
 * Wikidata, facilities/). Shown beside recommendations for geographic coverage only. They are never scored, ranked or
 * offered as bookable: they have no owner on Matchify, no prices, no ratings and no slots, and none are invented here.
 *
 * A place a person has linked to a registered venue, or that sits within 150 m of a listed venue with a similar name
 * (Explore's own rule, facilities/routes.ts relations()), is left out: it's probably already a Matchify venue.
 */
import type { Queryable } from '../db.js';
import { pool } from '../db.js';
import type { City } from '../facilities/discovery.js';
import { relations } from '../facilities/routes.js';
import { ATTRIBUTION, discoveredFacilities, idOf } from '../facilities/store.js';
import type { Summary } from '../venues/discovery.js';
import { km } from './suggestions.js';

export interface NearbyPlace {
  id: string;
  name: string;
  city: City;
  area: string | null;
  sports: string[];
  distanceKm: number;
  verification: 'verified' | 'partially_verified' | 'unverified';
  bookable: false;
  /** The read-only Explore page for this place. */
  path: string;
}

export interface NearbyPlaces {
  places: NearbyPlace[];
  radiusKm: number;
  attribution: string;
}

export async function nearbyPlaces(
  origin: { lat: number; lng: number },
  opts: { sportId?: string; city?: City; radiusKm?: number; limit?: number; venues: Summary[] },
  db: Queryable = pool,
): Promise<NearbyPlaces> {
  const radiusKm = opts.radiusKm ?? 10;
  const { facilities } = await discoveredFacilities(db);
  const places = facilities
    .filter((f) => !opts.city || f.city === opts.city)
    .filter((f) => !opts.sportId || f.matchifySports.includes(opts.sportId))
    .map((f) => ({ f, d: km(origin, { lat: f.latitude, lng: f.longitude }) }))
    .filter(({ d }) => d <= radiusKm)
    .filter(({ f }) => {
      const rel = relations(f, opts.venues);
      return !rel.registeredVenue && !rel.possibleVenue;
    })
    .sort((a, b) => a.d - b.d || a.f.name.localeCompare(b.f.name))
    .slice(0, opts.limit ?? 6)
    .map(({ f, d }) => ({
      id: idOf(f.key),
      name: f.name,
      city: f.city,
      area: f.area,
      sports: f.sports,
      distanceKm: d,
      verification: f.verification,
      bookable: false as const,
      path: `/explore/${idOf(f.key)}`,
    }));
  return { places, radiusKm, attribution: ATTRIBUTION };
}
