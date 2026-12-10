/*
 * GET /api/discovered-facilities: real sports facilities found on the map in Islamabad and Rawalpindi. Read-only and
 * public, like the venue pages. These are places, not Matchify venues: nothing here can be booked, and the venue
 * endpoints (/api/facilities) never return them. Each answer carries the data attribution OpenStreetMap requires.
 */
import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '../errors.js';
import { findFacilities, searchQuery, type Summary } from '../venues/discovery.js';
import { CITIES, distanceMetres, nameSimilarity, SPORT_CATEGORIES, type Verification } from './discovery.js';
import { ATTRIBUTION, discoveredFacilities, idOf, keyOf, type StoredFacility } from './store.js';

export const discoveredRouter = Router();

const VERIFICATIONS: readonly Verification[] = ['verified', 'partially_verified', 'unverified'];
const sportByLower = new Map(SPORT_CATEGORIES.map((s) => [s.toLowerCase(), s]));
const optionalInt = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
  .refine((v) => v === undefined || Number.isFinite(v), 'Must be a number.');

export const listQuery = z.object({
  city: z
    .string()
    .optional()
    .transform((v) => (v ? CITIES.find((c) => c.toLowerCase() === v.trim().toLowerCase()) ?? v : undefined))
    .refine((v) => v === undefined || (CITIES as readonly string[]).includes(v), 'City must be Islamabad or Rawalpindi.'),
  sport: z
    .string()
    .max(40)
    .optional()
    .transform((v) => (v && v !== 'all' ? sportByLower.get(v.trim().toLowerCase()) ?? `?${v}` : undefined))
    .refine((v) => v === undefined || !v.startsWith('?'), 'Unknown sport.'),
  verification: z.enum(['verified', 'partially_verified', 'unverified']).optional(),
  q: z.string().max(100).optional(),
  page: optionalInt,
  page_size: optionalInt,
});
type ListQuery = z.infer<typeof listQuery>;

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function matches(f: StoredFacility, q: ListQuery): boolean {
  if (q.city && f.city !== q.city) return false;
  if (q.sport && !f.sports.includes(q.sport)) return false;
  if (q.verification && f.verification !== q.verification) return false;
  const needle = q.q ? norm(q.q) : '';
  if (needle) {
    const hay = norm([f.name, f.nameUr, f.area, f.address, f.city, f.facilityType, ...f.sports].filter(Boolean).join(' '));
    if (!needle.split(' ').every((w) => hay.includes(w))) return false;
  }
  return true;
}

const rank = (v: Verification) => VERIFICATIONS.indexOf(v);
const sorted = (list: StoredFacility[]) => [...list].sort((a, b) => rank(a.verification) - rank(b.verification) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));

/**
 * How a discovered place relates to registered venues (approved, open, listed by an owner):
 *  - registeredVenue: a person linked them (the table's ground_id), and that venue is still listed;
 *  - possibleVenue: a listed venue within 150 m with a similar name. Evidence for a person to check, not a link.
 */
export function relations(f: StoredFacility, venues: Summary[]) {
  const linked = f.groundId ? venues.find((v) => v.id === f.groundId) : undefined;
  if (linked) return { registeredVenue: { id: linked.id, name: linked.name }, possibleVenue: null };
  let best: { id: string; name: string; metres: number } | null = null;
  for (const v of venues) {
    if (v.latitude === undefined || v.longitude === undefined) continue;
    const metres = Math.round(distanceMetres({ lat: f.latitude, lon: f.longitude }, { lat: v.latitude, lon: v.longitude }));
    if (metres <= 150 && nameSimilarity(f.name, v.name) >= 0.5 && (!best || metres < best.metres)) best = { id: v.id, name: v.name, metres };
  }
  return { registeredVenue: null, possibleVenue: best };
}

function summary(f: StoredFacility, venues: Summary[]) {
  return {
    id: idOf(f.key),
    name: f.name,
    city: f.city,
    area: f.area,
    facilityType: f.facilityType,
    sports: f.sports,
    verification: f.verification,
    latitude: f.latitude,
    longitude: f.longitude,
    courtsCount: f.courts.length,
    ...relations(f, venues),
  };
}

