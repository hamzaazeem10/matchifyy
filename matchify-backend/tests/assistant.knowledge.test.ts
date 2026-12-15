import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as retrieval from '../src/assistant/retrieval.js';
import { knowledgeText, retrieveKnowledge } from '../src/assistant/knowledge.js';
import { LAUNCH_MARKET, validateKnowledge, verifyLiveData, verifySources, type KnowledgeFile } from '../src/assistant/knowledgeBase.js';
import { KNOWLEDGE_FILE, KnowledgeStore, knowledgeValues } from '../src/assistant/knowledgeStore.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

/*
 * The assistant's knowledge base (knowledge/platform.json): the real file passes every check, the checks catch
 * outdated or unverifiable statements, and the store reloads edits safely. No database writes except test accounts
 * for the admin endpoints (local test database).
 */

afterAll(() => pool.end());

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const real = () => JSON.parse(readFileSync(KNOWLEDGE_FILE, 'utf8')) as KnowledgeFile;
/** "Today" for the checks: the newest verifiedOn in the file (no section may be dated after it). */
const VERIFIED = '2026-12-15';
const errors = (raw: unknown, today = VERIFIED) => validateKnowledge(raw, knowledgeValues(), today).problems.filter((p) => p.level === 'error');

/** The real file with one section changed. */
function withSection(id: string, change: Record<string, unknown>) {
  const f = real();
  return { ...f, sections: f.sections.map((s) => (s.id === id ? { ...s, ...change } : s)) };
}

