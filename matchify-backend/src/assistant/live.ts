import { DEFAULT_SETTINGS } from '../bookings/settings.js';
import type { Queryable } from '../db.js';
import { listSports } from '../sports.js';
import { isOwnerSide, type Role } from './context.js';
import { addDays, dayLabel, normaliseText, rangeLabel, resolveDate, resolveTime, timeLabel, type DateRange, type DateResult, type Direction, type TimeResult, type TimeWindow } from './dates.js';
import type { Action, Reply } from './handlers.js';
import type { Grounding } from './prompt.js';
import { SUPPORT_FAMILY, type Sport } from './intents.js';
import { LAUNCH_MARKET } from './knowledgeBase.js';
import { CITY_SPELLINGS, citiesIn } from './places.js';
import type { Lang } from './language.js';
import {
  availability, catalogue, clock, findGrounds, groundCandidates, groundDetail, groundPrices, groundReviews, myBookings, myPayments,
  registeredCities, venueNames, MAX_AVAILABILITY_DAYS, type Catalogue, type Clock, type GroundFact, type MyBooking, type OpenSlot,
} from './retrieval.js';

/*
 * Live answers: questions whose answer is in the database right now (venues, where they are, sports, prices, open
 * slots, ratings and reviews, the user's own bookings and payments). For each message the planner below decides which
 * of the fixed lookups in retrieval.ts to run, runs them fresh, and writes the reply from their results. The language
 * model never sees the database and never writes these replies, so it can't invent a price, a slot or a rating.
 *
 * Nothing is guessed. Two venues that fit the words equally, a date like "kal" with no tense, "05/06", "8 baje": the
 * assistant asks, with the options as buttons. A lookup that finds nothing says so.
 *
 * Who is asking always comes from the session: a visitor gets public venue information only; a user's bookings and
 * payments are looked up by their own id, never by anything typed in the message.
 */

/** What the last live answer showed, so a follow-up ("what about tomorrow?") can ask the same thing again. */
export type Ask = 'slots' | 'venues' | 'prices' | 'venue';
export const ASKS: readonly Ask[] = ['slots', 'venues', 'prices', 'venue'];

/**
 * References only, never facts: which venue, place, sport and days the conversation is about, and the venues last
 * listed (for "the second one"). Every one is checked again, and every fact looked up again, before it is used.
 */
export interface LiveTopic {
  intent?: string;
  sport?: Sport;
  groundId?: string;
  place?: string;
  ask?: Ask;
  groundIds?: string[];
  from?: string;
  to?: string;
  /** The days a "which day?" question offered (YYYY-MM-DD), kept while one of them is shown: for "the other day". */
  days?: string[];
}

export interface LiveInput {
  db: Queryable;
  userId: string | null;
  role: Role | 'guest';
  lang: Lang;
  text: string;
  intent: string | null;
  confidence: number;
  sport?: Sport;
  previous: LiveTopic | null;
}

export interface LiveAnswer {
  reply: Reply;
  topic: LiveTopic;
  /** The lookups that ran for this answer, and when (Pakistan time). */
  retrieval: { asOf: string; lookups: string[] };
  /** True when the reply is a question back to the user (which venue, which day, which time). */
  clarify?: boolean;
}

