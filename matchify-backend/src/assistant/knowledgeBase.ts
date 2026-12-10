import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { z } from 'zod';

/*
 * The assistant's static knowledge (knowledge/platform.json): its format, and the checks that keep it honest.
 *
 *   - Every section says whether the feature is implemented, partial, planned or unavailable, when it was last checked
 *     against the code, and which code backs it (a file and an exact piece of text that must still be in it).
 *   - Numbers that live in the code are written as {{placeholders}} and filled in from the code's own constants.
 *   - Things that change with data (which cities have venues, which sports are offered, prices, ratings) must not be
 *     written here at all: they are read from the database when asked (assistant/retrieval.ts).
 *
 * This file has no database or app imports, so the checker can run anywhere.
 */

export const STATUSES = ['implemented', 'partial', 'planned', 'unavailable'] as const;
export type FeatureStatus = (typeof STATUSES)[number];

/** Older than this, a section counts as stale and must be re-checked against the code. */
export const MAX_AGE_DAYS = 90;
export const LAUNCH_MARKET = 'Matchify is planned for Islamabad and Rawalpindi, Pakistan';
/** Sections other code depends on by id. */
export const REQUIRED_SECTIONS = ['overview', 'launch_market', 'cancel_refund', 'ai_matching', 'ai_noshow_demand', 'ai_recommend_suggest'];

const source = z.union([
  z.object({ path: z.string().min(1), contains: z.string().min(1) }).strict(),
  z.object({ decision: z.string().min(10) }).strict(),
]);

const section = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*$/, 'Use lower-case letters, digits and _.'),
    title: z.string().min(1),
    /** "business": a decision (like the launch market), not a description of code. */
    kind: z.enum(['feature', 'business']).default('feature'),
    status: z.enum(STATUSES),
    verifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
    tags: z.array(z.string().regex(/^[a-z0-9-]+$/, 'Tags are lower-case words.')).min(1),
    text: z.string().min(20).max(1500),
    /** Statements that couldn't be checked: the assistant must say it can't confirm them. */
    unverified: z.array(z.string().min(5)).default([]),
    sources: z.array(source).min(1),
  })
  .strict();

export const knowledgeFile = z
  .object({
    version: z.string().min(1),
    about: z.string().optional(),
    liveData: z.array(z.object({ topic: z.string().min(1), lookup: z.string().min(1) }).strict()).default([]),
    sections: z.array(section).min(1),
  })
  .strict();

export type KnowledgeFile = z.infer<typeof knowledgeFile>;
export type KnowledgeSection = z.infer<typeof section>;

export interface Problem {
  level: 'error' | 'warning';
  section?: string;
  message: string;
}

/** A section ready to use: placeholders filled in. */
export interface RenderedSection {
  id: string;
  title: string;
  status: FeatureStatus;
  verifiedOn: string;
  tags: string[];
  /** The plain statement, placeholders filled in. */
  text: string;
  unverified: string[];
  /** What the language model is given: the statement with its status and anything unconfirmed spelled out. */
  promptText: string;
  stale: boolean;
}

export type KnowledgeValues = Record<string, string | number | boolean>;

// Things that change with the data, and so must never be fixed in the knowledge text.
const CITIES = ['islamabad', 'rawalpindi', 'karachi', 'lahore', 'faisalabad', 'multan', 'peshawar', 'quetta', 'sialkot', 'hyderabad', 'gujranwala', 'abbottabad', 'murree'];
const SPORTS = ['futsal', 'football', 'cricket', 'padel', 'badminton', 'basketball', 'tennis', 'table tennis', 'squash', 'volleyball', 'hockey', 'snooker'];
const RATING_CLAIMS = /\b(best|top|highest|most)[- ]rated\b|\b\d(\.\d)?\s*(stars?|★)\s*(average|rating)\b/i;
const MONEY = /\b(?:PKR|Rs\.?)\s*([\d,]+)/gi;

const STATUS_LABEL: Record<FeatureStatus, string> = {
  implemented: '',
  partial: 'Partly available: ',
  planned: 'Planned, not available yet: ',
  unavailable: 'Not available: ',
};

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

