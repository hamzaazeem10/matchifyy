/*
 * Where the API reads discovered facilities from. The discovered_facilities table (db/proposals/014) once a database
 * has it and the dataset has been imported; until then the committed dataset file (data/facilities/), so the read-only
 * API works with no schema change. Both give the same records; the filters run the same way on either.
 *
 * The only link to a registered Matchify venue is the table's ground_id, set deliberately by a person, never by an
 * import. A registered venue near a discovered place with a similar name is only a suggestion, worked out per request.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, type Queryable } from '../db.js';
import type { Court, Dataset, Facility, Source, Verification } from './discovery.js';

export const DATASET_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'facilities', 'islamabad-rawalpindi.json');
export const ATTRIBUTION = 'Facility data © OpenStreetMap contributors (ODbL); Wikidata (CC0).';

export interface StoredFacility extends Facility {
  /** A registered Matchify venue a person has confirmed is this place (table only). */
  groundId: string | null;
}
export interface Loaded {
  facilities: StoredFacility[];
  source: 'database' | 'dataset-file' | 'none';
  /** When the sources were read (the snapshot behind the dataset). */
  dataAsOf: string | null;
}

interface Row {
  facility_key: string;
  name: string;
  name_ur: string | null;
  city: Facility['city'];
  area: string | null;
  area_source: Facility['areaSource'];
  address: string | null;
  latitude: string | number;
  longitude: string | number;
  sports: string[];
  matchify_sports: string[];
  facility_type: string;
  indoor: boolean | null;
  surface: string | null;
  amenities: Facility['amenities'];
  courts: Court[];
  phone: string | null;
  website: string | null;
  access: string | null;
  parent_key: string | null;
  verification: Verification;
  verification_notes: string[];
  merged_keys: string[];
  sources: Source[];
  discovered_on: string;
  ground_id: string | null;
}

const fromRow = (r: Row): StoredFacility => ({
  key: r.facility_key,
  name: r.name,
  nameUr: r.name_ur,
  city: r.city,
  area: r.area,
  areaSource: r.area_source,
  address: r.address,
  latitude: Number(r.latitude),
  longitude: Number(r.longitude),
  sports: r.sports,
  matchifySports: r.matchify_sports,
  unrecognisedSportTags: [],
  facilityType: r.facility_type,
  indoor: r.indoor,
  surface: r.surface,
  amenities: r.amenities,
  courts: r.courts,
  phone: r.phone,
  website: r.website,
  access: r.access,
  parentKey: r.parent_key,
  verification: r.verification,
  verificationNotes: r.verification_notes,
  mergedKeys: r.merged_keys,
  sources: r.sources,
  discoveredOn: String(r.discovered_on).slice(0, 10),
  groundId: r.ground_id === null ? null : String(r.ground_id),
});

async function load(db: Queryable): Promise<Loaded> {
  const table = (await db.query<{ ok: boolean }>(`SELECT to_regclass('public.discovered_facilities') IS NOT NULL AS ok`)).rows[0]?.ok;
  if (table) {
    const { rows } = await db.query<Row>('SELECT * FROM discovered_facilities');
    if (rows.length) {
      const asOf = rows.flatMap((r) => r.sources.map((s) => s.retrievedOn)).sort().at(-1) ?? null;
      return { facilities: rows.map(fromRow), source: 'database', dataAsOf: asOf };
    }
  }
  if (!existsSync(DATASET_FILE)) return { facilities: [], source: 'none', dataAsOf: null };
  const dataset = JSON.parse(readFileSync(DATASET_FILE, 'utf8')) as Dataset;
  return { facilities: dataset.facilities.map((f) => ({ ...f, groundId: null })), source: 'dataset-file', dataAsOf: dataset.snapshotFetchedAt };
}

const CACHE_MS = 60_000;
let cached: { at: number; value: Promise<Loaded> } | null = null;

/** The facilities, read at most once a minute (the data changes only when someone imports or links a venue). */
export function discoveredFacilities(db: Queryable = pool, now = Date.now()): Promise<Loaded> {
  if (!cached || now - cached.at > CACHE_MS) {
    const value = load(db).catch((error) => {
      cached = null; // don't keep a failure
      throw error;
    });
    cached = { at: now, value };
  }
  return cached.value;
}

/** For tests and after an import: read again on the next request. */
export function forgetDiscoveredFacilities() {
  cached = null;
}

/** "osm:way/123" <-> "osm-way-123" (a URL-safe id); "wikidata:Q42" <-> "wikidata-Q42". */
export const idOf = (key: string) => key.replace(':', '-').replace('/', '-');
export function keyOf(id: string): string | null {
  const osm = /^osm-(node|way|relation)-(\d{1,19})$/.exec(id);
  if (osm) return `osm:${osm[1]}/${osm[2]}`;
  const wd = /^wikidata-(Q\d{1,12})$/.exec(id);
  return wd ? `wikidata:${wd[1]}` : null;
}
