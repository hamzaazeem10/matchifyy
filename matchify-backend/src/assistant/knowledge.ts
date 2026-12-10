import { rankSections } from './knowledgeBase.js';
import { knowledgeStore } from './knowledgeStore.js';

/*
 * What the assistant knows about Matchify itself: the checked sections of knowledge/platform.json (see
 * knowledgeBase.ts for the rules and knowledgeStore.ts for loading). Only the sections that match a question are sent
 * to the language model, never the whole file. Anything not covered, the assistant must say it can't verify.
 * Live facts (venues, cities, sports, prices, slots, ratings, the user's bookings) are not here: see retrieval.ts.
 */

export interface Section {
  id: string;
  tags: string[];
  /** As given to the language model: with the feature's status and anything unconfirmed spelled out. */
  text: string;
}

/** Sections relevant to a question, best first; the overview when nothing specific matches. */
export function retrieveKnowledge(text: string, limit = 3): Section[] {
  return rankSections(knowledgeStore.sections(), text, limit).map((s) => ({ id: s.id, tags: s.tags, text: s.promptText }));
}

const STATUS_FOR_USERS: Record<string, string> = { implemented: '', partial: 'Partly available: ', planned: 'Planned, not available yet: ', unavailable: 'Not available: ' };

/**
 * One section as a reply to show the user (scripted answers), or null when it isn't available, in which case the
 * caller must say it can't verify the answer rather than make one up.
 */
export function knowledgeText(id: string): string | null {
  const s = knowledgeStore.section(id);
  if (!s) return null;
  const notes = s.unverified.length ? ` Not confirmed yet: ${s.unverified.join(' ')}` : '';
  return `${STATUS_FOR_USERS[s.status] ?? ''}${s.text}${notes}`;
}
