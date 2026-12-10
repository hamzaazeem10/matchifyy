/*
 * Real sports facilities in Islamabad and Rawalpindi, discovered from OpenStreetMap (and confirmed or added from
 * Wikidata), turned into one clean list. Pure functions only: the network side is src/cli/facilities-discover.ts.
 *
 * A discovered facility is a place on the map, nothing more. It is never a Matchify venue: it has no owner, no
 * courts with prices, no slots and no approval (see db/proposals/014_discovered_facilities.sql). Nothing is invented:
 * a fact is kept only when a source states it, and anything unknown stays null.
 */
import { AMENITIES, type Amenity } from '../venues/amenities.js';

export type City = 'Islamabad' | 'Rawalpindi';
export const CITIES: readonly City[] = ['Islamabad', 'Rawalpindi'];
export type Verification = 'verified' | 'partially_verified' | 'unverified';

/** A rough box around each city's boundary: a coordinate outside it is wrong for that city, whatever the source says. */
export const CITY_BOUNDS: Record<City, { south: number; north: number; west: number; east: number }> = {
  Islamabad: { south: 33.45, north: 33.95, west: 72.75, east: 73.45 },
  Rawalpindi: { south: 33.3, north: 33.8, west: 72.75, east: 73.35 },
};

// ------------------------------------------------------------------ input shapes (Overpass and Wikidata)
export interface LatLon {
  lat: number;
  lon: number;
}
export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: LatLon;
  tags?: Record<string, string>;
  /** `out geom`: a way's points. */
  geometry?: LatLon[];
  /** `out geom`: a relation's member ways with their points. */
  members?: { type: string; role: string; geometry?: LatLon[] }[];
}
export interface WikidataItem {
  qid: string;
  label: string;
  coord: LatLon | null;
  /** Wikidata's "instance of" labels, for the facility type. */
  kinds?: string[];
  /** The OSM element Wikidata links to, if any ("way/123"). */
  osm?: string | null;
}
export interface Snapshot {
  fetchedAt: string;
  /** The Overpass queries used, so the snapshot can be reproduced. */
  queries: Record<string, string>;
  cities: Record<City, { features: OsmElement[]; parents: OsmElement[]; places: OsmElement[] }>;
  /** Wikidata entities named by OSM `wikidata` tags. */
  wikidataLinked: Record<string, WikidataItem>;
  /** Sports venues Wikidata lists near the two cities, with the city OSM's boundaries put each one in (or null). */
  wikidataNearby: (WikidataItem & { city: City | null })[];
}

// ------------------------------------------------------------------ output shape
export interface Source {
  source: 'OpenStreetMap' | 'Wikidata';
  id: string;
  url: string;
  retrievedOn: string;
  licence: string;
}
export interface Court {
  key: string;
  name: string | null;
  sports: string[];
  surface: string | null;
  floodlit: boolean | null;
}
export interface Facility {
  /** Stable id for imports: "osm:way/123" or "wikidata:Q42". */
  key: string;
  name: string;
  nameUr: string | null;
  city: City;
  area: string | null;
  /** Where `area` came from: the OSM address, or the nearest OSM locality (with the distance). */
  areaSource: 'osm-address' | 'nearest-osm-place' | null;
  address: string | null;
  latitude: number;
  longitude: number;
  /** Sports in plain words ("Cricket", "Hockey"), from the sources' sport tags. */
  sports: string[];
  /** The sports Matchify can book today (its own ids), only where a source names that exact sport. */
  matchifySports: string[];
  /** Sport tags no category covers, kept as written so nothing is lost. */
  unrecognisedSportTags: string[];
  facilityType: string;
  /** True or false only when a source says so. */
  indoor: boolean | null;
  surface: string | null;
  /** From Matchify's fixed amenity list, only those a source states. */
  amenities: Amenity[];
  courts: Court[];
  phone: string | null;
  website: string | null;
  /** OSM's access tag ("private", "customers", "yes"...); null when unknown. Never read as "bookable". */
  access: string | null;
  /** A facility this one sits inside (a stadium in a sports complex). */
  parentKey: string | null;
  verification: Verification;
  verificationNotes: string[];
  /** Other records that turned out to be this place (merged into it). */
  mergedKeys: string[];
  sources: Source[];
  discoveredOn: string;
}
export interface Excluded {
  key: string;
  name: string | null;
  city: City;
  latitude: number | null;
  longitude: number | null;
  reason: 'closed' | 'private' | 'unnamed' | 'duplicate' | 'outside-city' | 'invalid-coordinates' | 'not-a-sports-facility';
  detail: string;
}
export interface Dataset {
  generatedAt: string;
  snapshotFetchedAt: string;
  attribution: string;
  facilities: Facility[];
  excluded: Excluded[];
}

