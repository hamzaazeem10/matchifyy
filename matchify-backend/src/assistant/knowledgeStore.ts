import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS } from '../bookings/settings.js';
import { config } from '../config.js';
import { WEIGHTS } from '../ai/matching.js';
import { OWNER_ALERT_THRESHOLD, REMINDER_THRESHOLD } from '../ai/predictions.js';
import { ACTIVE_DAYS, CLOSE_MARGIN } from '../ai/rivals.js';
import { LOW_RELIABILITY } from '../people/reliability.js';
import { MAX_MEMBERS } from '../teams/routes.js';
import { validateKnowledge, type KnowledgeValues, type Problem, type RenderedSection } from './knowledgeBase.js';

/*
 * The knowledge file at runtime. It is read on first use and checked for changes at most every 30 seconds, so an edit
 * to knowledge/platform.json goes live without a restart (or at once with the admin reload endpoint). An edit that
 * breaks the checks is refused: the last good version stays in use and the problems are reported on /api/ai/status.
 */

/** knowledge/platform.json, from both src/assistant (tsx) and dist/assistant (built). */
export const KNOWLEDGE_FILE = fileURLToPath(new URL('../../knowledge/platform.json', import.meta.url));
const CHECK_EVERY_MS = 30_000;

/** The values {{placeholders}} are filled with: always the code's own constants, so the text can't drift from them. */
export function knowledgeValues(): KnowledgeValues {
  const pct = (n: number) => Math.round(n * 100);
  return {
    'settings.freeCancellationHours': DEFAULT_SETTINGS.freeCancellationHours,
    'settings.advanceBookingDays': DEFAULT_SETTINGS.advanceBookingDays,
    'settings.defaultSlotMinutes': DEFAULT_SETTINGS.defaultSlotMinutes,
    'limits.lowReliability': LOW_RELIABILITY,
    'limits.teamMaxMembers': MAX_MEMBERS,
    'limits.passwordResetMinutes': config.passwordResetTtlMinutes,
    'ai.reminderPercent': pct(REMINDER_THRESHOLD),
    'ai.ownerAlertPercent': pct(OWNER_ALERT_THRESHOLD),
    'ai.matchWeightLocation': pct(WEIGHTS.location),
    'ai.matchWeightSkill': pct(WEIGHTS.skill),
    'ai.matchWeightAvailability': pct(WEIGHTS.availability),
    'ai.matchWeightReliability': pct(WEIGHTS.reliability),
    'ai.rivalActiveDays': ACTIVE_DAYS,
    'ai.rivalCloseMargin': CLOSE_MARGIN,
  };
}

/** Today in Pakistan, YYYY-MM-DD (the same calendar as app_now()). */
export function pakistanToday(at = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export interface KnowledgeStatus {
  file: string;
  /** False when no usable version has ever loaded: the assistant then has no Matchify knowledge to give the model. */
  ok: boolean;
  version: string | null;
  loadedAt: string | null;
  sections: { id: string; title: string; status: string; verifiedOn: string; stale: boolean; unverified: number }[];
  /** Problems of the version in use (warnings), or of a refused edit (errors). */
  problems: Problem[];
  /** True when the file on disk was refused and an older good version is still in use. */
  usingPreviousVersion: boolean;
}

interface Loaded {
  version: string;
  sections: RenderedSection[];
  problems: Problem[];
  loadedAt: Date;
  mtimeMs: number;
}

export class KnowledgeStore {
  private current: Loaded | null = null;
  private refused: { mtimeMs: number; problems: Problem[] } | null = null;
  private lastCheck = 0;

  constructor(
    private readonly path: string,
    private readonly values: () => KnowledgeValues = knowledgeValues,
    private readonly opts: { checkEveryMs?: number; now?: () => number; log?: (message: string) => void } = {},
  ) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /** The sections in use, picking up a changed file when the check interval has passed. */
  sections(): RenderedSection[] {
    const now = this.now();
    if (!this.current || now - this.lastCheck >= (this.opts.checkEveryMs ?? CHECK_EVERY_MS)) this.refresh(false);
    return this.current?.sections ?? [];
  }

  section(id: string): RenderedSection | null {
    return this.sections().find((s) => s.id === id) ?? null;
  }

  /** Reads the file again now, whatever its timestamp says. */
  reload(): KnowledgeStatus {
    this.refresh(true);
    return this.status();
  }

  private refresh(force: boolean) {
    this.lastCheck = this.now();
    let mtimeMs: number;
    try {
      mtimeMs = statSync(this.path).mtimeMs;
    } catch {
      this.refuse(-1, [{ level: 'error', message: `Knowledge file not found: ${this.path}` }]);
      return;
    }
    if (!force && (this.current?.mtimeMs === mtimeMs || this.refused?.mtimeMs === mtimeMs)) return;

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.path, 'utf8'));
    } catch (error) {
      this.refuse(mtimeMs, [{ level: 'error', message: `Knowledge file isn't valid JSON: ${(error as Error).message}` }]);
      return;
    }
    const { file, sections, problems } = validateKnowledge(raw, this.values(), pakistanToday(this.now()));
    if (!file || problems.some((p) => p.level === 'error')) {
      this.refuse(mtimeMs, problems);
      return;
    }
    this.current = { version: file.version, sections, problems, loadedAt: new Date(this.now()), mtimeMs };
    this.refused = null;
  }

  private refuse(mtimeMs: number, problems: Problem[]) {
    if (this.refused?.mtimeMs !== mtimeMs) {
      const errors = problems.filter((p) => p.level === 'error').map((p) => `${p.section ? `[${p.section}] ` : ''}${p.message}`);
      (this.opts.log ?? console.error)(`[assistant] knowledge file refused${this.current ? ', keeping the previous version' : ''}: ${errors.join('; ')}`);
    }
    this.refused = { mtimeMs, problems };
  }

  status(): KnowledgeStatus {
    if (!this.current && !this.refused) this.refresh(true);
    const c = this.current;
    return {
      file: 'knowledge/platform.json',
      ok: c !== null,
      version: c?.version ?? null,
      loadedAt: c?.loadedAt.toISOString() ?? null,
      sections: (c?.sections ?? []).map((s) => ({ id: s.id, title: s.title, status: s.status, verifiedOn: s.verifiedOn, stale: s.stale, unverified: s.unverified.length })),
      problems: this.refused?.problems ?? c?.problems ?? [],
      usingPreviousVersion: Boolean(c && this.refused),
    };
  }
}

/** The app's knowledge. */
export const knowledgeStore = new KnowledgeStore(KNOWLEDGE_FILE);
