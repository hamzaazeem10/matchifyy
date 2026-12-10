/*
 * Puts a discovered-facilities dataset into the discovered_facilities table (db/proposals/014). Idempotent: one row
 * per facility_key, updated only when the data changed, so running it again changes nothing. It never touches
 * grounds, courts or slots, never sets ground_id (the link to a registered venue), and never deletes: a facility
 * that's gone from the source is reported for a person to check.
 */
import type { PoolClient } from 'pg';
import { AMENITIES } from '../venues/amenities.js';
import { CITIES, MATCHIFY_SPORTS, validCoordinate, type Dataset, type Facility } from './discovery.js';

const KEY = /^(osm:(node|way|relation)\/\d+|wikidata:Q\d+)$/;
const KNOWN_AMENITIES = new Set<string>(AMENITIES);
const KNOWN_SPORT_IDS = new Set(Object.values(MATCHIFY_SPORTS));

/** Everything wrong with a facility record; empty when it can be imported. */
export function problemsOf(f: Facility): string[] {
  const p: string[] = [];
  if (!KEY.test(f.key ?? '')) p.push(`bad key "${f.key}"`);
  if (!f.name?.trim()) p.push('no name');
  if (!CITIES.includes(f.city)) p.push(`city "${f.city}" is not Islamabad or Rawalpindi`);
  else if (!validCoordinate(f.latitude, f.longitude, f.city)) p.push(`(${f.latitude}, ${f.longitude}) is not a valid point in ${f.city}`);
  if (!Array.isArray(f.sources) || !f.sources.length || f.sources.some((s) => !s.url || !s.source || !s.retrievedOn)) p.push('no source, or a source without its link and date');
  for (const a of f.amenities ?? []) if (!KNOWN_AMENITIES.has(a)) p.push(`unknown amenity "${a}"`);
  for (const s of f.matchifySports ?? []) if (!KNOWN_SPORT_IDS.has(s)) p.push(`unknown Matchify sport "${s}"`);
  if (!['verified', 'partially_verified', 'unverified'].includes(f.verification)) p.push(`bad verification "${f.verification}"`);
  // Things a discovered place must never carry: they belong to an owner's listing.
  for (const k of ['price', 'prices', 'pricePerHour', 'rating', 'ratings', 'slots', 'ownerId', 'groundId', 'approvalStatus'])
    if (Object.hasOwn(f, k)) p.push(`must not carry "${k}"`);
  return p;
}

export interface ImportResult {
  inserted: number;
  updated: number;
  unchanged: number;
  /** In the table but no longer in the dataset (maybe closed or removed from the map): kept, for a person to check. */
  notInDataset: string[];
  /** Registered Matchify venues that may be the same place: for a person to link, never linked here. */
  possibleVenueMatches: { facilityKey: string; facilityName: string; groundId: string; groundName: string; metres: number }[];
}

const COLUMNS = [
  'name', 'name_ur', 'city', 'area', 'area_source', 'address', 'latitude', 'longitude', 'sports', 'matchify_sports', 'facility_type',
  'indoor', 'surface', 'amenities', 'courts', 'phone', 'website', 'access', 'parent_key', 'verification', 'verification_notes',
  'merged_keys', 'sources', 'discovered_on',
] as const;

function row(f: Facility): unknown[] {
  return [
    f.key, f.name, f.nameUr, f.city, f.area, f.areaSource, f.address, f.latitude, f.longitude, f.sports, f.matchifySports, f.facilityType,
    f.indoor, f.surface, f.amenities, JSON.stringify(f.courts), f.phone, f.website, f.access, f.parentKey, f.verification, f.verificationNotes,
    f.mergedKeys, JSON.stringify(f.sources), f.discoveredOn,
  ];
}

/** Checks the whole dataset first (nothing is written if any record is wrong), then upserts it in one transaction. */
export async function importDataset(client: PoolClient, dataset: Dataset): Promise<ImportResult> {
  const keys = new Set<string>();
  const problems: string[] = [];
  for (const f of dataset.facilities) {
    if (keys.has(f.key)) problems.push(`${f.key}: appears twice`);
    keys.add(f.key);
    for (const p of problemsOf(f)) problems.push(`${f.key}: ${p}`);
  }
  for (const f of dataset.facilities) if (f.parentKey && !keys.has(f.parentKey)) problems.push(`${f.key}: parent ${f.parentKey} is not in the dataset`);
  if (problems.length) throw new Error(`The dataset can't be imported:\n- ${problems.slice(0, 20).join('\n- ')}${problems.length > 20 ? `\n- …and ${problems.length - 20} more` : ''}`);

  const placeholders = (n: number) => Array.from({ length: n }, (_, i) => `$${i + 1}`).join(', ');
  const sql = `
    INSERT INTO discovered_facilities (facility_key, ${COLUMNS.join(', ')})
    VALUES (${placeholders(COLUMNS.length + 1)})
    ON CONFLICT (facility_key) DO UPDATE SET ${COLUMNS.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, updated_at = now()
    WHERE (${COLUMNS.map((c) => `discovered_facilities.${c}`).join(', ')}) IS DISTINCT FROM (${COLUMNS.map((c) => `EXCLUDED.${c}`).join(', ')})
    RETURNING (xmax = 0) AS inserted`;

  const result: ImportResult = { inserted: 0, updated: 0, unchanged: 0, notInDataset: [], possibleVenueMatches: [] };
  await client.query('BEGIN');
  try {
    for (const f of dataset.facilities) {
      const { rows } = await client.query<{ inserted: boolean }>(sql, row(f));
      if (!rows.length) result.unchanged += 1;
      else if (rows[0]!.inserted) result.inserted += 1;
      else result.updated += 1;
    }
    result.notInDataset = (await client.query<{ facility_key: string }>('SELECT facility_key FROM discovered_facilities WHERE NOT (facility_key = ANY($1)) ORDER BY 1', [[...keys]])).rows.map((r) => r.facility_key);
    result.possibleVenueMatches = (
      await client.query<{ facility_key: string; facility_name: string; ground_id: string; ground_name: string; metres: number }>(
        `SELECT d.facility_key, d.name AS facility_name, g.ground_id::text, g.ground_name,
                round(111320 * sqrt(power(g.latitude - d.latitude, 2) + power((g.longitude - d.longitude) * cos(radians(d.latitude)), 2)))::int AS metres
           FROM discovered_facilities d JOIN grounds g ON abs(g.latitude - d.latitude) < 0.004 AND abs(g.longitude - d.longitude) < 0.004
          WHERE d.ground_id IS NULL ORDER BY metres`,
      )
    ).rows.map((r) => ({ facilityKey: r.facility_key, facilityName: r.facility_name, groundId: r.ground_id, groundName: r.ground_name, metres: r.metres }));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
  return result;
}

/** Imports go to a local database unless someone deliberately says otherwise (production needs the owner's approval). */
export function isLocalDatabase(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return ['localhost', '127.0.0.1', '::1'].includes(host);
  } catch {
    return false;
  }
}