export const OSM_LICENCE = 'ODbL 1.0, © OpenStreetMap contributors';
export const WIKIDATA_LICENCE = 'CC0 1.0 (Wikidata)';

// ------------------------------------------------------------------ sports
/** OSM sport values -> a category. Matchify's bookable sports get their own id. */
const SPORT_TAGS: Record<string, string> = {
  cricket: 'Cricket', cricket_nets: 'Cricket',
  soccer: 'Football', football: 'Football', association_football: 'Football',
  futsal: 'Futsal',
  tennis: 'Tennis',
  badminton: 'Badminton',
  basketball: 'Basketball',
  padel: 'Padel', padel_tennis: 'Padel',
  table_tennis: 'Table Tennis',
  squash: 'Squash',
  volleyball: 'Volleyball', beachvolleyball: 'Volleyball',
  field_hockey: 'Hockey', hockey: 'Hockey',
  swimming: 'Swimming',
  athletics: 'Athletics', running: 'Athletics', jogging: 'Athletics',
  fitness: 'Fitness', gym: 'Fitness', exercise: 'Fitness', body_building: 'Fitness', bodybuilding: 'Fitness',
  multi: 'Multi-sport',
  golf: 'Golf', polo: 'Polo', equestrian: 'Equestrian', horse_riding: 'Equestrian',
  karting: 'Karting', motor: 'Karting',
  climbing: 'Climbing', gymnastics: 'Gymnastics', boxing: 'Boxing', martial_arts: 'Martial arts', karate: 'Martial arts', taekwondo: 'Martial arts',
  skateboard: 'Skating', skating: 'Skating', roller_skating: 'Skating',
  snooker: 'Snooker', billiards: 'Snooker',
  baseball: 'Baseball', shooting: 'Shooting', archery: 'Archery', cycling: 'Cycling', paintball: 'Paintball', chess: 'Chess',
  handball: 'Handball', kabaddi: 'Kabaddi', wrestling: 'Wrestling', rugby: 'Rugby', rugby_union: 'Rugby',
};
/** Every sport category a facility can have (for filters). */
export const SPORT_CATEGORIES: readonly string[] = [...new Set([...Object.values(SPORT_TAGS), 'Swimming', 'Golf', 'Fitness', 'Athletics'])].sort();

/** Matchify's own sports (the sports table, migration 003) by category. Football is not futsal: never mapped across. */
export const MATCHIFY_SPORTS: Record<string, string> = {
  Futsal: 'sport_futsal',
  Cricket: 'sport_cricket',
  Padel: 'sport_padel',
  Basketball: 'sport_basketball',
  Badminton: 'sport_badminton',
  'Table Tennis': 'sport_table_tennis',
};

export function sportsOf(tags: Record<string, string>): { sports: string[]; unrecognised: string[] } {
  const sports = new Set<string>();
  const unrecognised = new Set<string>();
  for (const raw of (tags.sport ?? '').split(/[;,]/)) {
    const v = raw.trim().toLowerCase().replace(/\s+/g, '_');
    if (!v) continue;
    const cat = SPORT_TAGS[v];
    if (cat) sports.add(cat);
    else unrecognised.add(raw.trim());
  }
  // What the feature itself is says the sport when no sport tag does.
  if (!sports.size) {
    if (tags.leisure === 'swimming_pool') sports.add('Swimming');
    if (tags.leisure === 'golf_course') sports.add('Golf');
    if (tags.leisure === 'fitness_centre') sports.add('Fitness');
    if (tags.leisure === 'track') sports.add('Athletics');
  }
  return { sports: [...sports].sort(), unrecognised: [...unrecognised].sort() };
}

export const matchifySportsOf = (sports: string[]) => sports.flatMap((s) => (MATCHIFY_SPORTS[s] ? [MATCHIFY_SPORTS[s]!] : [])).sort();

