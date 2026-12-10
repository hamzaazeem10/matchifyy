import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/*
 * npm run knowledge:check [-- --today=YYYY-MM-DD]
 *
 * Checks knowledge/platform.json: its format, that placeholders resolve, that no city, sports list or rating is
 * fixed in the text, that every quoted piece of code still exists, that live-data lookups exist, and that no section
 * was last verified more than 90 days ago. Reads files only: it never connects to the database.
 * Exit code 1 when anything needs fixing.
 *
 * It needs no database and no environment variables (so it runs in CI as is). The app's modules check their
 * configuration when they're loaded, so before loading any of them this sets an inert configuration of its own:
 * .env is not read, and the database address points nowhere. Nothing here runs a query.
 */

const INERT_ENV: Record<string, string> = {
  DOTENV_CONFIG_PATH: fileURLToPath(new URL('./.knowledge-check-no-env', import.meta.url)), // a file that doesn't exist
  DOTENV_CONFIG_QUIET: 'true',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://knowledge-check@127.0.0.1:1/none',
  DATABASE_SSL: 'false',
  JWT_SECRET: 'knowledge-check-only-not-a-secret-0000000000',
  MAIL_MODE: 'disabled',
  AI_JOBS: 'off',
  AI_PROVIDER: 'none',
  AI_SERVICE_URL: '',
};
Object.assign(process.env, INERT_ENV);
delete process.env.DATABASE_CA_CERT;

const retrieval = await import('../assistant/retrieval.js');
const { MAX_AGE_DAYS, validateKnowledge, verifyLiveData, verifySources } = await import('../assistant/knowledgeBase.js');
const { KNOWLEDGE_FILE, knowledgeValues, pakistanToday } = await import('../assistant/knowledgeStore.js');
type Problem = import('../assistant/knowledgeBase.js').Problem;

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const todayArg = process.argv.find((a) => a.startsWith('--today='))?.slice('--today='.length);
const today = todayArg && /^\d{4}-\d{2}-\d{2}$/.test(todayArg) ? todayArg : pakistanToday();

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(KNOWLEDGE_FILE, 'utf8'));
} catch (error) {
  console.error(`✗ Can't read ${KNOWLEDGE_FILE}: ${(error as Error).message}`);
  process.exit(1);
}

const { file, sections, problems } = validateKnowledge(raw, knowledgeValues(), today);
const all: Problem[] = [...problems];
if (file) {
  all.push(...verifySources(file, REPO_ROOT));
  const lookups = Object.entries(retrieval).filter(([, v]) => typeof v === 'function').map(([k]) => k);
  all.push(...verifyLiveData(file, lookups));
}

console.log(`Knowledge file: knowledge/platform.json${file ? ` (version ${file.version})` : ''}, checked on ${today}\n`);
if (sections.length) {
  const w = Math.max(...sections.map((s) => s.id.length));
  for (const s of sections) {
    const flags = [s.stale ? 'STALE' : '', s.unverified.length ? `${s.unverified.length} unverified` : ''].filter(Boolean).join(', ');
    console.log(`  ${s.id.padEnd(w)}  ${s.status.padEnd(11)}  verified ${s.verifiedOn}${flags ? `  (${flags})` : ''}`);
  }
  const count = (st: string) => sections.filter((s) => s.status === st).length;
  console.log(`\n  ${sections.length} sections: ${count('implemented')} implemented, ${count('partial')} partial, ${count('planned')} planned, ${count('unavailable')} unavailable`);
}

// A stale section fails the check: it must be verified against the code again within MAX_AGE_DAYS.
const failing = all.filter((p) => p.level === 'error' || p.message.includes(`over ${MAX_AGE_DAYS}`));
for (const p of all) console.log(`${p.level === 'error' ? '✗' : '!'} ${p.section ? `[${p.section}] ` : ''}${p.message}`);
if (failing.length) {
  console.error(`\n✗ ${failing.length} problem${failing.length === 1 ? '' : 's'} to fix.`);
  process.exit(1);
}
console.log('\n✓ Knowledge file is valid, every source still matches the code, and nothing is older than 90 days.');
process.exit(0);
