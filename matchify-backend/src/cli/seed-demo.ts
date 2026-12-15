/**
 * Demo data for presentations (the data itself is in demo/seed.ts).
 *
 *   DEMO_PASSWORD='...' npm run seed:demo            add the demo data (replaces an earlier demo seed)
 *   npm run seed:demo -- --remove                    take the demo data out again
 *   (built version: node dist/cli/seed-demo.js)
 *
 * DEMO_PASSWORD (8+ characters, upper and lower case, a number) is the password of every demo account; it is never
 * printed. On Render, DEMO_SEED does the same at start-up without a local database connection (demo/onStart.ts).
 */
import { pool } from '../db.js';
import { DEMO_EMAILS, runDemoSeed } from '../demo/seed.js';

async function main() {
  const remove = process.argv.includes('--remove');
  const password = process.env.DEMO_PASSWORD ?? '';
  if (!remove && !password) throw new Error('Set DEMO_PASSWORD to the password the demo accounts should use.');
  const summary = await runDemoSeed(remove ? null : password);
  if (summary) {
    console.info('Demo data added:', Object.entries(summary).map(([k, v]) => `${v} ${k}`).join(', '));
    console.info(`Sign in with any of: ${DEMO_EMAILS.join(', ')}`);
  } else {
    console.info('Demo data removed.');
  }
}

main()
  .catch((error: Error) => {
    console.error('Demo seed failed (nothing was changed):', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