// ------------------------------------------------------------------ amenities, indoor, type
/** Only amenities a tag states; anything else (wheelchair, wifi without the list's wording) is left out. */
export function amenitiesOf(tags: Record<string, string>): Amenity[] {
  const found = new Set<Amenity>();
  const yes = (k: string) => tags[k] === 'yes';
  if (yes('lit')) found.add('Floodlights');
  if (yes('parking') || tags['parking'] === 'surface') found.add('Parking');
  if (yes('changing_room') || yes('changing_rooms') || yes('changing_table:adult')) found.add('Changing rooms');
  if (yes('shower') || yes('showers')) found.add('Showers');
  if (yes('toilets')) found.add('Washrooms');
  if (yes('drinking_water')) found.add('Drinking water');
  if (yes('internet_access') || tags['internet_access'] === 'wlan' || tags['internet_access'] === 'wifi') found.add('Wi-Fi');
  if (yes('air_conditioning')) found.add('Air conditioning');
  if (yes('first_aid')) found.add('First aid');
  return AMENITIES.filter((a) => found.has(a));
}

export function indoorOf(tags: Record<string, string>): boolean | null {
  if (tags.indoor === 'yes' || tags.building === 'sports_hall' || tags.covered === 'yes' || tags.location === 'indoor') return true;
  if (tags.indoor === 'no' || tags.covered === 'no' || tags.location === 'outdoor') return false;
  return null;
}

export function facilityTypeOf(tags: Record<string, string>, sports: string[]): string {
  const sport = sports.length === 1 ? `${sports[0]!.toLowerCase()} ` : '';
  if (tags.leisure === 'stadium') return 'stadium';
  if (tags.leisure === 'sports_centre' || tags.building === 'sports_hall' || tags.leisure === 'sports_hall') return 'sports complex';
  if (tags.leisure === 'pitch') return sports.length === 1 && ['Tennis', 'Basketball', 'Badminton', 'Squash', 'Volleyball', 'Padel', 'Futsal', 'Table Tennis'].includes(sports[0]!) ? `${sport}court` : `${sport}ground`;
  if (tags.leisure === 'track') return 'athletics track';
  if (tags.leisure === 'fitness_centre') return 'gym';
  if (tags.leisure === 'swimming_pool') return 'swimming pool';
  if (tags.leisure === 'golf_course') return 'golf course';
  if (tags.club === 'sport') return 'sports club';
  if (tags.leisure === 'park') return 'park with sports facilities';
  if (tags.leisure === 'recreation_ground' || tags.landuse === 'recreation_ground') return 'recreation ground';
  if (tags.amenity === 'school' || tags.amenity === 'college' || tags.amenity === 'university') return `${tags.amenity} sports grounds`;
  return 'sports facility';
}

// ------------------------------------------------------------------ names, coordinates, closure
const GENERIC_WORDS = new Set([
  'cricket', 'football', 'soccer', 'futsal', 'tennis', 'badminton', 'basketball', 'padel', 'squash', 'volleyball', 'hockey', 'table',
  'ground', 'grounds', 'court', 'courts', 'pitch', 'pitches', 'field', 'fields', 'stadium', 'arena', 'club', 'park', 'sports', 'sport',
  'complex', 'centre', 'center', 'gym', 'pool', 'swimming', 'track', 'play', 'playground', 'area', 'the', 'and', 'of', 'nets', 'net', 'box',
  'indoor', 'outdoor', 'public', 'new', 'old', 'mini', 'main', 'small', 'big', 'ladies', 'gents', 'kids', 'community',
  'jogging', 'walking', 'polo', 'golf', 'baseball', 'karting', 'race', 'racing', 'skating', 'athletics', 'practice', 'for', 'children',
  'multipurpose', 'multi', 'purpose', 'exercise', 'fitness', 'hall', 'gymnasium',
]);
/** Wikidata kinds that are sports places ("cricket ground", "stadium", "sports complex"...). */
const SPORTS_KIND = /stadium|ground|sport|arena|gymnasium|course|pitch|field|track|pool|velodrome|rink|club|court|venue/i;
/** Not a facility: a gate, an entrance, a car park. */
const NOT_A_FACILITY_NAME = /\b(entrance|gate|parking|car park)\b/i;
/** Sports that need no ground (a chess table in a park is not a sports facility). */
const NO_GROUND_SPORTS = new Set(['Chess']);
const tokens = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter(Boolean);

/** "Cricket Ground", "Tennis Court 2", "Basketball court": a description, not a name that identifies a place. */
export function isGenericName(name: string): boolean {
  return tokens(name).every((t) => GENERIC_WORDS.has(t) || /^\d+$/.test(t));
}

/** One letter different at most (a substitution, an extra or a missing letter). */
function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
/** The same word, allowing one letter's difference in a long word ("Murghzar" / "Marghzar", "Liaquat" / "Liaqat"). */
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 6 && oneEditApart(a, b));