function fill(text: string, values: KnowledgeValues, where: string, problems: Problem[]): string {
  const out = text.replace(PLACEHOLDER, (whole, key: string) => {
    if (!(key in values)) {
      problems.push({ level: 'error', section: where, message: `Unknown placeholder {{${key}}}.` });
      return whole;
    }
    return String(values[key]);
  });
  if (/\{\{|\}\}/.test(out) && !problems.some((p) => p.section === where && p.message.startsWith('Unknown placeholder'))) {
    problems.push({ level: 'error', section: where, message: 'Unresolved placeholder braces left in the text.' });
  }
  return out;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * Checks a parsed knowledge file and fills in its placeholders. Errors make the file unusable; warnings (a stale
 * section) leave it usable but need attention. `today` is Matchify's date (Pakistan time), YYYY-MM-DD.
 */
export function validateKnowledge(raw: unknown, values: KnowledgeValues, today: string): { file: KnowledgeFile | null; sections: RenderedSection[]; problems: Problem[] } {
  const parsed = knowledgeFile.safeParse(raw);
  if (!parsed.success) {
    return {
      file: null,
      sections: [],
      problems: parsed.error.issues.map((i) => ({ level: 'error' as const, message: `${i.path.join('.') || 'file'}: ${i.message}` })),
    };
  }
  const file = parsed.data;
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const sections: RenderedSection[] = [];

  for (const s of file.sections) {
    const err = (message: string) => problems.push({ level: 'error', section: s.id, message });
    if (seen.has(s.id)) err('Duplicate section id.');
    seen.add(s.id);

    const text = fill(s.text, values, s.id, problems);
    const unverified = s.unverified.map((u) => fill(u, values, s.id, problems));
    const lower = text.toLowerCase();

    // Dates.
    if (Number.isNaN(Date.parse(`${s.verifiedOn}T00:00:00Z`))) err(`verifiedOn ${s.verifiedOn} is not a real date.`);
    const age = daysBetween(s.verifiedOn, today);
    if (age < 0) err(`verifiedOn ${s.verifiedOn} is in the future.`);
    const stale = age > MAX_AGE_DAYS;
    if (stale) problems.push({ level: 'warning', section: s.id, message: `Last verified ${age} days ago (over ${MAX_AGE_DAYS}): check it against the code again.` });

    // Dynamic facts must come from the database.
    const cities = CITIES.filter((c) => new RegExp(`\\b${c}\\b`).test(lower));
    if (s.kind !== 'business' && cities.length) {
      err(`Names a city (${cities.join(', ')}). Where venues are is live data; only the launch_market section may name the planned market.`);
    }
    const scan = lower.replace(/\btable tennis\b/g, ' table_tennis '); // one sport, not "tennis" as well
    const sports = SPORTS.filter((sp) => new RegExp(`\\b${sp.replace(' ', '_')}\\b`).test(scan));
    if (sports.length >= 3) err(`Lists sports (${sports.join(', ')}). Which sports are offered is live data.`);
    if (RATING_CLAIMS.test(text)) err('Claims a rating. Ratings are live data, and an unreviewed venue has none.');

    // Money amounts must match the code that sets them.
    for (const m of text.matchAll(MONEY)) {
      const amount = m[1]!.replace(/,/g, '');
      const backed = s.sources.some((src) => 'contains' in src && src.contains.replace(/_/g, '').includes(amount));
      if (!backed) err(`Amount ${m[0]} isn't backed by any of the section's code sources.`);
    }

    // Sources.
    if (s.kind === 'business') {
      if (!s.sources.some((src) => 'decision' in src)) err('A business section needs the decision it comes from.');
    } else if (!s.sources.some((src) => 'path' in src)) {
      err('A feature section needs at least one code source.');
    }

    const label = STATUS_LABEL[s.status];
    const notes = unverified.length ? ` Not confirmed (say you can't verify this): ${unverified.join(' ')}` : '';
    sections.push({
      id: s.id,
      title: s.title,
      status: s.status,
      verifiedOn: s.verifiedOn,
      tags: s.tags,
      text,
      unverified,
      promptText: `${label}${text}${notes}`,
      stale,
    });
  }

  for (const id of REQUIRED_SECTIONS) if (!seen.has(id)) problems.push({ level: 'error', message: `Missing required section "${id}".` });
  const launch = file.sections.find((s) => s.id === 'launch_market');
  if (launch && !launch.text.includes(LAUNCH_MARKET)) {
    problems.push({ level: 'error', section: 'launch_market', message: `Must say exactly: "${LAUNCH_MARKET}".` });
  }
  return { file, sections, problems };
}

/**
 * Checks every code source: the file exists inside the repository and still contains the quoted text. Run by
 * `npm run knowledge:check` and the tests; not at runtime, where the source files may not be deployed.
 */
export function verifySources(file: KnowledgeFile, repoRoot: string): Problem[] {
  const problems: Problem[] = [];
  const cache = new Map<string, string | null>();
  for (const s of file.sections) {
    for (const src of s.sources) {
      if (!('path' in src)) continue;
      const full = resolve(repoRoot, src.path);
      const rel = relative(repoRoot, full);
      if (isAbsolute(src.path) || rel.startsWith('..') || isAbsolute(rel)) {
        problems.push({ level: 'error', section: s.id, message: `Source ${src.path} is outside the repository.` });
        continue;
      }
      if (!cache.has(full)) cache.set(full, existsSync(full) ? readFileSync(full, 'utf8') : null);
      const content = cache.get(full);
      if (content === null || content === undefined) problems.push({ level: 'error', section: s.id, message: `Source file ${src.path} doesn't exist.` });
      else if (!content.includes(src.contains)) problems.push({ level: 'error', section: s.id, message: `Source ${src.path} no longer contains: ${src.contains}` });
    }
  }
  return problems;
}

/** Checks that every liveData entry names a lookup that exists. */
export function verifyLiveData(file: KnowledgeFile, lookups: string[]): Problem[] {
  return file.liveData
    .filter((d) => !lookups.includes(d.lookup))
    .map((d) => ({ level: 'error' as const, message: `liveData "${d.topic}" names an unknown lookup "${d.lookup}".` }));
}

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'does', 'how', 'what', 'i', 'my', 'to', 'of', 'in', 'on', 'for', 'and', 'can', 'it', 'me', 'kya', 'hai', 'ka', 'ki', 'ke', 'se', 'ko']);

/** Sections relevant to a question, best first; the overview when nothing specific matches. */
export function rankSections(sections: RenderedSection[], text: string, limit = 3): RenderedSection[] {
  const words = [...new Set((text.toLowerCase().match(/[a-z][a-z-]*/g) ?? []).filter((w) => !STOP.has(w)))];
  const scored = sections
    .map((s) => ({ s, n: s.tags.filter((t) => words.includes(t) || words.some((w) => w.length > 4 && t.startsWith(w.slice(0, 5)))).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.s);
  return scored.length ? scored : sections.filter((s) => s.id === 'overview');
}