describe('the real knowledge file', () => {
  it('passes every check: format, placeholders, live-data rules, sources and lookups', () => {
    const { file, sections, problems } = validateKnowledge(real(), knowledgeValues(), VERIFIED);
    expect(problems).toEqual([]);
    expect(verifySources(file!, REPO_ROOT)).toEqual([]);
    const lookups = Object.entries(retrieval).filter(([, v]) => typeof v === 'function').map(([k]) => k);
    expect(verifyLiveData(file!, lookups)).toEqual([]);
    expect(sections.every((s) => !/\{\{|\}\}/.test(s.promptText))).toBe(true);
  });

  it('records each feature’s verified status (changing one must be deliberate)', () => {
    const status = Object.fromEntries(real().sections.map((s) => [s.id, s.status]));
    expect(status).toEqual({
      overview: 'implemented',
      launch_market: 'planned',
      discover_booking: 'implemented',
      payments: 'implemented',
      cancel_refund: 'implemented',
      wallet: 'unavailable',
      reliability: 'implemented',
      matches_teams: 'implemented',
      tournaments: 'implemented',
      reviews_notifications: 'implemented',
      account: 'implemented',
      owner: 'implemented',
      owner_slots_pricing: 'implemented',
      owner_staff_reports: 'implemented',
      ai_overview: 'partial',
      ai_recommend_suggest: 'partial',
      ai_matching: 'implemented',
      ai_noshow_demand: 'partial',
      ai_injury: 'implemented',
      ai_rivals: 'implemented',
      assistant: 'partial',
      assistant_support: 'implemented',
      not_available: 'unavailable',
    });
  });

  it('keeps the launch market apart from where venues actually are', () => {
    const launch = real().sections.find((s) => s.id === 'launch_market')!;
    expect(launch.text).toContain(LAUNCH_MARKET);
    expect(launch.text).toMatch(/read from the live database/);
    expect(real().liveData.map((d) => d.lookup)).toEqual(expect.arrayContaining(['catalogue', 'findGrounds', 'groundPrices', 'availability']));
  });

  it('fills numbers in from the code’s own constants', () => {
    const v = knowledgeValues();
    expect(v).toMatchObject({ 'settings.freeCancellationHours': 24, 'settings.advanceBookingDays': 30, 'limits.lowReliability': 40, 'limits.teamMaxMembers': 20, 'ai.reminderPercent': 50, 'ai.matchWeightSkill': 30 });
    expect(knowledgeText('cancel_refund')).toContain('(24 hours unless the venue sets another limit');
    expect(knowledgeText('ai_matching')).toContain('location 25% (within 5 km is best), skill level 30%');
    expect(knowledgeText('no_such_section')).toBeNull();
  });

  it('labels partial and unavailable features, and passes on what couldn’t be verified', () => {
    const [refunds] = retrieveKnowledge('how do refunds work if I cancel');
    expect(refunds!.id).toBe('cancel_refund');
    expect(refunds!.text).toMatch(/Not confirmed \(say you can't verify this\): How long a venue takes/);
    expect(retrieveKnowledge('can I top up my wallet').find((s) => s.id === 'wallet')!.text).toMatch(/^Not available: .*no longer has a wallet/);
    expect(retrieveKnowledge('can I pay by card or jazzcash').map((s) => s.id)).toContain('not_available');
    // Amenities exist (migration 013) and are per venue: never "not available", never "every venue has them".
    const amenities = retrieveKnowledge('does the venue have parking and other amenities');
    expect(amenities[0]!.id).toBe('discover_booking');
    expect(amenities.map((s) => s.id)).not.toContain('not_available');
    expect(amenities[0]!.text).toMatch(/not every venue has every amenity/);
    expect(knowledgeText('not_available')).not.toMatch(/amenit|parking/i);
    expect(retrieveKnowledge('xyz').map((s) => s.id)).toEqual(['overview']);
    expect(knowledgeText('ai_noshow_demand')).toMatch(/^Partly available: .*synthetic data/);
  });
});

describe('the checks catch outdated or unverifiable statements', () => {
  it('a city named outside the launch-market section', () => {
    expect(errors(withSection('overview', { text: 'Matchify has venues in Karachi and other places, easy to book.' }))[0]!.message).toMatch(/Names a city \(karachi\)/);
  });

  it('a fixed sports list', () => {
    expect(errors(withSection('discover_booking', { text: 'Book futsal, padel or table tennis courts on Matchify in a few taps.' }))[0]!.message).toMatch(/Lists sports \(futsal, padel, table tennis\)/);
  });

  it('a rating claim', () => {
    expect(errors(withSection('reviews_notifications', { text: 'Our best-rated venues are shown first on Discover, always.' }))[0]!.message).toMatch(/Claims a rating/);
  });

  it('a price or amount the code doesn’t set', () => {
    expect(errors(withSection('wallet', { text: 'Top up between PKR 100 and PKR 99,000 at a time in the wallet.' })).map((e) => e.message)).toEqual(["Amount PKR 99,000 isn't backed by any of the section's code sources."]);
  });

  it('an unknown or unresolved placeholder', () => {
    expect(errors(withSection('cancel_refund', { text: 'Cancel up to {{settings.noSuchThing}} hours before the session starts.' }))[0]!.message).toBe('Unknown placeholder {{settings.noSuchThing}}.');
  });

  it('a verification date older than 90 days (warning; the check command fails on it) or in the future', () => {
    const later = validateKnowledge(real(), knowledgeValues(), '2027-03-09').problems; // 91 days after 2026-12-08
    expect(later).toHaveLength(real().sections.filter((s) => s.verifiedOn === '2026-12-08').length);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((p) => p.level === 'warning' && /91 days ago \(over 90\)/.test(p.message))).toBe(true);
    expect(validateKnowledge(real(), knowledgeValues(), '2027-03-08').problems).toEqual([]); // exactly 90: still fine
    expect(errors(withSection('account', { verifiedOn: '2027-01-01' }))[0]!.message).toMatch(/is in the future/);
  });

  it('broken, missing or outside-the-repository sources', () => {
    const check = (sources: unknown[]) => verifySources(validateKnowledge(withSection('tournaments', { sources }), knowledgeValues(), VERIFIED).file!, REPO_ROOT).map((p) => p.message);
    expect(check([{ path: 'matchify-backend/src/tournaments/fixtures.ts', contains: 'League table: 5 points for a win' }])).toEqual([
      'Source matchify-backend/src/tournaments/fixtures.ts no longer contains: League table: 5 points for a win',
    ]);
    expect(check([{ path: 'matchify-backend/src/nowhere.ts', contains: 'x' }])).toEqual(["Source file matchify-backend/src/nowhere.ts doesn't exist."]);
    expect(check([{ path: '../outside.txt', contains: 'x' }])).toEqual(['Source ../outside.txt is outside the repository.']);
    expect(errors(withSection('tournaments', { sources: [{ decision: 'Somebody decided this once.' }] }))[0]!.message).toMatch(/needs at least one code source/);
  });

  it('a wrong launch-market wording, a missing section, a duplicate, an unknown status or lookup', () => {
    expect(errors(withSection('launch_market', { text: 'Matchify is planned for Lahore, Pakistan, as its first city.' })).map((e) => e.message)).toEqual([
      `Must say exactly: "${LAUNCH_MARKET}".`,
    ]);
    const f = real();
    expect(errors({ ...f, sections: f.sections.filter((s) => s.id !== 'cancel_refund') })[0]!.message).toBe('Missing required section "cancel_refund".');
    expect(errors({ ...f, sections: [...f.sections, f.sections[0]] })[0]!.message).toBe('Duplicate section id.');
    expect(errors(withSection('wallet', { status: 'done' }))[0]!.message).toMatch(/^sections\.\d+\.status/);
    expect(verifyLiveData({ ...f, liveData: [{ topic: 'Weather', lookup: 'weatherNow' }] }, ['clock'])[0]!.message).toMatch(/unknown lookup "weatherNow"/);
  });
});

describe('loading and reloading', () => {
  let dir: string;
  let path: string;
  let now = 0;
  const logs: string[] = [];
  const store = () => new KnowledgeStore(path, knowledgeValues, { now: () => now, log: (m) => logs.push(m) });
  const edit = (change: (f: KnowledgeFile) => unknown, mtime: number) => {
    writeFileSync(path, JSON.stringify(change(real()), null, 2));
    // A distinct modification time for each edit, as a real save would give.
    const t = new Date(mtime);
    utimesSync(path, t, t);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'matchify-knowledge-'));
    path = join(dir, 'platform.json');
    copyFileSync(KNOWLEDGE_FILE, path);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('picks up an edit within 30 seconds, and at once on reload', () => {
    now = Date.parse(`${VERIFIED}T10:00:00Z`);
    const s = store();
    expect(s.section('overview')!.text).toMatch(/^Matchify is a web platform/);

    edit((f) => ({ ...f, version: 'v2', sections: f.sections.map((x) => (x.id === 'overview' ? { ...x, text: 'Matchify helps people book sports courts and find players.' } : x)) }), 1_000_000);
    now += 10_000;
    expect(s.section('overview')!.text).toMatch(/^Matchify is a web platform/); // not checked again yet
    now += 25_000;
    expect(s.section('overview')!.text).toBe('Matchify helps people book sports courts and find players.');
    expect(s.status()).toMatchObject({ ok: true, version: 'v2', usingPreviousVersion: false, problems: [] });

    edit((f) => ({ ...f, version: 'v3' }), 2_000_000);
    expect(s.reload().version).toBe('v3');
  });

  it('refuses a broken edit and keeps the last good version', () => {
    const s = store();
    expect(s.status().version).toBe('v3');
    edit((f) => ({ ...f, version: 'v4', sections: f.sections.map((x) => (x.id === 'overview' ? { ...x, text: 'Venues in Lahore and Karachi, book them now on Matchify.' } : x)) }), 3_000_000);
    const status = s.reload();
    expect(status).toMatchObject({ ok: true, version: 'v3', usingPreviousVersion: true });
    expect(status.problems[0]!.message).toMatch(/Names a city/);
    expect(s.section('overview')!.text).toMatch(/^Matchify is a web platform/); // v3's text, not the refused one
    expect(s.section('overview')!.text).not.toMatch(/Lahore|Karachi/);
    expect(logs.at(-1)).toMatch(/knowledge file refused, keeping the previous version/);

    writeFileSync(path, '{ not json');
    expect(s.reload().problems[0]!.message).toMatch(/isn't valid JSON/);
    expect(s.status().version).toBe('v3');
  });

  it('with no usable file at all, there is no knowledge rather than made-up knowledge', () => {
    const s = new KnowledgeStore(join(dir, 'missing.json'), knowledgeValues, { log: () => {} });
    expect(s.sections()).toEqual([]);
    expect(s.status()).toMatchObject({ ok: false, version: null, sections: [] });
    expect(s.status().problems[0]!.message).toMatch(/not found/);
  });
});

describe('admin endpoints', () => {
  type Session = Awaited<ReturnType<typeof register>>;
  let admin: Session;
  let player: Session;
  const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

  beforeAll(async () => {
    [admin, player] = await Promise.all([register(uniqueUser()), register(uniqueUser())]);
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  });

  it('only admins see the knowledge status or reload it', async () => {
    expect((await request(app).get('/api/ai/knowledge')).status).toBe(401);
    expect((await request(app).get('/api/ai/knowledge').set(as(player))).status).toBe(403);
    expect((await request(app).post('/api/ai/knowledge/reload').set(as(player))).status).toBe(403);

    const res = await request(app).get('/api/ai/knowledge').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, version: real().version, usingPreviousVersion: false });
    expect(res.body.sections.find((s: { id: string }) => s.id === 'wallet')).toMatchObject({ status: 'unavailable', unverified: 1 });

    const reload = await request(app).post('/api/ai/knowledge/reload').set(as(admin));
    expect(reload.status).toBe(200);
    expect(reload.body.ok).toBe(true);
  });

  it('the AI status page reports the knowledge base', async () => {
    const res = await request(app).get('/api/ai/status').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.knowledge).toMatchObject({
      ok: true,
      version: real().version,
      sections: 23,
      byStatus: { implemented: 16, partial: 4, planned: 1, unavailable: 2 },
      usingPreviousVersion: false,
    });
  });
});

describe('npm run knowledge:check', () => {
  const run = (args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      execFile(process.execPath, ['--import', 'tsx', 'src/cli/knowledge-check.ts', ...args], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env }, (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout + stderr }),
      );
    });

  it('passes on the real file, and fails once sections are over 90 days old', async () => {
    const ok = await run([`--today=${VERIFIED}`]);
    expect(ok.out).toContain('✓ Knowledge file is valid');
    expect(ok.code).toBe(0);
    const stale = await run(['--today=2027-06-01']);
    expect(stale.code).toBe(1);
    expect(stale.out).toMatch(/\[wallet\] Last verified 168 days ago \(over 90\)/);
  }, 60_000);
});