/** How alike two names are, 0..1, by their distinctive words. */
export function nameSimilarity(a: string, b: string): number {
  const ta = new Set(tokens(a).filter((t) => !['the', 'and', 'of'].includes(t)));
  const tb = new Set(tokens(b).filter((t) => !['the', 'and', 'of'].includes(t)));
  if (!ta.size || !tb.size) return 0;
  const shared = [...ta].filter((t) => [...tb].some((u) => sameWord(t, u)));
  if (!shared.some((t) => !GENERIC_WORDS.has(t))) return 0; // only "cricket ground" in common is no match
  return shared.length / Math.min(ta.size, tb.size);
}

export function distanceMetres(a: LatLon, b: LatLon): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A usable coordinate for this city: real numbers, on Earth, inside the city's box. Rounded as the database stores it. */
export function validCoordinate(lat: unknown, lon: unknown, city: City): LatLon | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const b = CITY_BOUNDS[city];
  if (lat < b.south || lat > b.north || lon < b.west || lon > b.east) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

/** Closed for good, by OSM's own lifecycle tags or a name that says so. */
export function closedReason(tags: Record<string, string>): string | null {
  const lifecycle = Object.keys(tags).find((k) => /^(disused|abandoned|demolished|removed|was|razed):/.test(k));
  if (lifecycle) return `tagged ${lifecycle}=${tags[lifecycle]}`;
  if (tags.disused === 'yes' || tags.abandoned === 'yes') return 'tagged disused/abandoned';
  if (tags.opening_hours === 'closed' || tags.opening_hours === 'off') return `opening_hours=${tags.opening_hours}`;
  if (tags.end_date) return `end_date=${tags.end_date}`;
  if (/\b(closed|former|defunct)\b/i.test(tags.name ?? '')) return `name says "${tags.name}"`;
  return null;
}

// ------------------------------------------------------------------ geometry
export const pointOf = (e: OsmElement): LatLon | null => (e.center ? e.center : e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null);

function insideRing(p: LatLon, ring: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.lat > p.lat !== b.lat > p.lat && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
  }
  return inside;
}
const same = (a: LatLon, b: LatLon) => a.lat === b.lat && a.lon === b.lon;

/** The outer rings of a way or a multipolygon relation (member ways joined end to end). */
export function ringsOf(e: OsmElement): LatLon[][] {
  if (e.type === 'way') return e.geometry && e.geometry.length >= 4 && same(e.geometry[0]!, e.geometry.at(-1)!) ? [e.geometry] : [];
  const parts = (e.members ?? []).filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry?.length).map((m) => [...m.geometry!]);
  const rings: LatLon[][] = [];
  while (parts.length) {
    let ring = parts.shift()!;
    let grown = true;
    while (!same(ring[0]!, ring.at(-1)!) && grown) {
      grown = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i]!;
        if (same(ring.at(-1)!, p[0]!)) ring = [...ring, ...p.slice(1)];
        else if (same(ring.at(-1)!, p.at(-1)!)) ring = [...ring, ...[...p].reverse().slice(1)];
        else continue;
        parts.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 4 && same(ring[0]!, ring.at(-1)!)) rings.push(ring);
  }
  return rings;
}
export const contains = (parent: OsmElement, p: LatLon) => ringsOf(parent).some((r) => insideRing(p, r));

// ------------------------------------------------------------------ building the dataset
const keyOf = (e: OsmElement) => `osm:${e.type}/${e.id}`;
const osmUrl = (e: OsmElement) => `https://www.openstreetmap.org/${e.type}/${e.id}`;
const COURT_LEISURE = new Set(['pitch', 'track']);
/** Parents that hold courts but aren't sports facilities themselves (a park, a school): only with a sport inside. */
const isSportsFeature = (t: Record<string, string>) =>
  ['pitch', 'sports_centre', 'stadium', 'track', 'sports_hall', 'fitness_centre', 'swimming_pool', 'golf_course', 'ice_rink'].includes(t.leisure ?? '') || t.building === 'sports_hall' || t.club === 'sport' || Boolean(t.sport);