const t = (lang: Lang, en: string, roman: string, ur: string) => (lang === 'ur' ? ur : lang === 'ur-roman' ? roman : en);
const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;
const hm = (v: string) => {
  const [h = 0, m = 0] = v.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const words = (text: string) => ` ${normaliseText(text).replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim()} `;
const has = (w: string, phrase: string) => w.includes(` ${phrase} `);

// ------------------------------------------------------------------ what a message is about
/** Scripted topics the planner leaves alone: they aren't about live venue data or are someone else's flow. */
const NOT_LIVE = new Set([
  ...SUPPORT_FAMILY, 'human_agent', 'greeting', 'thanks_bye', 'account_help', 'booking_cancelled', 'match_invites', 'find_match', 'teams',
  'tournaments', 'rivals', 'reliability', 'injury_risk', 'ai_features', 'wallet', 'owner_add_facility', 'owner_slots', 'owner_payouts',
  'owner_staff', 'owner_analytics',
]);
/** How-to topics: only a named venue makes them live ("what's the cancellation rule at X?"). */
const HOW_TO = new Set(['cancel_booking', 'refund_payment', 'sports_info', 'platform_info', 'book_venue', 'recommend_venue']);

const AVAILABILITY = /\b(available|availability|free|open|khali|khaali|vacant|slots?|spots?|jagah|timings?)\b|دستیاب|خالی|سلاٹ|جگہ/;
const NOT_AVAILABILITY = /\bfree (cancell?ation|account|of charge)\b|\bopen (discover|the app|matches?|a |an |my )/;
const HOW_QUESTION = /^\s*(how (do|can|to|does)|kaise|kis tarah)|\b(kaise|how do i|how can i)\b/;
const PRICE = /\b(price|prices|pricing|cost|costs|rate|rates|fee|fees|charges?|how much|kitne|kitna|kitni|qeemat|keemat|paise|sasta|cheapest|expensive|mehnga)\b|قیمت|ریٹ|کتنے|کتنا|سستا/;
const RATING = /\b(best|top|highest)[- ](rated|ranked)\b|\b(ratings?|rated|stars?)\b|\b(best|top|good|acha|achha|achay|achi|achhi|behtareen)\s+(grounds?|venues?|courts?|facilit(y|ies)|places?|arenas?|clubs?)\b|بہترین|ریٹنگ/;
const REVIEWS = /\b(reviews?|feedback|comments?|tajurba|log kya kehte)\b|ریویو|تبصر/;
const LIST = /\b(grounds?|venues?|courts?|facilities|facility|places?|clubs?|arenas?|jagah|jagahen|jaga)\b|گراؤنڈ|میدان|کورٹ|جگہ/;
const OFFER = /\b(do you (have|offer|support)|does matchify (have|offer|support)|can i (play|book)|available on matchify|offer(s|ed)?|supports?|khel sakte|milta|milti|milega|hai kya)\b|^\s*kya \S+( \S+)? hai\b|ملتا|ملے گا|ہے کیا|^(?!.*کیا).*ہے\s*[؟?]\s*$/;
/** "Which venues …", "list all grounds", "grounds dikhao": a request for a list (plural, or an explicit list verb). */
const LIST_REQUEST = /\b(list|all)\b.*\b(grounds?|venues?|courts?|facilities|places|clubs|arenas)\b|\b(which|what|show( me)?|batao|dikhao|dikhayein|kaunsi|konsi|kon si|kaun si)\b.*\b(grounds|venues|courts|facilities|places|clubs|arenas)\b|\b(grounds|venues|facilities)\b.*\b(batao|dikhao|dikhayein)\b/;
/** "Where can I play futsal?": a list of venues for the sport, not a yes/no. */
const WHERE_PLAY = /\bwhere (can|do|could|should) (i|we|you)\b|\bkahan (khel|khelen|khelein|book)\b|کہاں کھیل/;
/** Refers back: "what about …", "… instead", "aur …", "… ka kya". */
const FOLLOW_UP = /^\s*(what|how) about\b|^\s*(and|or|aur|phir)\b|\binstead\b|\bka kya\b|\bke baare mein kya\b|کا کیا|^\s*اور/;
const CHEAPER = /\b(cheaper|cheapest|less expensive|lower price|budget|sast[aie]|saste|kam (qeemat|paison|price))\b|سست/;
const ORDINALS: [RegExp, number][] = [
  [/\b(first|1st|pehl[aie]|pahl[aie])\b|پہل[یا]/, 1],
  [/\b(second|2nd|doosr[aie]|dusr[aie])\b|دوسر[یا]/, 2],
  [/\b(third|3rd|teesr[aie]|tisr[aie])\b|تیسر[یا]/, 3],
  [/\b(fourth|4th|chauth[aie])\b|چوتھ[یا]/, 4],
  [/\b(fifth|5th)\b/, 5],
  [/\b(sixth|6th)\b/, 6],
  [/\b(last|aakhri|akhri)\b|آخری/, -1],
];
/** "the second one", "pehli wali", "number 2", "دوسری والی": a position in the list just shown. */
function ordinalIn(text: string): number | null {
  // "pehle wali qeemat" is the earlier price, not the first venue; "pehli wali venue ki qeemat" still is a position.
  const raw = text.replace(/\bpa?ehl[aie] wal[aie] (qeemat|keemat|price|prices|rate|rates|fee|time|timing|slot)\b|پہل[ےی] وال[یا] (قیمت|ریٹ|وقت|سلاٹ)/g, '');
  const n = /\b(?:number|no\.?|#)\s?([1-6])\b/.exec(raw);
  if (n) return Number(n[1]);
  if (!/\b(one|ones|wal[aie]|wale|venue|ground|place|option|club|arena)\b|وال[یا]|گراؤنڈ/.test(raw)) return null;
  for (const [re, i] of ORDINALS) if (re.test(raw)) return i;
  return null;
}
/** Sports Matchify has no name for at all: asked about, they get "not listed", never a guess. */
const UNLISTED_SPORT = /\b(golf|baseball|rugby|swimming|snooker|bowling|archery|boxing|kabaddi|polo|skating|cycling|wrestling)\b/;
const CITY_Q = /\b(which|what) (cities|city|areas?|locations?|places)\b|\bwhere (is|are|does|do) (matchify|you|it|your)\b|\b(kaun ?se|kon ?se|konsay|kaunsay|kis) (shehar|sheher|shehron|city|cities|area|areas|jagah)\b|\bmatchify kahan\b|\bkahan (kahan|available|chalta|hai)\b|کون سے شہر|کس شہر|کہاں کہاں/;
const SPORTS_Q = /\b(which|what) (sports|games)\b|\bsports (do you|are|does matchify)\b|\b(kaun ?se|kon ?se|konsay) (sports?|khel|games?)\b|کون سے کھیل/;
const DETAILS = /\b(about|details?|info|information|tell me|courts at|bataen|batao|batayein|kya hai)\b|بتائیں|کے بارے/;
const MY = /\b(my|mine|meri|mera|mere|apni|apna|apne)\b|میری|میرا|میرے|اپنی/;
const BOOKING_WORD = /\b(bookings?|reservations?)\b|بکنگ|بُکنگ/;
const PAYMENT_WORD = /\b(payments?|paid|pay|refunds?|refunded|transactions?|receipt)\b|ادائیگی|ریفنڈ/;
const PAST = /\b(past|previous|last|history|old|pichl[ia]|purani|completed|played|kheli|cancell?ed)\b|پچھل|پرانی/;
const FOLLOW_REF = /\b(there|that (one|ground|venue|place)|it|same|wahan|wahi|usi|us ground|is ground|wahan)\b|وہاں|اسی|اس گراؤنڈ/;
/**
 * A venue pointed at rather than named. "this venue", "ye wali", "اس گراؤنڈ": the one being discussed. "the other one":
 * the one of two that isn't. Resolved from the conversation's references (topic), each checked again; when more than
 * one venue fits, the assistant asks which.
 */
const THIS_REF = /\b(this|that) (venue|ground|place|one|club|arena|facility)\b|\b(ye|yeh|is|us) (wali|wala|venue|ground|jagah|club)\b|یہ وال[یا]|یہ (گراؤنڈ|جگہ|سہولت)|اس (گراؤنڈ|جگہ|سہولت)/;
const OTHER_REF = /\b(the )?other (one|venue|ground|place|club|arena)\b|\bdoosr[aie] (venue|ground|jagah)\b|دوسری (جگہ|سہولت)|دوسرا گراؤنڈ/;
/** "Are there cricket grounds?", "koi ground maujood hai?": asks for the venues that exist, as a list. */
const EXISTS_Q = /\b(are there|is there|any|koi|maujood|mojood|majood|maujud|mojud)\b|موجود|کوئی/;
/**
 * Asking about a price or time from an earlier answer ("is that price still right?", "you said PKR 3,000 earlier",
 * "pehle wali qeemat abhi bhi wohi hai?"). The model never sees those figures (staleSafe masks them), and the planner
 * doesn't repeat them: it treats the question as a follow-up on the same venue and looks the price or slots up again.
 */
const EARLIER_REF = /\b(earlier|you (said|mentioned|quoted|showed|told( me)?|gave|listed)|(that|the) (price|rate|cost|fee|slot|time|timing)s? you|(that|those) (prices?|rates?|costs?|fees?|slots?|times?|timings?)|still (correct|right|valid|the same|true|current|available|free|open|there)|is (it|that) still|pehle (wal[aiey]|bata[iy]a?|batai|kaha|dikha[iy]a?)|abhi bhi|ab bhi|wohi|wahi)\b|پہلے|ابھی بھی|وہی/;

/** "The other day" / "doosre din": the day not shown, of the ones a "which day?" question offered. */
const OTHER_DAY = /\b(the )?other (day|date)\b|\b(doosr|dusr)[aei] (din|tareekh)\b|دوسر[ےا] دن/;

/** The API's limit on one message (routes.ts). A button's text is sent as a message, so it must fit too. */
export const MAX_MESSAGE = 500;
/**
 * The text a button sends: the user's own question with the choice added, so nothing they asked is lost. A question
 * near the limit has no room for the choice; then the button sends a short question of its own, built from what the
 * planner understood (venue, sport, place, what was asked, the day), in the user's language, never a cut-off copy.
 */
function buttonSay(full: string, short: () => string): string {
  if (full.length <= MAX_MESSAGE) return full;
  const s = short().replace(/\s+/g, ' ').trim();
  return s.length <= MAX_MESSAGE ? s : s.slice(0, MAX_MESSAGE);
}
/** "Open slots at Kickoff Arena (futsal) 2026-12-12" in the user's language: what a short button question asks. */
function shortQuestion(lang: Lang, ask: Ask | undefined, what: { ground?: string | null; sport?: string | null; place?: string | null }, when = ''): string {
  const subject = [what.ground ?? what.place, what.sport].filter(Boolean).join(' ');
  const q =
    ask === 'prices'
      ? t(lang, `Prices at ${subject}`, `${subject} ki qeemat`, `${subject} کی قیمت`)
      : ask === 'venue'
        ? t(lang, `Tell me about ${subject}`, `${subject} ke baare mein bataein`, `${subject} کے بارے میں بتائیں`)
        : t(lang, `Open slots at ${subject}`, `${subject} khali slots`, `${subject} خالی سلاٹس`);
  return `${q} ${when}`;
}

/** A real calendar day as YYYY-MM-DD (a visitor's browser sends the topic back: "2026-13-45" is not one). */
function realDay(d: unknown): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const parsed = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
}

/** One day the user settled on, as a button's short question carries it ("" for none or several). */
const singleDay = (d: DateResult) => (d.kind === 'range' && d.range.from === d.range.to ? d.range.from : '');

/** The message without a venue's name in it: "Weekend Arena" or "Sunday Club" names a venue, not a day. */
function withoutName(text: string, name: string | undefined): string {
  if (!name) return text;
  const at = text.toLowerCase().indexOf(name.toLowerCase());
  return at < 0 ? text : `${text.slice(0, at)} ${text.slice(at + name.length)}`;
}

/** The launch plan's cities, read from the verified knowledge text rather than written out again here. */
const LAUNCH = new Set(citiesIn(LAUNCH_MARKET));

/**
 * A place named in the message: an area or city that has venues (as the database writes it), else a city in any
 * spelling, English, Roman Urdu or Urdu ("pindi", "لاہور"), which may have none.
 */
function placeIn(text: string, w: string, cat: Catalogue): string | null {
  const known = cat.locations.flatMap((l) => [l.region, ...l.areas]).sort((a, b) => b.length - a.length);
  for (const p of known) if (p.trim() && has(w, words(p).trim())) return p;
  const city = citiesIn(text)[0];
  if (!city) return null;
  // The database's own spelling, when it has venues there.
  return cat.locations.find((l) => l.region.toLowerCase() === city.toLowerCase())?.region ?? city;
}

/** A place carried over from the conversation is used only if it is a real one (a guest's browser sends it back). */
function knownPlace(p: string, cat: Catalogue): boolean {
  const n = p.trim().toLowerCase();
  return cat.locations.some((l) => [l.region, ...l.areas].some((x) => x.toLowerCase() === n)) || Object.keys(CITY_SPELLINGS).some((v) => v.toLowerCase() === n);
}

// ------------------------------------------------------------------ wording
function ratingText(g: { rating: number | null; reviewsCount: number }, lang: Lang): string {
  if (g.rating === null) return t(lang, 'no reviews yet', 'abhi koi review nahi', 'ابھی کوئی ریویو نہیں');
  const n = g.reviewsCount;
  return t(lang, `rated ${g.rating.toFixed(1)}/5 from ${n} review${n === 1 ? '' : 's'}`, `${g.rating.toFixed(1)}/5 rating (${n} review)`, `${g.rating.toFixed(1)}/5 ریٹنگ (${n} ریویو)`);
}

function groundLine(g: GroundFact, lang: Lang, n?: number): string {
  const where = g.area && g.area !== g.region ? `${g.area}, ${g.region}` : g.region;
  return `${n ? `${n}.` : '•'} ${g.name} (${where}): ${g.sports.join(', ')}; ${t(lang, 'from', 'shuru', 'شروع')} ${pkr(g.startingPricePerHour)}/${t(lang, 'hour', 'ghanta', 'گھنٹہ')}; ${ratingText(g, lang)}`;
}

function slotLine(s: OpenSlot, lang: Lang, withGround: boolean): string {
  const clash = s.clashesWithYourBooking ? t(lang, ' (clashes with one of your bookings)', ' (aap ki doosri booking se takrata hai)', ' (آپ کی دوسری بُکنگ سے ٹکراتا ہے)') : '';
  return `• ${dayLabel(s.date, lang)}, ${hm(s.startTime)}–${hm(s.endTime)}: ${s.court} (${s.sport}), ${pkr(s.price)}${withGround ? ` · ${s.ground}` : ''}${clash}`;
}

function bookingLine(b: MyBooking, lang: Lang): string {
  const status: Record<string, [string, string, string]> = {
    pending: ['waiting for the venue to confirm', 'venue ki confirmation ka intezar', 'سہولت کی تصدیق کا انتظار'],
    confirmed: ['confirmed', 'confirmed', 'تصدیق شدہ'],
    completed: ['completed', 'mukammal', 'مکمل'],
    cancelled: ['cancelled', 'cancel', 'منسوخ'],
  };
  const [en, roman, ur] = status[b.status] ?? [b.status, b.status, b.status];
  const pay = paymentText(b.payment.status, b.payment.method, lang);
  return `• ${b.reference}: ${b.ground}, ${b.court} (${b.sport}), ${dayLabel(b.date, lang)} ${hm(b.startTime)} · ${t(lang, en, roman, ur)} · ${pkr(b.amount)}, ${pay}`;
}

function paymentText(status: string, method: string, lang: Lang): string {
  const m: Record<string, [string, string, string]> = {
    wallet: ['wallet (simulated money)', 'wallet (simulated paisa)', 'والٹ (فرضی رقم)'],
    cash: ['cash at the venue', 'venue par cash', 'موقع پر نقد'],
    bank_transfer: ['bank transfer', 'bank transfer', 'بینک ٹرانسفر'],
    card: ['card', 'card', 'کارڈ'],
  };
  const s: Record<string, [string, string, string]> = {
    pending: ['payment pending', 'payment pending', 'ادائیگی باقی'],
    paid: ['paid', 'paid', 'ادا شدہ'],
    refunded: ['refunded', 'refund ho gaya', 'رقم واپس'],
    failed: ['payment failed', 'payment fail', 'ادائیگی ناکام'],
    void: ['no payment due', 'koi payment nahi', 'کوئی ادائیگی نہیں'],
  };
  const [me, mr, mu] = m[method] ?? [method, method, method];
  const [se, sr, su] = s[status] ?? [status, status, status];
  return t(lang, `${se} (${me})`, `${sr} (${mr})`, `${su} (${mu})`);
}

const venueAction = (lang: Lang, g: { id: string; name: string }, date?: string): Action => ({ label: g.name, path: `/discover/${g.id}${date ? `?date=${date}` : ''}` });
const discoverAction = (lang: Lang): Action => ({ label: t(lang, 'Open Discover', 'Discover kholein', 'Discover کھولیں'), path: '/discover' });

function signIn(lang: Lang): Reply {
  return {
    text: t(lang, 'I can show your own bookings and payments once you’re signed in.', 'Sign in karne ke baad main aap ki bookings aur payments dikha sakta hoon.', 'سائن اِن کرنے کے بعد میں آپ کی بُکنگز اور ادائیگیاں دکھا سکتا ہوں۔'),
    actions: [{ label: t(lang, 'Sign in', 'Sign in', 'سائن اِن'), path: '/login' }, { label: t(lang, 'Create an account', 'Account banayein', 'اکاؤنٹ بنائیں'), path: '/register' }],
  };
}

/** "Karachi (3 venues: Clifton, Gulshan)" for each place that has approved venues. */
function whereText(cat: Catalogue, lang: Lang): string {
  if (!cat.totalGrounds) return t(lang, 'No approved venues are listed on Matchify right now.', 'Is waqt Matchify par koi approved venue listed nahi.', 'اس وقت Matchify پر کوئی منظور شدہ سہولت درج نہیں۔');
  const list = cat.locations.map((l) => `${l.region} (${l.grounds}${l.areas.length ? `: ${l.areas.join(', ')}` : ''})`).join('; ');
  return t(lang, `Right now approved venues are listed in: ${list}.`, `Is waqt approved venues yahan hain: ${list}.`, `اس وقت منظور شدہ سہولیات یہاں ہیں: ${list}۔`);
}

const LAUNCH_TEXT = (lang: Lang) =>
  t(lang, 'Matchify is planned for Islamabad and Rawalpindi, Pakistan, but that is the launch plan, not a list of where venues are today.', 'Matchify Islamabad aur Rawalpindi, Pakistan ke liye planned hai, lekin yeh launch plan hai, aaj ki venues ki list nahi.', 'Matchify اسلام آباد اور راولپنڈی، پاکستان کے لیے منصوبہ بند ہے، لیکن یہ لانچ کا منصوبہ ہے، آج کی سہولیات کی فہرست نہیں۔');

// ------------------------------------------------------------------ the planner
/**
 * Plans and answers one message. Two things hold across a conversation:
 *  - The last numbered list stays the one "the first one" / "the second one" counts in, until a new list is shown
 *    (as references only: a picked venue is checked again before use).
 *  - A note the planner adds while re-scoping ("X has no badminton court") leads the reply.
 */
export async function answerLive(c: LiveInput): Promise<LiveAnswer | null> {
  const state = { lead: '' };
  const answer = await planLive(c, state);
  if (!answer) return null;
  if (state.lead) answer.reply = { ...answer.reply, text: `${state.lead}\n${answer.reply.text}` };
  const list = c.previous?.groundIds;
  if (!answer.topic.groundIds && list?.length) answer.topic = { ...answer.topic, groundIds: list };
  return answer;
}

async function planLive(c: LiveInput, state: { lead: string }): Promise<LiveAnswer | null> {
  if (c.intent && c.confidence >= 0.65 && NOT_LIVE.has(c.intent)) return null;
  const w = words(c.text);
  const raw = normaliseText(c.text);
  const lookups: string[] = [];
  const run = async <T>(name: string, p: Promise<T>): Promise<T> => {
    lookups.push(name);
    return p;
  };

  // Personal questions first: they never touch anyone else's data.
  const personalBookings = (c.intent === 'my_bookings' && c.confidence >= 0.65) || (MY.test(raw) && BOOKING_WORD.test(raw) && !/\bcancel+ed\b.*\bwhy\b|\bwhy\b.*\bcancel/.test(raw) && !PAYMENT_WORD.test(raw) && !HOW_QUESTION.test(raw));
  const personalPayments = (c.intent === 'payment_history' && c.confidence >= 0.65) || (MY.test(raw) && PAYMENT_WORD.test(raw) && !HOW_QUESTION.test(raw) && !/\bmethods?\b/.test(raw));
  if ((personalBookings || personalPayments) && isOwnerSide(c.role)) return null; // owners: their venues' bookings (scripted)
  if (personalBookings || personalPayments) {
    const now = await run('clock', clock(c.db));
    const base = { asOf: now.asOf };
    if (!c.userId) return { reply: signIn(c.lang), topic: { intent: personalPayments ? 'payment_history' : 'my_bookings' }, retrieval: { ...base, lookups } };
    return personalPayments ? paymentsAnswer(c, now, run, lookups) : bookingsAnswer(c, now, raw, run, lookups);
  }

  const now = await run('clock', clock(c.db));
  const [cat, sports] = await Promise.all([run('catalogue', catalogue(c.db)), listSports(c.db)]);
  const retrieval = () => ({ asOf: now.asOf, lookups: [...new Set(lookups)] });
  const sportName = c.sport ? sports.find((s) => s.name.toLowerCase() === c.sport)?.name ?? null : null;
  const unsupportedSport = c.sport && !sportName ? c.sport : (UNLISTED_SPORT.exec(raw)?.[1] ?? null);
  let place = placeIn(c.text, w, cat);
  const ownPlace = place;

  // Which venue: named in the message, or one from the conversation ("is it free tomorrow?", "the second one").
  const candidates = await run('venue names', groundCandidates(c.db, c.text));
  let ground: GroundFact | null = null;
  const tie = candidates.length > 1 && candidates[0]!.hits === candidates[1]!.hits;
  if (candidates[0] && !tie) ground = candidates[0].ground;
  // Days and times are read without the venue names in the message ("Weekend Arena" is not this weekend).
  const whenText = candidates.reduce((text, x) => withoutName(text, x.ground.name), c.text);
  let dateResult: DateResult = resolveDate(whenText, now.today, 'future');
  const timeResult = resolveTime(whenText);
  // "What about the other day?": the day not shown, of those the last "which day?" question offered. With none
  // offered, ask rather than guess.
  const otherDay = dateResult.kind === 'none' && OTHER_DAY.test(raw) && (Boolean(c.previous?.days?.length) || FOLLOW_UP.test(raw) || words(c.text).trim().split(' ').length <= 6);
  if (otherDay) {
    const rest = (c.previous?.days ?? []).filter((d) => realDay(d) && d !== c.previous?.from && d >= now.today).slice(0, 4);
    if (!rest.length) {
      return {
        reply: { text: t(c.lang, 'Which day do you mean? Tell me the day or date and I’ll check.', 'Kaunsa din? Din ya tareekh batayein, main check karta hoon.', 'کون سا دن؟ دن یا تاریخ بتائیں، میں دیکھ لیتا ہوں۔') },
        topic: { ...(c.previous ?? {}) },
        retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] },
        clarify: true,
      };
    }
    dateResult = rest.length === 1 ? { kind: 'range', range: { from: rest[0]!, to: rest[0]! } } : { kind: 'ambiguous', options: rest.map((d) => ({ from: d, to: d })) };
  }
  const ownWhen = dateResult.kind !== 'none' || timeResult.kind !== 'none';
  const wordCount = c.text.trim().split(/\s+/).length;
  const cheaper = CHEAPER.test(raw);
  // "You said PKR 4,500 earlier, is that still correct?" asks about the price, though it never says "price".
  const quotedPrice = EARLIER_REF.test(raw) && /\b(pkr|rs)\.?\s?\d/.test(raw);
  const asksLive = AVAILABILITY.test(raw) || PRICE.test(raw) || quotedPrice || REVIEWS.test(raw) || RATING.test(raw);
  // A position counts only after a list, or in a live question ("who was the first one to score?" is not a venue).
  const ordinal = asksLive || ownWhen || (((c.previous?.groundIds?.length ?? 0) > 0) && (FOLLOW_UP.test(raw) || wordCount <= 6)) ? ordinalIn(raw) : null;
  // "this venue" / "the other one": only in a live question or a short follow-up, never in general chat.
  const pointer = !candidates.length && ordinal === null && (asksLive || ownWhen || FOLLOW_UP.test(raw) || wordCount <= 6)
    ? (OTHER_REF.test(raw) ? 'other' : THIS_REF.test(raw) ? 'this' : null)
    : null;

  // A follow-up refers back ("it", "the second one", "what about …", "cheaper ones"), or is only a new day, or a short
  // live question. The earlier answer is used only to know WHICH venue, place, sport and days: every fact is looked up
  // again below. A message that names a venue of its own is never a follow-up.
  const prev = c.previous;
  // A bare "it" is not enough ("is it a good idea to play after lunch?" is not about the venue just shown).
  const followUp = Boolean(prev) && !candidates.length &&
    (FOLLOW_UP.test(raw) || ordinal !== null || pointer !== null || cheaper || (ownWhen && wordCount <= 6) || (asksLive && wordCount <= 7) || ((FOLLOW_REF.test(raw) || EARLIER_REF.test(raw)) && (asksLive || ownWhen)));

  // "This venue" / "the other one": which venue the conversation points at. One fits: use it. Several: ask which,
  // with each as a button. None: ask for a name. The ids are the conversation's references, checked again here.
  if (pointer) {
    const ids = prev?.groundIds ?? [];
    let fits: string[] = [];
    if (pointer === 'this') fits = prev?.groundId ? [prev.groundId] : ids;
    else if (prev?.groundId && ids.includes(prev.groundId)) fits = ids.filter((x) => x !== prev.groundId);
    else fits = ids;
    const checked = (await Promise.all(fits.slice(0, 6).map((id) => run('venue details', groundDetail(c.db, id))))).filter((g): g is NonNullable<typeof g> => g !== null);
    if (checked.length === 1) {
      ground = checked[0]!;
    } else {
      const text = checked.length
        ? t(c.lang, `Which one do you mean: ${checked.map((g) => g.name).join(', or ')}?`, `Aap kaunsi venue ki baat kar rahe hain: ${checked.map((g) => g.name).join(', ya ')}?`, `آپ کس سہولت کی بات کر رہے ہیں: ${checked.map((g) => g.name).join('، یا ')}؟`)
        : t(c.lang, 'Which venue do you mean? Tell me its name, or a sport and area, and I’ll check.', 'Kaunsi venue? Naam batayein, ya sport aur area, main check karta hoon.', 'کون سی سہولت؟ نام بتائیں، یا کھیل اور علاقہ، میں دیکھ لیتا ہوں۔');
      return {
        reply: {
          text,
          actions: checked.length
            ? checked.map((g) => ({
                label: g.name,
                say: buttonSay(`${g.name}: ${c.text}`, () => shortQuestion(c.lang, AVAILABILITY.test(raw) ? 'slots' : PRICE.test(raw) ? 'prices' : 'venue', { ground: g.name, sport: sportName }, singleDay(dateResult))),
              }))
            : [discoverAction(c.lang)],
        },
        topic: { ...(prev ?? {}) },
        retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] },
        clarify: true,
      };
    }
  }
  if (followUp && prev) {
    if (ground) {
      // Already resolved above ("this venue", "the other one").
    } else if (ordinal !== null) {
      const ids = prev.groundIds ?? [];
      const id = ordinal === -1 ? ids.at(-1) : ids[ordinal - 1];
      if (!id) {
        const text = ids.length
          ? t(c.lang, `I only listed ${ids.length} venue${ids.length === 1 ? '' : 's'} just now. Which one do you mean? You can use its name.`, `Main ne abhi sirf ${ids.length} venue${ids.length === 1 ? '' : 's'} dikhayi. Kaunsi? Naam se batayein.`, `میں نے ابھی صرف ${ids.length} سہولیات دکھائیں۔ کون سی؟ نام سے بتائیں۔`)
          : t(c.lang, 'Which venue do you mean? Tell me its name, or a sport and area, and I’ll check.', 'Kaunsi venue? Naam batayein, ya sport aur area, main check karta hoon.', 'کون سی سہولت؟ نام بتائیں، یا کھیل اور علاقہ، میں دیکھ لیتا ہوں۔');
        return { reply: { text, actions: [discoverAction(c.lang)] }, topic: { ...prev }, retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] }, clarify: true };
      }
      const picked = await run('venue details', groundDetail(c.db, id)); // checked again: it may have been delisted since
      if (!picked) {
        return {
          reply: { text: t(c.lang, 'That venue isn’t listed on Matchify any more, so I can’t check it.', 'Woh venue ab Matchify par listed nahi, is liye check nahi kar sakta.', 'وہ سہولت اب Matchify پر درج نہیں، اس لیے دیکھ نہیں سکتا۔'), actions: [discoverAction(c.lang)] },
          topic: { ...prev, groundIds: ids.filter((x) => x !== id) },
          retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] },
        };
      }
      ground = picked;
    } else if (!ground && prev.groundId && !place && !cheaper && (FOLLOW_REF.test(raw) || FOLLOW_UP.test(raw) || EARLIER_REF.test(raw) || !sportName)) {
      const d = await run('venue details', groundDetail(c.db, prev.groundId)); // checked again: it may have been delisted since
      if (d) ground = d;
    }
    if (!place && !ground && prev.place && knownPlace(prev.place, cat)) place = prev.place;
    // The days carry over only from a question about open slots ("what about badminton instead?").
    if (dateResult.kind === 'none' && prev.ask === 'slots' && realDay(prev.from) && prev.from >= now.today) {
      const to = realDay(prev.to) && prev.to >= prev.from ? prev.to : prev.from;
      dateResult = { kind: 'range', range: { from: prev.from, to } };
    }
  }
  // "The second one" with no list to count in: ask, don't guess.
  if (ordinal !== null && !ground && !candidates.length) {
    return {
      reply: { text: t(c.lang, 'Which venue do you mean? Tell me its name, or a sport and area, and I’ll check.', 'Kaunsi venue? Naam batayein, ya sport aur area, main check karta hoon.', 'کون سی سہولت؟ نام بتائیں، یا کھیل اور علاقہ، میں دیکھ لیتا ہوں۔'), actions: [discoverAction(c.lang)] },
      topic: { ...(prev ?? {}) },
      retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] },
      clarify: true,
    };
  }
  const hasWhen = dateResult.kind !== 'none' || timeResult.kind !== 'none';
  const carriedSport = followUp && prev?.sport && !unsupportedSport ? sports.find((s) => s.name.toLowerCase() === prev.sport)?.name ?? null : null;
  // A sport only carried from earlier turns doesn't stick to a venue picked in this message that doesn't offer it
  // ("how much does the first one cost?" after talk of badminton, about a cricket-only venue): the answer is about that
  // venue as it is. A sport named in this message still gets "it has no badminton court" below.
  const prevSport = carriedSport && ground && (ordinal !== null || pointer !== null) && !ground.sports.includes(carriedSport) ? null : carriedSport;
  const sport = sportName ?? prevSport;
  // The place the conversation is about, kept as a reference even while one venue is discussed.
  const contextPlace = place ?? (followUp && prev?.place && knownPlace(prev.place, cat) ? prev.place : null);

  // "What about badminton instead?" while a futsal-only venue from the conversation is in focus: the new sport wins.
  // Say the venue doesn't have it, and look for that sport in the same place instead of keeping the venue. (A venue the
  // user names or picks in this message is kept: they get "it has no badminton court" below.)
  if (ground && sportName && followUp && !candidates.length && ordinal === null && !pointer && !ground.sports.includes(sportName)) {
    state.lead = t(c.lang, `${ground.name} has no active ${sportName} court right now (it has: ${ground.sports.join(', ')}).`, `${ground.name} mein is waqt koi active ${sportName} court nahi (yahan hai: ${ground.sports.join(', ')}).`, `${ground.name} میں اس وقت کوئی فعال ${sportName} کورٹ نہیں (یہاں ہے: ${ground.sports.join('، ')})۔`);
    place = contextPlace ?? ground.region;
    ground = null;
  }

  const howTo = HOW_QUESTION.test(raw);
  // Nothing new asked ("what about badminton instead?"): ask what was asked last time, about the new sport, day or place.
  // Only when the message brings something to swap in ("and the rules?" is not a repeat of the last lookup).
  const swaps = Boolean(sportName || ownPlace || ordinal !== null || timeResult.kind !== 'none');
  const carriedAsk = followUp && swaps && !asksLive && !cheaper && !LIST_REQUEST.test(raw) ? prev?.ask : undefined;
  const wantsPrice = PRICE.test(raw) || quotedPrice || (c.intent === 'pricing' && c.confidence >= 0.5) || carriedAsk === 'prices';
  const wantsReviews = REVIEWS.test(raw);
  // A day or time alone ("what's the price now?") makes it an availability question only when nothing else was asked.
  const wantsAvailability = (AVAILABILITY.test(raw) && !NOT_AVAILABILITY.test(raw) && !howTo) || (hasWhen && Boolean(ground || place || sport) && !howTo && !wantsPrice && !wantsReviews) || (carriedAsk === 'slots' && !wantsPrice);
  const wantsRating = RATING.test(raw);
  const cityQ = CITY_Q.test(raw);
  const wherePlay = Boolean(sport) && WHERE_PLAY.test(raw);
  // "Are there cricket grounds?" / "کیا کرکٹ کے گراؤنڈ موجود ہیں؟": the venues themselves, not a yes/no about the sport.
  const existsList = Boolean(sport || place) && !ground && LIST.test(raw) && EXISTS_Q.test(raw) && !hasWhen && !howTo;
  const listQ = (LIST_REQUEST.test(raw) && !howTo) || wherePlay || existsList;
  const cheaperList = cheaper && !ground && (followUp || LIST.test(raw) || /\b(ones|wal[aie]|wale)\b|وال[یے]/.test(raw));
  const sportsQ = !wherePlay && !existsList && (SPORTS_Q.test(raw) || (Boolean(c.sport || unsupportedSport) && OFFER.test(raw) && !hasWhen && !ground && !place));

  if (c.intent && c.confidence >= 0.65 && HOW_TO.has(c.intent) && !ground && !tie && !wantsAvailability && !(wantsPrice && (place || sport)) && !cityQ && !sportsQ && !listQ && !cheaperList && !(followUp && (place || sport) && carriedAsk) && !(wantsRating && (place || sport || LIST.test(raw)))) {
    return null;
  }
  const anything = wantsAvailability || wantsPrice || wantsReviews || wantsRating || cityQ || sportsQ || listQ || cheaperList || ground || tie || (place && (LIST.test(raw) || OFFER.test(raw) || unsupportedSport || sport)) || (followUp && carriedAsk && (place || sport));
  if (!anything) return null;
  const topicPlace = place ?? contextPlace;
  // The days a "which day?" question offered stay while the user looks at one of them ("what about the other day?").
  const keepDays = prev?.days?.length && dateResult.kind === 'range' && dateResult.range.from === dateResult.range.to && prev.days.includes(dateResult.range.from) ? prev.days : undefined;
  const topic: LiveTopic = { ...(ground ? { groundId: ground.id } : {}), ...(topicPlace ? { place: topicPlace } : {}), ...(sport ? { sport: sport.toLowerCase() as Sport } : {}), ...(keepDays ? { days: keepDays } : {}) };

  // Two venues fit the words equally: ask which one (they can also be picked by position: "the second one").
  if (tie && !cityQ && !sportsQ) {
    const options = candidates.filter((x) => x.hits === candidates[0]!.hits).slice(0, 4).map((x) => x.ground);
    // Identical names can't be told apart by resending the name: link each venue's page instead.
    const sameName = new Set(options.map((g) => g.name.toLowerCase())).size < options.length;
    return {
      reply: {
        text: t(c.lang, `More than one venue matches that: ${options.map((g) => `${g.name} (${g.area && g.area !== g.region ? `${g.area}, ` : ''}${g.region})`).join('; ')}. Which one do you mean?`, `Yeh naam kai venues se milta hai: ${options.map((g) => `${g.name} (${g.region})`).join('; ')}. Aap kaunsi venue ki baat kar rahe hain?`, `یہ نام کئی سہولیات سے ملتا ہے: ${options.map((g) => `${g.name} (${g.region})`).join('؛ ')}۔ آپ کس کی بات کر رہے ہیں؟`),
        actions: options.map((g) =>
          sameName
            ? venueAction(c.lang, g)
            : { label: g.name, say: buttonSay(`${g.name}: ${c.text}`, () => shortQuestion(c.lang, wantsAvailability ? 'slots' : wantsPrice ? 'prices' : 'venue', { ground: g.name, sport }, singleDay(dateResult))) },
        ),
      },
      topic: {
        ...topic,
        intent: 'book_venue',
        ask: wantsAvailability ? 'slots' : wantsPrice ? 'prices' : 'venue',
        groundIds: options.map((g) => g.id),
        ...(dateResult.kind === 'range' ? { from: dateResult.range.from, to: dateResult.range.to } : {}),
      },
      retrieval: retrieval(),
      clarify: true,
    };
  }

  // Sport the platform doesn't list at all.
  if (unsupportedSport && (wantsAvailability || sportsQ || wantsPrice || place || LIST.test(raw))) {
    const offered = cat.sportsOffered.map((s) => s.name).join(', ') || t(c.lang, 'none yet', 'abhi koi nahi', 'ابھی کوئی نہیں');
    const name = unsupportedSport.replace(/^\w/, (x) => x.toUpperCase());
    return {
      reply: {
        text: t(c.lang, `Matchify doesn’t list ${name} as a sport right now, so there are no ${name} venues or slots to show. Sports with approved venues today: ${offered}.`, `Matchify par abhi ${name} listed nahi, is liye koi ${name} venue ya slot nahi. Aaj jin sports ki venues hain: ${offered}.`, `Matchify پر ابھی ${name} درج نہیں، اس لیے اس کی کوئی سہولت یا سلاٹ نہیں۔ آج جن کھیلوں کی سہولیات ہیں: ${offered}۔`),
        actions: [discoverAction(c.lang)],
      },
      topic: { ...topic, intent: 'platform_info' },
      retrieval: retrieval(),
    };
  }

  if (cityQ) {
    return { reply: { text: `${LAUNCH_TEXT(c.lang)} ${whereText(cat, c.lang)}`, actions: [discoverAction(c.lang)] }, topic: { intent: 'platform_info' }, retrieval: retrieval() };
  }

  if (sportsQ) {
    if (sportName) {
      const n = cat.sportsOffered.find((s) => s.name === sportName)?.grounds ?? 0;
      const where = n ? (await run('venues', findGrounds(c.db, { sport: sportName, limit: 20 }))).grounds.map((g) => g.region) : [];
      const regions = [...new Set(where)].join(', ');
      return {
        reply: {
          text: n
            ? t(c.lang, `Yes: ${n} approved venue${n === 1 ? ' offers' : 's offer'} ${sportName} right now (${regions}).`, `Haan: is waqt ${n} approved venue${n === 1 ? '' : 's'} par ${sportName} hai (${regions}).`, `جی ہاں: اس وقت ${n} منظور شدہ سہولیات پر ${sportName} دستیاب ہے (${regions})۔`)
            : t(c.lang, `${sportName} is listed on Matchify, but no approved venue offers it right now.`, `${sportName} Matchify par listed hai, lekin abhi koi approved venue yeh offer nahi karti.`, `${sportName} Matchify پر درج ہے، لیکن ابھی کوئی منظور شدہ سہولت یہ پیش نہیں کرتی۔`),
          actions: [discoverAction(c.lang)],
        },
        topic: { ...topic, intent: 'platform_info' },
        retrieval: retrieval(),
      };
    }
    const offered = cat.sportsOffered.map((s) => `${s.name} (${s.grounds})`).join(', ');
    const notYet = cat.sportsNotYetOffered.length ? t(c.lang, ` Listed but not offered by any venue yet: ${cat.sportsNotYetOffered.join(', ')}.`, ` Listed lekin abhi kisi venue par nahi: ${cat.sportsNotYetOffered.join(', ')}.`, ` درج ہیں مگر ابھی کسی سہولت پر نہیں: ${cat.sportsNotYetOffered.join('، ')}۔`) : '';
    return {
      reply: {
        text: offered
          ? t(c.lang, `Sports with approved venues right now (number of venues): ${offered}.${notYet}`, `Is waqt jin sports ki approved venues hain (venues ki tadaad): ${offered}.${notYet}`, `اس وقت جن کھیلوں کی منظور شدہ سہولیات ہیں (تعداد): ${offered}۔${notYet}`)
          : `${whereText(cat, c.lang)}${notYet}`,
        actions: [discoverAction(c.lang)],
      },
      topic: { intent: 'platform_info' },
      retrieval: retrieval(),
    };
  }

  // A place with no approved venues (unsupported city, or the planned launch market before any venue is approved).
  if (place && !ground) {
    const there = await run('venues', findGrounds(c.db, { place, limit: 1 }));
    if (!there.total) {
      const launch = LAUNCH.has(place) ? ` ${t(c.lang, `${place} is part of Matchify’s planned launch market (Islamabad and Rawalpindi), but no venue there has been approved yet.`, `${place} Matchify ke planned launch market (Islamabad aur Rawalpindi) mein hai, lekin wahan abhi koi venue approve nahi hui.`, `${place} Matchify کی منصوبہ بند لانچ مارکیٹ (اسلام آباد اور راولپنڈی) میں ہے، لیکن وہاں ابھی کوئی سہولت منظور نہیں ہوئی۔`)}` : '';
      return {
        reply: { text: `${t(c.lang, `There are no approved venues in ${place} on Matchify right now.`, `Is waqt Matchify par ${place} mein koi approved venue nahi.`, `اس وقت Matchify پر ${place} میں کوئی منظور شدہ سہولت نہیں۔`)}${launch} ${whereText(cat, c.lang)}`, actions: [discoverAction(c.lang)] },
        topic: { ...topic, intent: 'platform_info' },
        retrieval: retrieval(),
      };
    }
  }

  // A sport Matchify lists but no approved venue offers: say that, rather than "no slots" or an empty list.
  if (sport && !cat.sportsOffered.some((s) => s.name === sport) && (wantsAvailability || wantsPrice || listQ || cheaperList || place || LIST.test(raw))) {
    const offered = cat.sportsOffered.map((s) => s.name).join(', ') || t(c.lang, 'none yet', 'abhi koi nahi', 'ابھی کوئی نہیں');
    return {
      reply: {
        text: t(c.lang, `${sport} is listed on Matchify, but no approved venue offers it right now, so there are no ${sport} courts, prices or slots to show. Sports with approved venues today: ${offered}.`, `${sport} Matchify par listed hai, lekin abhi koi approved venue yeh offer nahi karti, is liye koi court, price ya slot nahi. Aaj jin sports ki venues hain: ${offered}.`, `${sport} Matchify پر درج ہے، لیکن ابھی کوئی منظور شدہ سہولت یہ پیش نہیں کرتی، اس لیے کوئی کورٹ، قیمت یا سلاٹ نہیں۔ آج جن کھیلوں کی سہولیات ہیں: ${offered}۔`),
        actions: [discoverAction(c.lang)],
      },
      topic: { ...topic, intent: 'platform_info' },
      retrieval: retrieval(),
    };
  }

  // The venue has no active court for that sport ("aur badminton?" about a futsal-only venue).
  if (ground && sport && !ground.sports.includes(sport) && (wantsAvailability || wantsPrice || carriedAsk)) {
    return {
      reply: {
        text: t(c.lang, `${ground.name} has no active ${sport} court right now (it has: ${ground.sports.join(', ')}).`, `${ground.name} mein is waqt koi active ${sport} court nahi (yahan hai: ${ground.sports.join(', ')}).`, `${ground.name} میں اس وقت کوئی فعال ${sport} کورٹ نہیں (یہاں ہے: ${ground.sports.join('، ')})۔`),
        actions: [{ label: t(c.lang, `${sport} venues`, `${sport} venues`, `${sport} سہولیات`), say: `${sport} venues in ${place ?? ground.region}` }, venueAction(c.lang, ground)],
      },
      topic: { ...topic, intent: 'book_venue', ask: wantsPrice ? 'prices' : 'slots' },
      retrieval: retrieval(),
    };
  }

  // "Show me cheaper ones": venues cheapest first, for the same sport and place, prices looked up now.
  if (cheaperList) {
    const found = await run('venues', findGrounds(c.db, { ...(sport ? { sport } : {}), ...(place ? { place } : {}), sort: 'price_asc', limit: 6 }));
    const scope = [sport, place].filter(Boolean).join(t(c.lang, ' in ', ' ', ' '));
    if (!found.grounds.length) {
      return {
        reply: { text: t(c.lang, `I couldn’t find any approved venues${scope ? ` for ${scope}` : ''} right now.`, `Is waqt${scope ? ` ${scope} ke liye` : ''} koi approved venue nahi mili.`, `اس وقت${scope ? ` ${scope} کے لیے` : ''} کوئی منظور شدہ سہولت نہیں ملی۔`), actions: [discoverAction(c.lang)] },
        topic: { ...topic, intent: 'recommend_venue', ask: 'venues' },
        retrieval: retrieval(),
      };
    }
    const only = found.total === 1 ? t(c.lang, ' This is the only one that matches, so there is nothing cheaper to show.', ' Sirf yehi ek milti hai, is se sasti koi nahi.', ' صرف یہی ایک ملتی ہے، اس سے سستی کوئی نہیں۔') : '';
    const head = t(c.lang, `Cheapest first${scope ? ` (${scope})` : ''}, by the lowest court price right now:${only}`, `Sab se sasti pehle${scope ? ` (${scope})` : ''}, is waqt ki kam se kam court qeemat se:${only}`, `سب سے سستی پہلے${scope ? ` (${scope})` : ''}، اس وقت کی کم سے کم کورٹ قیمت سے:${only}`);
    return {
      reply: { text: [head, ...found.grounds.map((g, i) => groundLine(g, c.lang, i + 1))].join('\n'), actions: found.grounds.slice(0, 3).map((g) => venueAction(c.lang, g)) },
      topic: { ...topic, intent: 'recommend_venue', ask: 'venues', groundIds: found.grounds.map((g) => g.id) },
      retrieval: retrieval(),
    };
  }

  // "Is it free tomorrow?" with no venue to refer to (none discussed, or it's no longer listed): ask, don't widen.
  if (wantsAvailability && !ground && !place && !sport && FOLLOW_REF.test(raw)) {
    return {
      reply: { text: t(c.lang, 'Which venue do you mean? Tell me its name, or a sport and area, and I’ll check.', 'Kaunsi venue? Naam batayein, ya sport aur area, main check karta hoon.', 'کون سی سہولت؟ نام بتائیں، یا کھیل اور علاقہ، میں دیکھ لیتا ہوں۔'), actions: [discoverAction(c.lang)] },
      topic: { intent: 'book_venue' },
      retrieval: retrieval(),
      clarify: true,
    };
  }

  if (wantsAvailability) return availabilityAnswer(c, now, { ground, place, sport, dateResult, timeResult }, topic, run, retrieval);

  if (ground && wantsReviews) {
    const reviews = await run('reviews', groundReviews(c.db, ground.id));
    const text = reviews.length
      ? `${ground.name}, ${ratingText(ground, c.lang)}:\n${reviews.map((r) => `• ${r.rating}/5, ${r.by} (${r.date})${r.comment ? `: “${r.comment}”` : ''}`).join('\n')}`
      : t(c.lang, `${ground.name} has no reviews yet, so it has no rating.`, `${ground.name} ka abhi koi review nahi, is liye koi rating bhi nahi.`, `${ground.name} کا ابھی کوئی ریویو نہیں، اس لیے کوئی ریٹنگ بھی نہیں۔`);
    return { reply: { text, actions: [venueAction(c.lang, ground)] }, topic: { ...topic, intent: 'recommend_venue', ask: 'venue' }, retrieval: retrieval() };
  }

  if (wantsPrice) {
    const p = await run('prices', groundPrices(c.db, { ...(ground ? { groundId: ground.id } : {}), ...(sport ? { sport } : {}), ...(place ? { place } : {}) }));
    const scope = [sport, ground?.name ?? place].filter(Boolean).join(', ');
    if (!p.prices.length) {
      return {
        reply: { text: t(c.lang, `I couldn’t find any active courts${scope ? ` for ${scope}` : ''} with a price right now.`, `Is waqt${scope ? ` ${scope} ke liye` : ''} koi active court aur price nahi mili.`, `اس وقت${scope ? ` ${scope} کے لیے` : ''} کوئی فعال کورٹ اور قیمت نہیں ملی۔`), actions: [discoverAction(c.lang)] },
        topic: { ...topic, intent: 'pricing', ask: 'prices' },
        retrieval: retrieval(),
      };
    }
    const shown = p.prices.slice(0, 8);
    const lines = shown.map((x) => `• ${x.ground ? (ground ? '' : `${x.ground}, `) : ''}${x.court} (${x.sport}): ${pkr(x.pricePerHour)}/${t(c.lang, 'hour', 'ghanta', 'گھنٹہ')}`).join('\n');
    const more = p.prices.length > shown.length ? t(c.lang, `\n…and ${p.prices.length - shown.length} more.`, `\n…aur ${p.prices.length - shown.length} mazeed.`, `\n…اور ${p.prices.length - shown.length} مزید۔`) : '';
    const head = p.lowest === p.highest
      ? t(c.lang, `Current court price${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} an hour.`, `Court ki maujooda qeemat${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} fi ghanta.`, `کورٹ کی موجودہ قیمت${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} فی گھنٹہ۔`)
      : t(c.lang, `Current court prices${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} to ${pkr(p.highest!)} an hour.`, `Courts ki maujooda qeematein${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} se ${pkr(p.highest!)} fi ghanta.`, `کورٹس کی موجودہ قیمتیں${scope ? ` (${scope})` : ''}: ${pkr(p.lowest!)} سے ${pkr(p.highest!)} فی گھنٹہ۔`);
    const note = t(c.lang, 'A slot can cost more or less at peak or quiet times; the price shown on the slot is what you pay.', 'Peak ya khali waqt mein slot ki qeemat kam ya zyada ho sakti hai; slot par likhi qeemat hi deni hoti hai.', 'رش یا خالی وقت میں سلاٹ کی قیمت کم یا زیادہ ہو سکتی ہے؛ سلاٹ پر لکھی قیمت ہی ادا کرنی ہوتی ہے۔');
    return {
      reply: { text: `${head}\n${lines}${more}\n${note}`, actions: ground ? [venueAction(c.lang, ground)] : [{ label: t(c.lang, 'Cheapest first', 'Sab se sasta', 'سب سے سستا'), path: '/discover?sort=price_asc' }] },
      topic: { ...topic, intent: 'pricing', ask: 'prices' },
      retrieval: retrieval(),
    };
  }

  if (ground && !wantsRating) return groundAnswer(c, ground, topic, run, retrieval);

  // A list of venues: by sport and/or place, best rated, or just "which grounds are there".
  const sortByRating = wantsRating && !ground;
  const found = await run('venues', findGrounds(c.db, { ...(sport ? { sport } : {}), ...(place ? { place } : {}), sort: sortByRating ? 'rating' : 'recommended', limit: 6 }));
  const scope = [sport, place].filter(Boolean).join(t(c.lang, ' in ', ' ', ' '));
  if (sortByRating && !found.grounds.length) {
    const all = await run('venues', findGrounds(c.db, { ...(sport ? { sport } : {}), ...(place ? { place } : {}), limit: 6 }));
    const intro = found.unrated
      ? t(c.lang, `None of the ${found.unrated} matching venue${found.unrated === 1 ? ' has' : 's have'} reviews yet, so I can’t rank them by rating.`, `${found.unrated} milti julti venues mein se kisi ka abhi review nahi, is liye rating se tarteeb nahi de sakta.`, `${found.unrated} ملتی جلتی سہولیات میں سے کسی کا ابھی ریویو نہیں، اس لیے ریٹنگ سے ترتیب نہیں دے سکتا۔`)
      : t(c.lang, `I couldn’t find any approved venues${scope ? ` for ${scope}` : ''}.`, `${scope ? `${scope} ke liye ` : ''}koi approved venue nahi mili.`, `${scope ? `${scope} کے لیے ` : ''}کوئی منظور شدہ سہولت نہیں ملی۔`);
    return {
      reply: { text: all.grounds.length ? `${intro}\n${all.grounds.map((g, i) => groundLine(g, c.lang, i + 1)).join('\n')}` : intro, actions: [discoverAction(c.lang)] },
      topic: { ...topic, intent: 'recommend_venue', ask: 'venues', groundIds: all.grounds.map((g) => g.id) },
      retrieval: retrieval(),
    };
  }
  if (!found.grounds.length) {
    return {
      reply: { text: t(c.lang, `I couldn’t find any approved venues${scope ? ` for ${scope}` : ''} right now.`, `Is waqt${scope ? ` ${scope} ke liye` : ''} koi approved venue nahi mili.`, `اس وقت${scope ? ` ${scope} کے لیے` : ''} کوئی منظور شدہ سہولت نہیں ملی۔`), actions: [discoverAction(c.lang)] },
      topic: { ...topic, intent: 'recommend_venue', ask: 'venues' },
      retrieval: retrieval(),
    };
  }
  const head = sortByRating
    ? t(c.lang, `Best rated${scope ? ` (${scope})` : ''}, from real reviews:`, `Behtareen rating${scope ? ` (${scope})` : ''}, asal reviews se:`, `بہترین ریٹنگ${scope ? ` (${scope})` : ''}، اصل ریویوز سے:`)
    : t(c.lang, `Approved venues${scope ? ` (${scope})` : ''}:`, `Approved venues${scope ? ` (${scope})` : ''}:`, `منظور شدہ سہولیات${scope ? ` (${scope})` : ''}:`);
  const extra = [
    found.total > found.grounds.length ? t(c.lang, `…and ${found.total - found.grounds.length} more.`, `…aur ${found.total - found.grounds.length} mazeed.`, `…اور ${found.total - found.grounds.length} مزید۔`) : '',
    sortByRating && found.unrated ? t(c.lang, `${found.unrated} more have no reviews yet, so they aren’t ranked.`, `${found.unrated} ka abhi koi review nahi, is liye unhein rank nahi kiya.`, `${found.unrated} کا ابھی کوئی ریویو نہیں، اس لیے انہیں ترتیب نہیں دیا۔`) : '',
  ].filter(Boolean);
  return {
    reply: { text: [head, ...found.grounds.map((g, i) => groundLine(g, c.lang, i + 1)), ...extra].join('\n'), actions: found.grounds.slice(0, 3).map((g) => venueAction(c.lang, g)) },
    topic: { ...topic, intent: 'recommend_venue', ask: 'venues', groundIds: found.grounds.map((g) => g.id) },
    retrieval: retrieval(),
  };
}

