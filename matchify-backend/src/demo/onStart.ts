import { pool } from '../db.js';
import { log } from '../logger.js';
import { DEMO_EMAILS, runDemoSeed } from './seed.js';

/*
 * Demo data on a host without a shell (Render's free plan): set DEMO_PASSWORD (the demo accounts' password, chosen by
 * the operator, never printed) and DEMO_SEED (any short label, e.g. "1"). After start-up the server replaces any
 * earlier demo seed with a fresh one, once: it records the label in platform_settings and does nothing on later
 * restarts. Change the label (e.g. to "2") to seed again with fresh dates; remove DEMO_SEED to leave the data alone.
 * It runs in the background, after the server is listening, so the site stays up while it works.
 */

const KEY = 'demo_seed';
/** Two servers starting together (a deploy) never seed at the same time. */
const LOCK = 727_001;

export async function seedDemoOnStart(): Promise<void> {
  const label = process.env.DEMO_SEED?.trim();
  if (!label) return;
  const password = process.env.DEMO_PASSWORD ?? '';
  if (!password) {
    log.error('[demo] DEMO_SEED is set but DEMO_PASSWORD is not: no demo data was added.');
    return;
  }
  try {
    const { rows: done } = await pool.query<{ label: string }>(`SELECT value->>'label' AS label FROM platform_settings WHERE key = $1`, [KEY]);
    if (done[0]?.label === label) return; // already seeded with this label
    const started = Date.now();
    let skipped = false;
    const summary = await runDemoSeed(password, {
      before: async (db) => {
        // One server at a time, and only if no other server finished this label meanwhile.
        const { rows } = await db.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS ok', [LOCK]);
        const { rows: again } = await db.query<{ label: string }>(`SELECT value->>'label' AS label FROM platform_settings WHERE key = $1`, [KEY]);
        if (!rows[0]!.ok || again[0]?.label === label) {
          skipped = true;
          throw new Error('skip');
        }
      },
      after: async (db) => {
        await db.query(
          `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [KEY, JSON.stringify({ label, seededAt: new Date().toISOString() })],
        );
      },
    }).catch((error: Error) => {
      if (skipped) return null;
      throw error;
    });
    if (skipped || !summary) return;
    const counts = Object.entries(summary).map(([k, v]) => `${v} ${k}`).join(', ');
    log.info(`[demo] Demo data added in ${Math.round((Date.now() - started) / 1000)}s (${counts}). Accounts: ${DEMO_EMAILS.join(', ')}`);
  } catch (error) {
    // Nothing was changed (one transaction). The server keeps running.
    log.error(`[demo] Demo seed failed, nothing was changed: ${(error as Error).message}`);
  }
}
