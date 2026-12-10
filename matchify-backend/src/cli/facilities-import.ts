/**
 * Imports data/facilities/islamabad-rawalpindi.json into the discovered_facilities table.
 *
 *   npm run facilities:import                 check the dataset and show what would change (writes nothing)
 *   npm run facilities:import -- --apply      write it (local database only)
 *
 * The table comes from db/proposals/014_discovered_facilities.sql, which needs approval before any shared database
 * gets it. This command refuses any database that isn't on this computer; --allow-remote overrides that, and is for
 * after that approval only. Running it again changes nothing unless the dataset changed.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool } from '../db.js';
import type { Dataset } from '../facilities/discovery.js';
import { importDataset, isLocalDatabase, problemsOf } from '../facilities/importer.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'facilities', 'islamabad-rawalpindi.json');

async function main() {
  const dataset = JSON.parse(readFileSync(FILE, 'utf8')) as Dataset;
  const bad = dataset.facilities.flatMap((f) => problemsOf(f).map((p) => `${f.key}: ${p}`));
  console.info(`${dataset.facilities.length} facilities in the dataset (snapshot ${dataset.snapshotFetchedAt.slice(0, 10)}); ${bad.length ? `${bad.length} problems:\n- ${bad.join('\n- ')}` : 'all valid'}`);
  if (!process.argv.includes('--apply')) {
    console.info('Nothing written (add --apply to import).');
    return;
  }
  if (!isLocalDatabase(config.DATABASE_URL) && !process.argv.includes('--allow-remote')) {
    throw new Error('DATABASE_URL is not a database on this computer. Imports to a shared or production database need approval first (then pass --allow-remote).');
  }
  const exists = (await pool.query<{ ok: boolean }>(`SELECT to_regclass('public.discovered_facilities') IS NOT NULL AS ok`)).rows[0]!.ok;
  if (!exists) throw new Error('The discovered_facilities table does not exist. It is proposed in db/proposals/014_discovered_facilities.sql and needs approval first.');
  const client = await pool.connect();
  try {
    const r = await importDataset(client, dataset);
    console.info(`inserted ${r.inserted}, updated ${r.updated}, unchanged ${r.unchanged}`);
    if (r.notInDataset.length) console.info(`no longer in the dataset (kept; check by hand): ${r.notInDataset.join(', ')}`);
    for (const m of r.possibleVenueMatches) console.info(`may be a registered venue: ${m.facilityName} (${m.facilityKey}) ~ ${m.groundName} (ground ${m.groundId}), ${m.metres} m apart`);
  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