async function context() {
  const [loaded, venues] = await Promise.all([discoveredFacilities(), findFacilities(searchQuery.parse({}))]);
  return { loaded, venues };
}

/** Counts for the filters, over what the city/sport/verification/search would show without each one's own filter. */
function facets(all: StoredFacility[], q: ListQuery) {
  const count = <K extends string>(keys: readonly K[], pick: (f: StoredFacility) => K[], without: Partial<ListQuery>) => {
    const pool = all.filter((f) => matches(f, { ...q, ...without }));
    return Object.fromEntries(keys.map((k) => [k, pool.filter((f) => pick(f).includes(k)).length])) as Record<K, number>;
  };
  const sports = count(SPORT_CATEGORIES, (f) => f.sports, { sport: undefined });
  return {
    cities: count(CITIES, (f) => [f.city], { city: undefined }),
    verification: count(VERIFICATIONS, (f) => [f.verification], { verification: undefined }),
    sports: Object.entries(sports)
      .filter(([, n]) => n > 0)
      .map(([name, n]) => ({ name, count: n }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

discoveredRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const { loaded, venues } = await context();
  const list = sorted(loaded.facilities.filter((f) => matches(f, q)));
  const pageSize = Math.min(Math.max(1, Math.floor(q.page_size ?? 12)), 50);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(q.page ?? 1)), totalPages);
  res.json({
    data: list.slice((page - 1) * pageSize, page * pageSize).map((f) => summary(f, venues)),
    page,
    pageSize,
    total,
    totalPages,
    facets: facets(loaded.facilities, q),
    attribution: ATTRIBUTION,
    dataAsOf: loaded.dataAsOf,
  });
});

/**
 * GET /map: every match as a point. Places a person linked to a listed venue, or that a listed venue stands on under a
 * similar name, are marked, so a map showing both layers can draw that place once (as the venue).
 */
discoveredRouter.get('/map', async (req, res) => {
  const q = listQuery.parse(req.query);
  const { loaded, venues } = await context();
  res.json({
    points: sorted(loaded.facilities.filter((f) => matches(f, q))).map((f) => {
      const rel = relations(f, venues);
      return {
        id: idOf(f.key),
        name: f.name,
        city: f.city,
        area: f.area,
        lat: f.latitude,
        lng: f.longitude,
        sports: f.sports,
        verification: f.verification,
        sameAsVenueId: rel.registeredVenue?.id ?? rel.possibleVenue?.id ?? null,
      };
    }),
    attribution: ATTRIBUTION,
    dataAsOf: loaded.dataAsOf,
  });
});

discoveredRouter.get('/:id', async (req, res) => {
  const key = keyOf(String(req.params.id));
  const { loaded, venues } = await context();
  const f = key ? loaded.facilities.find((x) => x.key === key) : undefined;
  if (!f) throw notFound('Facility not found.');
  const parent = f.parentKey ? loaded.facilities.find((x) => x.key === f.parentKey) : undefined;
  const inside = loaded.facilities.filter((x) => x.parentKey === f.key);
  res.json({
    ...summary(f, venues),
    nameUr: f.nameUr,
    areaSource: f.areaSource,
    address: f.address,
    matchifySports: f.matchifySports,
    indoor: f.indoor,
    surface: f.surface,
    amenities: f.amenities,
    courts: f.courts.map((c) => ({ name: c.name, sports: c.sports, surface: c.surface, floodlit: c.floodlit })),
    phone: f.phone,
    website: f.website,
    access: f.access,
    parent: parent ? { id: idOf(parent.key), name: parent.name } : null,
    contains: inside.map((x) => ({ id: idOf(x.key), name: x.name })),
    verificationNotes: f.verificationNotes,
    sources: f.sources,
    discoveredOn: f.discoveredOn,
    // A discovered place is never bookable here: booking is only for a registered, approved venue's own slots.
    bookable: false,
    attribution: ATTRIBUTION,
  });
});