type Run = <T>(name: string, p: Promise<T>) => Promise<T>;

// ------------------------------------------------------------------ open slots
async function availabilityAnswer(
  c: LiveInput,
  now: Clock,
  q: { ground: GroundFact | null; place: string | null; sport: string | null; dateResult: DateResult; timeResult: TimeResult },
  topic: LiveTopic,
  run: Run,
  retrieval: () => LiveAnswer['retrieval'],
): Promise<LiveAnswer> {
  let searched: { from: string; to: string } | null = null; // the days looked at, for "what about badminton instead?"
  const out = (reply: Reply, clarify = false): LiveAnswer => ({ reply, topic: { ...topic, intent: 'book_venue', ask: 'slots', ...(searched ?? {}) }, retrieval: retrieval(), ...(clarify ? { clarify } : {}) });
  const { dateResult: d, timeResult: tm } = q;

  const subject = { ground: q.ground?.name, place: q.place, sport: q.sport };
  if (d.kind === 'ambiguous') {
    // Nothing is looked up until the user picks. Each button sends the question again with its day; the days offered
    // stay in the topic for "what about the other day?".
    const days = d.options.every((o) => o.from === o.to) ? d.options.map((o) => o.from) : undefined;
    const answer = out(
      {
        text: t(c.lang, `Which day do you mean: ${d.options.map((o) => rangeLabel(o, c.lang)).join(' or ')}?`, `Kaunsa din: ${d.options.map((o) => rangeLabel(o, c.lang)).join(' ya ')}?`, `کون سا دن: ${d.options.map((o) => rangeLabel(o, c.lang)).join(' یا ')}؟`),
        actions: d.options.map((o) => ({ label: rangeLabel(o, c.lang), say: buttonSay(`${c.text} (${o.from})`, () => shortQuestion(c.lang, 'slots', subject, o.from)) })),
      },
      true,
    );
    if (days) answer.topic = { ...answer.topic, days };
    return answer;
  }
  if (d.kind === 'invalid') {
    return out({ text: t(c.lang, `“${d.text}” isn’t a real date. Which day do you mean?`, `“${d.text}” sahi tareekh nahi. Kaunsa din?`, `“${d.text}” درست تاریخ نہیں۔ کون سا دن؟`) }, true);
  }
  if (tm.kind === 'ambiguous') {
    // The button adds its window in brackets, which wins over the question's own words when it comes back (dates.ts).
    // (An en dash: "17:00-21:00" would read as the date "00-21".)
    const sayFor = (o: TimeWindow) => (o.startAfter && o.startBefore ? `(${o.startAfter}–${o.startBefore})` : o.startAfter ? `(after ${o.startAfter})` : `(before ${o.startBefore})`);
    const labels = tm.options.map(timeLabel);
    return out(
      {
        text: tm.choice
          ? t(c.lang, `Which time do you mean: ${labels.join(' or ')}?`, `Kaunsa waqt: ${labels.join(' ya ')}?`, `کون سا وقت: ${labels.join(' یا ')}؟`)
          : t(c.lang, `Morning or evening: ${labels.join(' or ')}?`, `Subah ya shaam: ${labels.join(' ya ')}?`, `صبح یا شام: ${labels.join(' یا ')}؟`),
        actions: tm.options.map((o) => ({ label: timeLabel(o), say: buttonSay(`${c.text} ${sayFor(o)}`, () => shortQuestion(c.lang, 'slots', subject, `${singleDay(d)} ${sayFor(o)}`)) })),
      },
      true,
    );
  }
  const range: DateRange = d.kind === 'range' ? d.range : { from: now.today, to: addDays(now.today, 6) };
  if (range.to < now.today) {
    return out({ text: t(c.lang, `${rangeLabel(range, c.lang)} has already passed (today is ${dayLabel(now.today, c.lang)}). Which day would you like?`, `${rangeLabel(range, c.lang)} guzar chuka hai (aaj ${dayLabel(now.today, c.lang)} hai). Kaunsa din chahiye?`, `${rangeLabel(range, c.lang)} گزر چکا ہے (آج ${dayLabel(now.today, c.lang)} ہے)۔ کون سا دن چاہیے؟`) }, true);
  }
  const window = tm.kind === 'window' ? tm.window : {};
  const booker = c.userId && (c.role === 'player' || c.role === 'team_captain') ? c.userId : undefined;
  const res = await run(
    'availability',
    availability(c.db, {
      from: range.from,
      to: range.to,
      ...window,
      ...(q.sport ? { sport: q.sport } : {}),
      ...(q.ground ? { groundId: q.ground.id } : q.place ? { place: q.place } : {}),
      ...(booker ? { bookerId: booker } : {}),
      limit: 8,
    }),
  );
  searched = { from: res.from, to: res.to };
  const what = [q.sport, q.ground?.name ?? q.place].filter(Boolean).join(t(c.lang, ' at ', ' ', ' '));
  const when = `${rangeLabel({ from: res.from, to: res.to }, c.lang)}${tm.kind === 'window' ? `, ${timeLabel(window)}` : ''}`;
  const checked = t(c.lang, `(Checked at ${hm(now.time)} Pakistan time; a slot is only held once you book it.)`, `(${hm(now.time)} baje check kiya; slot sirf booking ke baad aap ka hota hai.)`, `(${hm(now.time)} بجے دیکھا گیا؛ سلاٹ صرف بُکنگ کے بعد آپ کا ہوتا ہے۔)`);
  const shortened = res.rangeShortened ? t(c.lang, ` I looked at the first ${MAX_AVAILABILITY_DAYS} days.`, ` Main ne pehle ${MAX_AVAILABILITY_DAYS} din dekhe.`, ` میں نے پہلے ${MAX_AVAILABILITY_DAYS} دن دیکھے۔`) : '';
  const actions: Action[] = q.ground ? [venueAction(c.lang, q.ground, res.from)] : [discoverAction(c.lang)];

  if (!res.slots.length) {
    // Say so, and look a little further ahead so the user has something to go on.
    const from = addDays(res.to, 1);
    const later = await run('availability', availability(c.db, { from, to: addDays(from, MAX_AVAILABILITY_DAYS - 1), ...window, ...(q.sport ? { sport: q.sport } : {}), ...(q.ground ? { groundId: q.ground.id } : q.place ? { place: q.place } : {}), ...(booker ? { bookerId: booker } : {}), limit: 1 }));
    const next = later.slots[0];
    const days = DEFAULT_SETTINGS.advanceBookingDays;
    const beyond = range.from > addDays(now.today, days) ? t(c.lang, ` Venues only take bookings a limited number of days ahead (${days} unless the venue sets its own limit).`, ` Venues sirf kuch din pehle tak booking leti hain (${days} din, agar venue ne apni had na rakhi ho).`, ` سہولیات صرف چند دن پہلے تک بُکنگ لیتی ہیں (${days} دن، اگر سہولت نے اپنی حد مقرر نہ کی ہو)۔`) : '';
    const nextText = next
      ? t(c.lang, ` The next open slot I can see: ${dayLabel(next.date, c.lang)} ${hm(next.startTime)}, ${next.court} (${next.sport}) at ${next.ground}, ${pkr(next.price)}.`, ` Agla khali slot: ${dayLabel(next.date, c.lang)} ${hm(next.startTime)}, ${next.court} (${next.sport}), ${next.ground}, ${pkr(next.price)}.`, ` اگلا خالی سلاٹ: ${dayLabel(next.date, c.lang)} ${hm(next.startTime)}، ${next.court} (${next.sport})، ${next.ground}، ${pkr(next.price)}۔`)
      : t(c.lang, ` There are none in the ${MAX_AVAILABILITY_DAYS} days after that either.`, ` Us ke baad ${MAX_AVAILABILITY_DAYS} din mein bhi koi nahi.`, ` اس کے بعد ${MAX_AVAILABILITY_DAYS} دن میں بھی کوئی نہیں۔`);
    return out({
      text: `${t(c.lang, `No open slots${what ? ` for ${what}` : ''} on ${when}.`, `${when}${what ? ` ${what} ke liye` : ''} koi khali slot nahi.`, `${when}${what ? ` ${what} کے لیے` : ''} کوئی خالی سلاٹ نہیں۔`)}${shortened}${nextText}${beyond} ${checked}`,
      actions,
    });
  }
  const more = res.total > res.slots.length ? `\n${t(c.lang, `…and ${res.total - res.slots.length} more.`, `…aur ${res.total - res.slots.length} mazeed.`, `…اور ${res.total - res.slots.length} مزید۔`)}` : '';
  const head = t(c.lang, `Open slots${what ? ` for ${what}` : ''} on ${when}:`, `${when}${what ? ` ${what} ke liye` : ''} khali slots:`, `${when}${what ? ` ${what} کے لیے` : ''} خالی سلاٹس:`);
  return out({ text: `${head}${shortened}\n${res.slots.map((s) => slotLine(s, c.lang, !q.ground)).join('\n')}${more}\n${checked}`, actions });
}

