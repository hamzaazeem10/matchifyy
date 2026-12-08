/*
 * Complaint triage: what a problem is about (category) and how urgent it is (priority), from the user's own words.
 * Rules, not a model, so every decision can be explained ("critical because it mentions a hacked account").
 *   critical: security (account taken over, someone else signed in) and serious safety incidents (assault, a weapon,
 *             a serious injury, fire)
 *   high:     other safety concerns, money taken without a confirmed booking, charged twice, repeated failures, fraud
 *   medium:   booking, account, technical, facility and player complaints
 *   low:      suggestions and general feedback
 */

export const CATEGORIES = ['booking', 'payment', 'account', 'owner', 'player', 'technical', 'safety', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Categories the older widget sent, mapped to the current ones. */
export const LEGACY_CATEGORY: Record<string, Category | null> = { general: 'other', complaint: null };

const SECURITY = /\b(hack(ed|er)?|compromised|someone (else )?(has )?(logged|signed) in|logged in (from|on) (a |another )?(device|phone)|not me|stolen account|account (was )?(stolen|taken)|unauthori[sz]ed|password (was )?changed without|phishing|otp scam)\b/i;
const SEVERE_SAFETY = /\b(assault(ed)?|attack(ed)?|beat (me|him|her|us)|weapon|knife|gun|fire|bleeding|unconscious|ambulance|emergency|sexual(ly)?|molest|broke (my |his |her )?(arm|leg|bone|nose)|fracture|seriously (hurt|injured))\b/i;
const SAFETY = /\b(unsafe|danger(ous)?|injur(ed|y|ies)|hurt|fight|abus(e|ed|ive)|harass(ed|ment)?|threat(en(ed|ing)?)?|bully|bullied|violence|violent|dhamki|maar|broken (glass|floor|equipment)|slippery|no first aid)\b/i;
const MONEY_LOST = /\b(deducted|charged (me )?(twice|two times|double|wrongly|extra)|paid but|payment (went through|taken) but|money (was )?(taken|cut|deducted)|paise kat|double charge|not (been )?refunded|refund (not|never) (received|came)|missing money)\b/i;
const REPEATED = /\b(again|every time|keeps? (failing|happening|crashing)|still|repeatedly|multiple times|3rd time|third time|baar baar|phir se|kab se)\b/i;
const SERIOUS = /\b(fraud|scam(med)?|cheat(ed|ing)?|extra money|refused (entry|us)|closed when|wasn'?t open|no one was there|took (my|our) money)\b/i;
const SUGGESTION = /\b(suggest(ion)?|feedback|would be (nice|great|good)|feature request|idea|please add|could you add|improve)\b/i;

const RULES: [Category, RegExp][] = [
  ['payment', /\b(payment|paid|pay|charged|deduct(ed)?|refund|money|wallet|transfer|paise|rupees|pkr|rs)\b/i],
  ['owner', /\b(owner|facility|ground (staff|wale|walon|management)|manager|venue|receptionist|front desk|staff)\b/i],
  ['player', /\b(player|teammate|opponent|someone in (my|the) (match|team)|captain|other team|user)\b/i],
  ['technical', /\b(app|website|site|page|button|screen|map|error|bug|crash(ed|es)?|not loading|blank|frozen|glitch|loading|slow|nahi chal|kaam nahi)\b/i],
  ['booking', /\b(booking|booked|slot|reserv(ation|e)|cancel(led|ed)?|court|ground)\b/i],
  ['account', /\b(account|profile|password|email|login|log in|sign in|signin|suspended|verify)\b/i],
];

export interface Triage {
  category: Category;
  priority: Priority;
  /** Why this priority (shown to the support team). */
  reason: string;
}

const RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2, critical: 3 };
export const maxPriority = (a: Priority, b: Priority): Priority => (RANK[a] >= RANK[b] ? a : b);
export const priorityRank = (p: string): number => RANK[p as Priority] ?? 1;

/**
 * Triage from the user's words. `hint` is what the user picked in the form, if anything: it wins for the category,
 * except that safety and security always win, and the priority never goes below what the words call for.
 */
export function triage(text: string, hint?: Category | null): Triage {
  if (SECURITY.test(text)) return { category: 'account', priority: 'critical', reason: 'possible account compromise' };
  if (SEVERE_SAFETY.test(text)) return { category: 'safety', priority: 'critical', reason: 'serious safety incident' };
  if (SAFETY.test(text)) return { category: 'safety', priority: 'high', reason: 'safety concern' };

  const found = RULES.find(([, re]) => re.test(text))?.[0] ?? 'other';
  const category = hint && hint !== 'other' ? hint : found;
  if (MONEY_LOST.test(text)) return { category: hint && hint !== 'other' ? hint : 'payment', priority: 'high', reason: 'money taken without the expected result' };
  if (SERIOUS.test(text)) return { category, priority: 'high', reason: 'serious service complaint' };
  if (REPEATED.test(text) && /\b(fail|failed|failing|error|crash|not working|can'?t|cannot|again)\b/i.test(text)) return { category, priority: 'high', reason: 'repeated failure' };
  if (category === 'safety') return { category, priority: 'high', reason: 'safety concern' };
  if (category === 'payment') return { category, priority: 'medium', reason: 'payment question or problem' };
  if (SUGGESTION.test(text) && category === 'other') return { category, priority: 'low', reason: 'suggestion or feedback' };
  if (category === 'other') return { category, priority: 'low', reason: 'general request' };
  return { category, priority: 'medium', reason: `${category} problem` };
}

/** A security or serious safety incident: always handled as an urgent complaint, whatever else the message mentions. */
export function isCritical(text: string): boolean {
  return SECURITY.test(text) || SEVERE_SAFETY.test(text);
}

/** True when the message says too little to act on ("I have a complaint"). */
export function needsDetails(text: string): boolean {
  const meaningful = text.toLowerCase().replace(/\b(i|want|to|a|an|the|have|make|file|raise|need|please|my|about|complaint|complain|report|problem|issue|shikayat|karni|hai|mujhe|help|support|there|is)\b/g, ' ');
  return meaningful.trim().split(/\s+/).filter((w) => w.length > 1).length < 3;
}