function addressOf(t: Record<string, string>): string | null {
  const parts = [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:place'], t['addr:suburb'] ?? t['addr:neighbourhood'] ?? t['addr:quarter'], t['addr:city']].filter((x): x is string => Boolean(x && x.trim()));
  return parts.length >= 2 || t['addr:full'] ? (t['addr:full'] ?? parts.join(', ')) : null;
}

function areaOf(t: Record<string, string>, p: LatLon, places: OsmElement[]): { area: string | null; areaSource: Facility['areaSource']; note?: string } {
  const own = t['addr:suburb'] ?? t['addr:neighbourhood'] ?? t['addr:quarter'] ?? t['addr:district'] ?? null;
  if (own) return { area: own, areaSource: 'osm-address' };
  let best: { name: string; d: number } | null = null;
  for (const pl of places) {
    const q = pointOf(pl);
    const name = pl.tags?.['name:en'] ?? pl.tags?.name;
    if (!q || !name) continue;
    const d = distanceMetres(p, q);
    if (d <= 1500 && (!best || d < best.d)) best = { name, d };
  }
  return best ? { area: best.name, areaSource: 'nearest-osm-place', note: `area is the nearest OSM locality (${Math.round(best.d)} m away)` } : { area: null, areaSource: null };
}

function cityConflict(t: Record<string, string>, city: City): string | null {
  const stated = t['addr:city'] ?? t['is_in:city'] ?? null;
  if (!stated) return null;
  const s = stated.toLowerCase();
  const other = city === 'Islamabad' ? /rawalpindi|pindi|راولپنڈی/ : /islamabad|اسلام آباد/;
  return other.test(s) && !new RegExp(city, 'i').test(s) ? `addr:city says "${stated}" but the point is inside ${city}'s boundary` : null;
}

interface Draft extends Facility {
  _point: LatLon;
  _polygon: boolean;
  _tagCount: number;
}

function courtOf(e: OsmElement): Court {
  const t = e.tags ?? {};
  return { key: keyOf(e), name: t.name ?? null, sports: sportsOf(t).sports, surface: t.surface ?? null, floodlit: t.lit === 'yes' ? true : t.lit === 'no' ? false : null };
}

/**
 * The dataset from a snapshot: one record per real place, with its courts, sources and how sure we are; and the
 * features left out, each with its reason.
 */
export function buildDataset(snapshot: Snapshot, generatedAt = new Date().toISOString()): Dataset {
  const day = snapshot.fetchedAt.slice(0, 10);
  const excluded: Excluded[] = [];
  const drafts = new Map<string, Draft>();
  const seen = new Set<string>();

  for (const city of CITIES) {
    const { features, parents, places } = snapshot.cities[city];
    // Parents with an outline and a name: a sports complex, stadium, club, park, school or university holding courts.
    const holders = parents.filter((p) => p.tags?.name && ringsOf(p).length);
    const childrenOf = new Map<string, OsmElement[]>();
    const sportsKeys = new Set(features.map(keyOf));

    for (const e of features) {
      const key = keyOf(e);
      if (seen.has(key)) {
        excluded.push({ key, name: e.tags?.name ?? null, city, latitude: null, longitude: null, reason: 'duplicate', detail: 'same OSM element already taken from the other city (it crosses the boundary)' });
        continue;
      }
      seen.add(key);
      const t = e.tags ?? {};
      const raw = pointOf(e);
      const p = raw && validCoordinate(raw.lat, raw.lon, city);
      if (!p) {
        excluded.push({ key, name: t.name ?? null, city, latitude: raw?.lat ?? null, longitude: raw?.lon ?? null, reason: raw ? 'outside-city' : 'invalid-coordinates', detail: raw ? `(${raw.lat}, ${raw.lon}) is outside ${city}` : 'no coordinates' });
        continue;
      }
      const closed = closedReason(t);
      if (closed) {
        excluded.push({ key, name: t.name ?? null, city, latitude: p.lat, longitude: p.lon, reason: 'closed', detail: closed });
        continue;
      }
      if (t.access === 'private' && (t.leisure === 'swimming_pool' || !t.name)) {
        excluded.push({ key, name: t.name ?? null, city, latitude: p.lat, longitude: p.lon, reason: 'private', detail: `access=private ${t.leisure ?? ''}`.trim() });
        continue;
      }
      const own = sportsOf(t).sports;
      if (own.length && own.every((s) => NO_GROUND_SPORTS.has(s))) {
        excluded.push({ key, name: t.name ?? null, city, latitude: p.lat, longitude: p.lon, reason: 'not-a-sports-facility', detail: `only ${own.join(', ')}` });
        continue;
      }
      if (t.name && NOT_A_FACILITY_NAME.test(t.name)) {
        excluded.push({ key, name: t.name, city, latitude: p.lat, longitude: p.lon, reason: 'not-a-sports-facility', detail: 'an entrance, gate or car park, not a facility' });
        continue;
      }
      // A court or track inside a named holder belongs to it.
      if (COURT_LEISURE.has(t.leisure ?? '')) {
        const holder = holders.filter((h) => keyOf(h) !== key && contains(h, p)).sort((a, b) => (sportsKeys.has(keyOf(b)) ? 1 : 0) - (sportsKeys.has(keyOf(a)) ? 1 : 0))[0];
        if (holder) {
          const list = childrenOf.get(keyOf(holder)) ?? [];
          list.push(e);
          childrenOf.set(keyOf(holder), list);
          continue;
        }
      }
      if (!t.name) {
        excluded.push({ key, name: null, city, latitude: p.lat, longitude: p.lon, reason: 'unnamed', detail: `${t.leisure ?? t.building ?? 'feature'} with ${t.sport ? `sport=${t.sport}` : 'no sport tag'}: real, but nothing identifies it` });
        continue;
      }
      drafts.set(key, draftOf(e, city, p, places, day, []));
    }

    // Holders that got courts become facilities too (a park or school is one only because of its courts).
    for (const [hk, kids] of childrenOf) {
      const holder = holders.find((h) => keyOf(h) === hk)!;
      const ht = holder.tags ?? {};
      const p0 = pointOf(holder) ?? kids.map(pointOf).find(Boolean)!;
      const p = validCoordinate(p0.lat, p0.lon, city);
      if (!p || closedReason(ht)) continue;
      const existing = drafts.get(hk);
      if (existing) {
        existing.courts.push(...kids.map(courtOf));
        mergeSports(existing, kids);
      } else {
        seen.add(hk);
        drafts.set(hk, draftOf(holder, city, p, places, day, kids));
      }
    }
  }

  // Wikidata: confirm a record it links to (or names nearby), or add a venue OSM doesn't have.
  for (const d of drafts.values()) {
    const qid = linkedQid(d);
    if (!qid) continue;
    const wd = snapshot.wikidataLinked[qid];
    if (wd) confirm(d, wd, day, 'linked from the OSM record');
    else d.verificationNotes = d.verificationNotes.map((n) => (n === `wikidata=${qid}` ? `OSM links Wikidata ${qid}, which couldn't be read` : n));
  }
  for (const w of snapshot.wikidataNearby) {
    if (!w.coord || !w.city) continue;
    const p = validCoordinate(w.coord.lat, w.coord.lon, w.city);
    if (!p) continue;
    const match = [...drafts.values()].find((d) => d.sources.some((s) => s.id === w.qid)) ??
      [...drafts.values()].find((d) => d.city === w.city && distanceMetres(d._point, p) <= 1000 && nameSimilarity(d.name, w.label) >= 0.5);
    if (match) {
      confirm(match, w, day, 'found independently near the OSM record');
      continue;
    }
    if (w.osm) continue; // Wikidata points at an OSM element we already judged (closed, private or elsewhere)
    // Wikidata's class tree files some non-sports places under "sports venue" (a university, a museum): a venue known
    // only from Wikidata needs a kind that is itself a sports place.
    if (!(w.kinds ?? []).some((k) => SPORTS_KIND.test(k))) {
      excluded.push({ key: `wikidata:${w.qid}`, name: w.label, city: w.city, latitude: p.lat, longitude: p.lon, reason: 'not-a-sports-facility', detail: `Wikidata kind: ${(w.kinds ?? []).join(', ') || 'none'}` });
      continue;
    }
    const kinds = (w.kinds ?? []).join(', ');
    drafts.set(`wikidata:${w.qid}`, {
      key: `wikidata:${w.qid}`, name: w.label, nameUr: null, city: w.city, area: null, areaSource: null, address: null, latitude: p.lat, longitude: p.lon,
      sports: [], matchifySports: [], unrecognisedSportTags: [], facilityType: kinds || 'sports venue', indoor: null, surface: null, amenities: [], courts: [],
      phone: null, website: null, access: null, parentKey: null, verification: 'partially_verified',
      verificationNotes: ['only in Wikidata (not on OpenStreetMap): location from Wikidata; sports unknown'],
      mergedKeys: [], sources: [wikidataSource(w.qid, day)], discoveredOn: day, _point: p, _polygon: false, _tagCount: 0,
    });
  }

  // Near-duplicates: one place recorded twice (a point and an outline, or two spellings) within 250 m.
  const list = [...drafts.values()].sort((a, b) => Number(b._polygon) - Number(a._polygon) || b._tagCount - a._tagCount || a.key.localeCompare(b.key));
  const kept: Draft[] = [];
  for (const d of list) {
    const twin = kept.find((k) => {
      if (k.city !== d.city || isGenericName(d.name)) return false;
      const m = distanceMetres(k._point, d._point);
      const s = nameSimilarity(k.name, d.name);
      return (m <= 250 && s >= 0.75) || (m <= 100 && s >= 0.5); // "Bodionix Fitness" and "Bodionix Gym" at one spot
    });
    if (twin) {
      twin.mergedKeys.push(d.key, ...d.mergedKeys);
      twin.sources.push(...d.sources.filter((s) => !twin.sources.some((x) => x.id === s.id)));
      twin.courts.push(...d.courts);
      for (const s of d.sports) if (!twin.sports.includes(s)) twin.sports.push(s);
      twin.sports.sort();
      twin.matchifySports = matchifySportsOf(twin.sports);
      twin.phone ??= d.phone;
      twin.website ??= d.website;
      twin.address ??= d.address;
      twin.verificationNotes.push(`merged with ${d.key} (${Math.round(distanceMetres(twin._point, d._point))} m apart, same name)`);
      if (rank(d.verification) > rank(twin.verification)) twin.verification = d.verification;
      excluded.push({ key: d.key, name: d.name, city: d.city, latitude: d.latitude, longitude: d.longitude, reason: 'duplicate', detail: `same place as ${twin.key}` });
    } else kept.push(d);
  }

  // The same name twice in a city, too far apart to be sure it's one place (two campuses, or one mapped twice): flagged.
  for (const d of kept) {
    const namesake = kept.find((k) => k !== d && k.city === d.city && k.name.toLowerCase() === d.name.toLowerCase());
    if (namesake && !isGenericName(d.name)) d.verificationNotes.push(`same name as ${namesake.key} (${Math.round(distanceMetres(d._point, namesake._point))} m away): one place or two? check by hand`);
  }

  // A named sports facility inside another one (a stadium in a sports complex) keeps its own record, linked to it.
  for (const city of CITIES) {
    const holders = snapshot.cities[city].parents.filter((p) => p.tags?.name && ringsOf(p).length);
    for (const d of kept.filter((k) => k.city === city)) {
      const parent = holders.find((h) => `osm:${h.type}/${h.id}` !== d.key && kept.some((k) => k.key === `osm:${h.type}/${h.id}`) && contains(h, d._point));
      if (parent) d.parentKey = `osm:${parent.type}/${parent.id}`;
    }
  }

  const facilities = kept
    .map(({ _point: _p, _polygon: _g, _tagCount: _c, ...f }) => ({
      ...f,
      courts: f.courts.sort((a, b) => a.key.localeCompare(b.key)),
      // OpenStreetMap first, then Wikidata; the record's own element leads its source.
      sources: f.sources.sort((a, b) => a.source.localeCompare(b.source) || Number(b.id === f.key.replace(/^osm:/, '')) - Number(a.id === f.key.replace(/^osm:/, '')) || a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return {
    generatedAt,
    snapshotFetchedAt: snapshot.fetchedAt,
    attribution: 'Facility data © OpenStreetMap contributors, available under the Open Database License (ODbL); Wikidata (CC0).',
    facilities,
    excluded: excluded.sort((a, b) => a.reason.localeCompare(b.reason) || a.key.localeCompare(b.key)),
  };
}

const rank = (v: Verification) => (v === 'verified' ? 2 : v === 'partially_verified' ? 1 : 0);
const wikidataSource = (qid: string, day: string): Source => ({ source: 'Wikidata', id: qid, url: `https://www.wikidata.org/wiki/${qid}`, retrievedOn: day, licence: WIKIDATA_LICENCE });
function linkedQid(d: Draft): string | null {
  return d.verificationNotes.find((n) => n.startsWith('wikidata='))?.slice('wikidata='.length) ?? null;
}

/** A second, independent source places it within 1.5 km under a matching name: verified. */
function confirm(d: Draft, w: WikidataItem, day: string, how: string) {
  d.verificationNotes = d.verificationNotes.filter((n) => !n.startsWith('wikidata='));
  if (!d.sources.some((s) => s.id === w.qid)) d.sources.push(wikidataSource(w.qid, day));
  if (!w.coord) {
    d.verificationNotes.push(`Wikidata ${w.qid} (${how}) has no location to compare`);
    return;
  }
  const dist = distanceMetres(d._point, w.coord);
  const named = nameSimilarity(d.name, w.label) >= 0.5 || d.name.toLowerCase() === w.label.toLowerCase();
  if (d.verificationNotes.some((n) => n.startsWith(`confirmed by Wikidata ${w.qid} `))) return;
  if (dist <= 1500 && named && d.verification !== 'unverified') {
    d.verification = 'verified';
    d.verificationNotes.push(`confirmed by Wikidata ${w.qid} "${w.label}" (${how}, ${Math.round(dist)} m apart)`);
  } else if (!d.verificationNotes.some((n) => n.startsWith(`Wikidata ${w.qid} `))) {
    d.verificationNotes.push(`Wikidata ${w.qid} "${w.label}" (${how}) doesn't agree: ${Math.round(dist)} m apart${named ? '' : ', different name'}`);
  }
}

function mergeSports(d: Draft, kids: OsmElement[]) {
  for (const k of kids) {
    const s = sportsOf(k.tags ?? {});
    for (const x of s.sports) if (!d.sports.includes(x)) d.sports.push(x);
    for (const x of s.unrecognised) if (!d.unrecognisedSportTags.includes(x)) d.unrecognisedSportTags.push(x);
  }
  d.sports.sort();
  d.unrecognisedSportTags.sort();
  d.matchifySports = matchifySportsOf(d.sports);
}

function draftOf(e: OsmElement, city: City, p: LatLon, places: OsmElement[], day: string, kids: OsmElement[]): Draft {
  const t = e.tags ?? {};
  const { sports, unrecognised } = sportsOf(t);
  const name = t['name:en'] ?? t.name!;
  const where = areaOf(t, p, places);
  const notes: string[] = [];
  let verification: Verification = 'partially_verified';
  if (isGenericName(name)) {
    verification = 'unverified';
    notes.push(`"${name}" describes the place but doesn't identify it`);
  }
  const conflict = cityConflict(t, city);
  if (conflict) {
    verification = 'unverified';
    notes.push(conflict);
  }
  if (t.fixme || t.FIXME) {
    verification = 'unverified';
    notes.push(`OSM mappers flagged it: "${t.fixme ?? t.FIXME}"`);
  }
  if (where.note) notes.push(where.note);
  if (!isSportsFeature(t) && !kids.length) notes.push('not tagged as a sports feature');
  if (t.wikidata) notes.push(`wikidata=${t.wikidata}`);
  const d: Draft = {
    key: keyOf(e),
    name,
    nameUr: t['name:ur'] ?? (t['name:en'] && t.name !== t['name:en'] ? t.name! : null),
    city,
    area: where.area,
    areaSource: where.areaSource,
    address: addressOf(t),
    latitude: p.lat,
    longitude: p.lon,
    sports,
    matchifySports: matchifySportsOf(sports),
    unrecognisedSportTags: unrecognised,
    facilityType: facilityTypeOf(t, sports),
    indoor: indoorOf(t),
    surface: COURT_LEISURE.has(t.leisure ?? '') ? (t.surface ?? null) : null,
    amenities: amenitiesOf(t),
    courts: kids.map(courtOf),
    phone: t.phone ?? t['contact:phone'] ?? null,
    website: t.website ?? t['contact:website'] ?? t.url ?? null,
    access: t.access ?? null,
    parentKey: null,
    verification,
    verificationNotes: notes,
    mergedKeys: [],
    sources: [{ source: 'OpenStreetMap', id: `${e.type}/${e.id}`, url: osmUrl(e), retrievedOn: day, licence: OSM_LICENCE }],
    discoveredOn: day,
    _point: p,
    _polygon: e.type !== 'node',
    _tagCount: Object.keys(t).length,
  };
  if (kids.length) mergeSports(d, kids);
  return d;
}

// ------------------------------------------------------------------ map readiness
export type MarkerKind = 'discovered-verified' | 'discovered-partially-verified' | 'discovered-unverified';
/** GeoJSON points for a map layer. Registered Matchify venues come from the API and are drawn as their own kind. */
export function toGeoJson(dataset: Dataset) {
  return {
    type: 'FeatureCollection' as const,
    attribution: dataset.attribution,
    features: dataset.facilities.map((f) => ({
      type: 'Feature' as const,
      id: f.key,
      geometry: { type: 'Point' as const, coordinates: [f.longitude, f.latitude] },
      properties: {
        key: f.key,
        name: f.name,
        city: f.city,
        area: f.area,
        sports: f.sports,
        facilityType: f.facilityType,
        kind: `discovered-${f.verification.replace('_', '-')}` as MarkerKind,
        source: f.sources.map((s) => s.url),
      },
    })),
  };
}