// ------------------------------------------------------------------ one venue
async function groundAnswer(c: LiveInput, ground: GroundFact, topic: LiveTopic, run: Run, retrieval: () => LiveAnswer['retrieval']): Promise<LiveAnswer> {
  const d = await run('venue details', groundDetail(c.db, ground.id));
  if (!d) return { reply: { text: t(c.lang, `${ground.name} isn’t listed on Matchify right now.`, `${ground.name} is waqt Matchify par listed nahi.`, `${ground.name} اس وقت Matchify پر درج نہیں۔`) }, topic, retrieval: retrieval() };
  const where = d.area && d.area !== d.region ? `${d.area}, ${d.region}` : d.region;
  const courts = d.courtList.map((x) => `• ${x.name} (${x.sport}${x.indoor ? t(c.lang, ', indoor', ', indoor', '، اندرونی') : ''}): ${pkr(x.pricePerHour)}/${t(c.lang, 'hour', 'ghanta', 'گھنٹہ')}`).join('\n');
  const r = d.rules;
  const rules = t(
    c.lang,
    `Booking rules: ${r.autoConfirm ? 'bookings are confirmed straight away' : 'the venue confirms each booking'}; ${r.freeCancellationHours ? `free cancellation up to ${r.freeCancellationHours} hours before` : 'no free cancellation'}; bookable up to ${r.advanceBookingDays} days ahead${r.requireAdvancePayment ? '; payment up front (no cash)' : ''}.`,
    `Booking rules: ${r.autoConfirm ? 'booking foran confirm hoti hai' : 'venue har booking confirm karti hai'}; ${r.freeCancellationHours ? `${r.freeCancellationHours} ghante pehle tak free cancel` : 'free cancellation nahi'}; ${r.advanceBookingDays} din pehle tak booking${r.requireAdvancePayment ? '; pehle payment (cash nahi)' : ''}.`,
    `بُکنگ کے اصول: ${r.autoConfirm ? 'بُکنگ فوراً تصدیق ہوتی ہے' : 'سہولت ہر بُکنگ کی تصدیق کرتی ہے'}؛ ${r.freeCancellationHours ? `${r.freeCancellationHours} گھنٹے پہلے تک مفت منسوخی` : 'مفت منسوخی نہیں'}؛ ${r.advanceBookingDays} دن پہلے تک بُکنگ${r.requireAdvancePayment ? '؛ پیشگی ادائیگی (نقد نہیں)' : ''}۔`,
  );
  const desc = d.description ? `\n${d.description}` : '';
  return {
    reply: { text: `${d.name} (${where}), ${ratingText(d, c.lang)}.${desc}\n${courts}\n${rules}`, actions: [venueAction(c.lang, d)] },
    topic: { ...topic, groundId: d.id, intent: 'book_venue', ask: 'venue' },
    retrieval: retrieval(),
  };
}

// ------------------------------------------------------------------ the user's own bookings and payments
async function bookingsAnswer(c: LiveInput, now: Clock, raw: string, run: Run, lookups: string[]): Promise<LiveAnswer> {
  const uid = c.userId!;
  const ref = /\bbk-?\s?(\d{5,})\b/.exec(raw)?.[0]?.replace(/\s/g, '');
  const date = resolveDate(c.text, now.today, 'any' satisfies Direction);
  const base = (reply: Reply, clarify = false): LiveAnswer => ({ reply, topic: { intent: 'my_bookings' }, retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] }, ...(clarify ? { clarify } : {}) });
  if (date.kind === 'ambiguous') {
    return base(
      {
        text: t(c.lang, `Which day do you mean: ${date.options.map((o) => rangeLabel(o, c.lang)).join(' or ')}?`, `Kaunsa din: ${date.options.map((o) => rangeLabel(o, c.lang)).join(' ya ')}?`, `کون سا دن: ${date.options.map((o) => rangeLabel(o, c.lang)).join(' یا ')}؟`),
        actions: date.options.map((o) => ({ label: rangeLabel(o, c.lang), say: buttonSay(`${c.text} (${o.from})`, () => t(c.lang, `My bookings on ${o.from}`, `Meri bookings ${o.from}`, `میری بُکنگز ${o.from}`)) })),
      },
      true,
    );
  }
  const cancelledOnly = /\bcancel+ed\b|\bcancel ho\b|منسوخ/.test(raw);
  const past = PAST.test(raw) || (date.kind === 'range' && date.range.to < now.today);
  const scope = ref || date.kind === 'range' || cancelledOnly ? 'all' : past ? 'past' : 'upcoming';
  const res = await run('my bookings', myBookings(c.db, uid, { scope, ...(ref ? { booking: ref } : {}), limit: 25 }));
  let list = res.bookings;
  if (date.kind === 'range') list = list.filter((b) => b.date >= date.range.from && b.date <= date.range.to);
  if (cancelledOnly) list = list.filter((b) => b.status === 'cancelled');
  const actions: Action[] = [{ label: t(c.lang, 'My bookings', 'Meri bookings', 'میری بُکنگز'), path: '/my-bookings' }];
  if (!list.length) {
    const what = ref
      ? t(c.lang, `I can’t find a booking ${ref.toUpperCase()} on your account.`, `Aap ke account mein booking ${ref.toUpperCase()} nahi mili.`, `آپ کے اکاؤنٹ میں بُکنگ ${ref.toUpperCase()} نہیں ملی۔`)
      : date.kind === 'range'
        ? t(c.lang, `You have no bookings on ${rangeLabel(date.range, c.lang)}.`, `${rangeLabel(date.range, c.lang)} ko aap ki koi booking nahi.`, `${rangeLabel(date.range, c.lang)} کو آپ کی کوئی بُکنگ نہیں۔`)
        : cancelledOnly
          ? t(c.lang, 'You have no cancelled bookings.', 'Aap ki koi cancel booking nahi.', 'آپ کی کوئی منسوخ بُکنگ نہیں۔')
          : scope === 'past'
            ? t(c.lang, 'You have no past bookings yet.', 'Aap ki koi purani booking nahi.', 'آپ کی کوئی پرانی بُکنگ نہیں۔')
            : t(c.lang, 'You have no upcoming bookings.', 'Aap ki koi upcoming booking nahi hai.', 'آپ کی کوئی آنے والی بُکنگ نہیں ہے۔');
    return base({ text: what, actions: [...actions, discoverAction(c.lang)] });
  }
  const shown = list.slice(0, 5);
  const head = scope === 'upcoming' ? t(c.lang, 'Your upcoming bookings:', 'Aap ki agli bookings:', 'آپ کی آنے والی بُکنگز:') : t(c.lang, 'Your bookings:', 'Aap ki bookings:', 'آپ کی بُکنگز:');
  const lines = shown.map((b) => {
    const why = b.cancellationReason ? t(c.lang, ` (reason: “${b.cancellationReason}”)`, ` (wajah: “${b.cancellationReason}”)`, ` (وجہ: “${b.cancellationReason}”)`) : '';
    const free = b.freeCancellationHours !== undefined ? t(c.lang, `; free cancellation up to ${b.freeCancellationHours} hours before`, `; ${b.freeCancellationHours} ghante pehle tak free cancel`, `؛ ${b.freeCancellationHours} گھنٹے پہلے تک مفت منسوخی`) : '';
    return `${bookingLine(b, c.lang)}${why}${free}`;
  });
  const more = list.length > shown.length ? t(c.lang, `…and ${list.length - shown.length} more on the My bookings page.`, `…aur ${list.length - shown.length} mazeed, My bookings page par.`, `…اور ${list.length - shown.length} مزید، My bookings صفحے پر۔`) : '';
  return base({ text: [head, ...lines, more].filter(Boolean).join('\n'), actions });
}

async function paymentsAnswer(c: LiveInput, now: Clock, run: Run, lookups: string[]): Promise<LiveAnswer> {
  const ref = /\bbk-?\s?(\d{5,})\b/i.exec(c.text)?.[0]?.replace(/\s/g, '');
  const res = await run('my payments', myPayments(c.db, c.userId!, { ...(ref ? { booking: ref } : {}), limit: 25 }));
  const pending = res.payments.filter((p) => p.status === 'pending');
  const pendingSum = pending.reduce((s, p) => s + p.amount, 0);
  const shown = res.payments.slice(0, 5);
  const lines = shown.map((p) => `• ${p.bookingReference} (${p.ground}, ${dayLabel(p.date, c.lang)}): ${pkr(p.amount)}, ${paymentText(p.status, p.method, c.lang)}`);
  const simulated = shown.some((p) => p.method === 'wallet')
    ? t(c.lang, 'Wallet money is simulated in this version of Matchify: no real money was charged.', 'Is version mein wallet ka paisa simulated hai: koi asal paisa nahi kata.', 'اس ورژن میں والٹ کی رقم فرضی ہے: کوئی اصل رقم نہیں کٹی۔')
    : '';
  const text = !res.payments.length
    ? ref
      ? t(c.lang, `I can’t find a booking ${ref.toUpperCase()} on your account.`, `Aap ke account mein booking ${ref.toUpperCase()} nahi mili.`, `آپ کے اکاؤنٹ میں بُکنگ ${ref.toUpperCase()} نہیں ملی۔`)
      : t(c.lang, 'You have no payments yet, and 0 pending payments.', 'Aap ki abhi koi payment nahi, aur 0 pending payments.', 'آپ کی ابھی کوئی ادائیگی نہیں، اور 0 زیرِ التوا ادائیگیاں۔')
    : [
        ref ? '' : t(c.lang, `You have ${pending.length} pending payment${pending.length === 1 ? '' : 's'}${pending.length ? ` (${pkr(pendingSum)})` : ''}.`, `Aap ki ${pending.length} pending payments${pending.length ? ` (${pkr(pendingSum)})` : ''} hain.`, `آپ کی ${pending.length} زیرِ التوا ادائیگیاں${pending.length ? ` (${pkr(pendingSum)})` : ''} ہیں۔`),
        ...lines,
        simulated,
      ].filter(Boolean).join('\n');
  return {
    reply: { text, actions: [{ label: t(c.lang, 'Payments', 'Payments', 'ادائیگیاں'), path: '/payments' }, { label: 'Wallet', path: '/wallet' }] },
    topic: { intent: 'payment_history' },
    retrieval: { asOf: now.asOf, lookups: [...new Set(lookups)] },
  };
}

// ------------------------------------------------------------------ for the language model
/**
 * The live facts every model prompt gets (date and where venues are), so the model never falls back on what it
 * remembers. No ids, contact details or other users' data.
 */
export async function liveContext(db: Queryable): Promise<{ lines: string[]; asOf: string; grounding: Omit<Grounding, 'sources'> }> {
  const [now, cat, names, cities] = await Promise.all([clock(db), catalogue(db), venueNames(db), registeredCities(db)]);
  const lines = [
    `Today is ${dayLabel(now.today)}, ${hm(now.time)} Pakistan time (PKT). Resolve "today", "tomorrow", "kal" and weekdays from this date.`,
    cat.totalGrounds
      ? `Approved venues on Matchify right now: ${cat.totalGrounds}, in ${cat.locations.map((l) => `${l.region} (${l.grounds})`).join(', ')}.`
      : 'There are no approved venues on Matchify right now.',
    cat.sportsOffered.length ? `Sports with at least one approved venue right now: ${cat.sportsOffered.map((s) => s.name).join(', ')}.` : 'No sport has an approved venue right now.',
    ...(cat.sportsNotYetOffered.length ? [`Sports listed but not offered by any venue yet: ${cat.sportsNotYetOffered.join(', ')}.`] : []),
    'Prices, open slots, ratings and the user’s bookings are NOT in this data: for those, tell the user to ask about a specific venue, sport, place or day (the assistant then checks them live), or to look in Discover. Never state them from memory or from earlier in the conversation.',
  ];
  return {
    lines,
    asOf: now.asOf,
    grounding: {
      venueNames: names,
      places: cat.locations.flatMap((l) => [l.region, ...l.areas]),
      knownCities: cities,
      offeredSports: cat.sportsOffered.map((s) => s.name),
      weekday: now.weekday,
    },
  };
}
