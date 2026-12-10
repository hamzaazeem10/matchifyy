/*
 * Dates and times in a message, in English, Roman Urdu and Urdu, resolved against Matchify's own calendar (today from
 * app_now(), Pakistan time). Nothing is guessed: when an expression can mean two things ("kal" is both yesterday and
 * tomorrow, "05/06" is 5 June or 6 May, "8 baje" is morning or evening, "next Friday" is this coming one or the one
 * after), the result is `ambiguous` with the options, and the assistant asks.
 */

export type Direction = 'future' | 'past' | 'any';

export interface DateRange {
  from: string;
  to: string;
}

export type DateResult = { kind: 'none' } | { kind: 'range'; range: DateRange } | { kind: 'ambiguous'; options: DateRange[] } | { kind: 'invalid'; text: string };

export interface TimeWindow {
  /** Slots starting at or after (HH:MM). */
  startAfter?: string;
  /** Slots starting before (HH:MM). */
  startBefore?: string;
}

/** `choice`: the user named the options ("6pm or 8pm"); otherwise one hour could be morning or evening ("8 baje"). */
export type TimeResult = { kind: 'none' } | { kind: 'window'; window: TimeWindow } | { kind: 'ambiguous'; options: TimeWindow[]; choice?: boolean };

// ------------------------------------------------------------------ calendar arithmetic (UTC, no time-zone drift)
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => {
  const d = toDate(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (day: string) => toDate(day).getUTCDay();
const single = (day: string): DateRange => ({ from: day, to: day });

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? iso(dt) : null;
}

/** A day and month without a year: the next one from today (or the last one, for questions about the past). */
function withYear(today: string, m: number, d: number, direction: Direction): string | null {
  const y = Number(today.slice(0, 4));
  const thisYear = validDate(y, m, d);
  if (direction === 'past') {
    if (thisYear && thisYear <= today) return thisYear;
    return validDate(y - 1, m, d);
  }
  if (thisYear && thisYear >= today) return thisYear;
  // Already passed this year (or 29 February in a common year): next year's. "5 Jan" on 31 December is next month.
  return validDate(y + 1, m, d) ?? (direction === 'any' ? thisYear : null);
}

// ------------------------------------------------------------------ vocabulary
const MONTHS: [RegExp, number][] = [
  [/jan(uary)?|جنوری/, 1], [/feb(ruary)?|فروری/, 2], [/mar(ch)?|مارچ/, 3], [/apr(il)?|اپریل/, 4], [/may|مئی/, 5], [/june?|جون/, 6],
  [/july?|جولائی/, 7], [/aug(ust)?|اگست/, 8], [/sep(t(ember)?)?|ستمبر/, 9], [/oct(ober)?|اکتوبر/, 10], [/nov(ember)?|نومبر/, 11], [/dec(ember)?|دسمبر/, 12],
];
const MONTH_WORD = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|جنوری|فروری|مارچ|اپریل|مئی|جون|جولائی|اگست|ستمبر|اکتوبر|نومبر|دسمبر)';
const monthOf = (w: string) => MONTHS.find(([re]) => new RegExp(`^(${re.source})$`).test(w))?.[1] ?? null;

// Weekday names; Urdu "ہفتہ" (Saturday, but also "week") only counts when it isn't "this/next/last week".
const WEEKDAYS: [RegExp, number][] = [
  [/\b(sunday|sun|itwar|itwaar|aitwar)\b|اتوار/, 0],
  [/\b(monday|mon|peer|pir|somwar|somvar)\b|پیر|سوموار/, 1],
  [/\b(tuesday|tue|tues|mangal|mangalwar)\b|منگل/, 2],
  [/\b(wednesday|wed|budh|budhwar)\b|بدھ/, 3],
  [/\b(thursday|thu|thur|thurs|jumerat|jumeraat|jummerat|jumeraat)\b|جمعرات/, 4],
  [/\b(friday|fri|juma|jumma|jummah|jumah)\b|جمعہ(?!رات)/, 5],
  [/\b(saturday|sat|sanichar)\b|(?<!(اس|اگلے|اگلا|پچھلے|پچھلا)\s?)ہفت(ہ|ے)(?!\s?(بعد|میں))/, 6],
];

const PAST_MARKERS = /\b(tha|thi|thay|thy|hua|hui|huwa|hue|gaya|gayi|gaye|gya|kiya|kia|khela|kheli|khele|was|were|did|played|booked|yesterday|ago|pichl[ae]|guzr[ae])\b|تھا|تھی|تھے|ہوا|ہوئی|گیا|گئی|کھیلا|پچھل/;
// Tense, not topic: "booking" or "slot" says nothing about whether "kal" is yesterday or tomorrow.
const FUTURE_MARKERS = /\b(hoga|hogi|honge|ga|gi|ge|milega|milegi|milenge|karna|karni|karunga|karungi|chahiye|chahta|chahti|available|khali|khaali|free|will|aayenge|ayenge|khelna|khelenge)\b|گا|گی|گے|خالی|دستیاب|چاہیے|کھیلنا|کرنی|کرنا/;

/** "X or Y", "X ya Y", "X یا Y": the parts of a message that offers a choice (two to four), or null. */
function alternatives(t: string): string[] | null {
  const parts = t.split(/\s+(?:or|ya)\s+|\s+یا\s+/);
  return parts.length >= 2 && parts.length <= 4 ? parts : null;
}

/** Urdu-Indic and Arabic-Indic digits as ASCII; lower case. */
export function normaliseText(text: string): string {
  return text
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .toLowerCase();
}

function relativeDay(t: string, today: string, word: RegExp, n: number, direction: Direction): DateResult | null {
  if (!word.test(t)) return null;
  const future = single(addDays(today, n));
  const past = single(addDays(today, -n));
  if (direction === 'future') return { kind: 'range', range: future };
  if (direction === 'past') return { kind: 'range', range: past };
  const pastHint = PAST_MARKERS.test(t);
  const futureHint = FUTURE_MARKERS.test(t);
  if (pastHint && !futureHint) return { kind: 'range', range: past };
  if (futureHint && !pastHint) return { kind: 'range', range: future };
  return { kind: 'ambiguous', options: [past, future] };
}

/**
 * The date or dates a message talks about. `direction` says which way an open expression points: availability asks
 * about the future, booking history may be either.
 */
export function resolveDate(text: string, today: string, direction: Direction = 'any'): DateResult {
  const t = normaliseText(text);

  // 2026-12-25
  const isoMatch = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t);
  if (isoMatch) {
    const d = validDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return d ? { kind: 'range', range: single(d) } : { kind: 'invalid', text: isoMatch[0] };
  }
  // "Today or tomorrow?", "kal ya parson", "25 Dec or 26 Dec", "tomorrow or Saturday": each part is read on its own
  // (with the whole message's tense), and when they name different days the user is choosing: ask. Two or more
  // weekdays alone are handled below (where "last" and "next" apply to each of them).
  const parts = WEEKDAYS.filter(([re]) => re.test(t)).length < 2 ? alternatives(t) : null;
  if (parts) {
    const tense: Direction = direction !== 'any' ? direction : FUTURE_MARKERS.test(t) && !PAST_MARKERS.test(t) ? 'future' : PAST_MARKERS.test(t) && !FUTURE_MARKERS.test(t) ? 'past' : 'any';
    const dated = parts.map((p) => resolveDate(p, today, tense)).filter((r) => r.kind !== 'none');
    const days = dated.flatMap((r) => (r.kind === 'range' && r.range.from === r.range.to ? [r.range.from] : []));
    if (dated.length >= 2 && days.length === dated.length && new Set(days).size >= 2) return { kind: 'ambiguous', options: [...new Set(days)].map(single) };
  }
  // 25/12, 25-12-2026, 5/6 (day first, as in Pakistan; when both could be the month, ask)
  const numeric = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b(?!\s*(?:am|pm|baje))/.exec(t);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const year = numeric[3] ? (numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3])) : null;
    const make = (d: number, m: number) => (year ? validDate(year, m, d) : withYear(today, m, d, direction));
    const dayFirst = make(a, b);
    const monthFirst = a !== b && a <= 12 && b <= 12 ? make(b, a) : null;
    if (dayFirst && monthFirst) return { kind: 'ambiguous', options: [single(dayFirst), single(monthFirst)] };
    if (dayFirst) return { kind: 'range', range: single(dayFirst) };
    return { kind: 'invalid', text: numeric[0] };
  }
  // 25 Dec, 25th December 2026, Dec 25, 25 دسمبر
  const dayMonth = new RegExp(`(?:^|[^\\d])(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_WORD}(?![a-z])(?:,?\\s*(\\d{4}))?`).exec(t);
  const monthDay = new RegExp(`(?<![a-z])${MONTH_WORD}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s*(\\d{4}))?`).exec(t);
  const md = dayMonth ? { d: Number(dayMonth[1]), m: monthOf(dayMonth[2]!), y: dayMonth[3] } : monthDay ? { d: Number(monthDay[2]), m: monthOf(monthDay[1]!), y: monthDay[3] } : null;
  if (md && md.m) {
    const d = md.y ? validDate(Number(md.y), md.m, md.d) : withYear(today, md.m, md.d, direction);
    return d ? { kind: 'range', range: single(d) } : { kind: 'invalid', text: (dayMonth ?? monthDay)![0].trim() };
  }

  // Relative days.
  if (/\b(day after tomorrow|overmorrow)\b/.test(t)) return { kind: 'range', range: single(addDays(today, 2)) };
  if (/\bday before yesterday\b/.test(t)) return { kind: 'range', range: single(addDays(today, -2)) };
  const parson = relativeDay(t, today, /\b(parson|parso|parsun|parsoon|parsun)\b|پرسوں|پرسو/, 2, direction);
  if (parson) return parson;
  if (/\b(tomorrow|tmrw|tmr|tomorow)\b/.test(t)) return { kind: 'range', range: single(addDays(today, 1)) };
  if (/\byesterday\b/.test(t)) return { kind: 'range', range: single(addDays(today, -1)) };
  const kal = relativeDay(t, today, /\b(kal|kl)\b|(?<![\u0600-\u06ff])کل(?![\u0600-\u06ff])/, 1, direction);
  if (kal) return kal;
  if (/\b(today|tonight|aaj|aj|abhi|now)\b|(?<![\u0600-\u06ff])آج(?![\u0600-\u06ff])/.test(t)) return { kind: 'range', range: single(today) };
  const inDays = /\b(?:in\s+(\d{1,2})\s+days?|(\d{1,2})\s+din\s+(?:baad|bad|mein|main))\b/.exec(t);
  if (inDays) return { kind: 'range', range: single(addDays(today, Number(inDays[1] ?? inDays[2]))) };

  // Weeks and weekends.
  const dow = weekdayOf(today);
  const toSunday = (7 - dow) % 7;
  if (/\b(next week|agle hafte|agla hafta|aglay haftay)\b|اگلے ہفتے|اگلا ہفتہ/.test(t)) {
    const monday = addDays(today, toSunday + 1);
    return { kind: 'range', range: { from: monday, to: addDays(monday, 6) } };
  }
  if (/\b(this week|is hafte|is haftay|iss hafte)\b|اس ہفتے/.test(t)) return { kind: 'range', range: { from: today, to: addDays(today, toSunday) } };
  if (/\b(this weekend|weekend|is weekend)\b|ویک اینڈ/.test(t)) {
    if (dow === 0) return { kind: 'range', range: single(today) };
    const saturday = addDays(today, (6 - dow + 7) % 7);
    return { kind: 'range', range: { from: saturday, to: addDays(saturday, 1) } };
  }

  // Several different weekdays. A span ("Friday to Sunday", "juma se itwar tak", or two days in a row joined by "and")
  // is one range. Otherwise ("Friday or Saturday?", "juma ya hafta", "جمعہ یا ہفتہ") the user is choosing, or hasn't
  // said which: ask, with the days in the order they were named. "Last" and "next" apply to each day.
  const named = WEEKDAYS.flatMap(([re, day]) => {
    const m = re.exec(t);
    return m ? [{ day, at: m.index, end: m.index + m[0].length }] : [];
  }).sort((a, b) => a.at - b.at);
  if (named.length >= 2) {
    const last = /\b(last|pichl[ae]|guzisht[ae])\s/.test(t) || /پچھل[ےا]\s?/.test(t);
    const next = /\b(next|agl[ae]|aane wal[ae])\s/.test(t) || /اگل[ےا]\s?/.test(t);
    const dateOf = (day: number) => {
      const ahead = (day - dow + 7) % 7;
      if (last) return addDays(today, ahead === 0 ? -7 : ahead - 7);
      if (direction === 'past') return addDays(today, ahead === 0 ? 0 : ahead - 7);
      return addDays(today, next && ahead === 0 ? 7 : ahead);
    };
    const [first, second] = [named[0]!, named[1]!];
    const between = t.slice(first.end, second.at);
    if (named.length === 2) {
      const from = dateOf(first.day);
      let to = dateOf(second.day);
      while (to < from) to = addDays(to, 7);
      if (/\b(to|till|until|through|thru|se)\b|سے|[-–]/.test(between)) return { kind: 'range', range: { from, to } };
      if (/\b(and|aur)\b|&|اور/.test(between) && to <= addDays(from, 1)) return { kind: 'range', range: { from, to } };
    }
    return { kind: 'ambiguous', options: named.map((n) => single(dateOf(n.day))) };
  }

  // Weekdays.
  for (const [re, day] of WEEKDAYS) {
    if (!re.test(t)) continue;
    const ahead = (day - dow + 7) % 7; // 0 = today
    if (/\b(last|pichl[ae]|guzisht[ae])\s/.test(t) || /پچھل[ےا]\s?/.test(t)) return { kind: 'range', range: single(addDays(today, ahead === 0 ? -7 : ahead - 7)) };
    if (direction === 'past') return { kind: 'range', range: single(addDays(today, ahead === 0 ? 0 : ahead - 7)) };
    if (/\b(next|agl[ae]|aane wal[ae])\s/.test(t) || /اگل[ےا]\s?/.test(t)) {
      // "Next Friday": the coming one or the one after it? Ask, unless today is Friday (then it can only be in 7 days).
      const coming = addDays(today, ahead === 0 ? 7 : ahead);
      return ahead === 0 ? { kind: 'range', range: single(coming) } : { kind: 'ambiguous', options: [single(coming), single(addDays(coming, 7))] };
    }
    return { kind: 'range', range: single(addDays(today, ahead)) };
  }
  return { kind: 'none' };
}

// ------------------------------------------------------------------ times
const hh = (h: number, m = 0) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const hourWindow = (h: number, m = 0): TimeWindow => ({ startAfter: hh(h, m), startBefore: h >= 23 ? '23:59' : hh(h + 1, m) });

const PARTS: [RegExp, TimeWindow][] = [
  [/\b(morning|subah|subha|sobh)\b|صبح/, { startAfter: '06:00', startBefore: '12:00' }],
  [/\b(afternoon|dopahar|dopehar|dupahar)\b|دوپہر/, { startAfter: '12:00', startBefore: '17:00' }],
  [/\b(evening|shaam|sham|shām)\b|شام/, { startAfter: '17:00', startBefore: '21:00' }],
  [/\b(night|tonight|raat|rat)\b|رات/, { startAfter: '19:00', startBefore: '23:59' }],
];

/** The time of day a message talks about: a specific hour, before/after an hour, or a part of the day. */
export function resolveTime(text: string): TimeResult {
  const t = normaliseText(text);
  // A time a button chose, in brackets: "(20:00)", "(17:00–21:00)", "(after 18:00)". It wins over the words of the
  // question it was added to ("morning or evening? (17:00–21:00)").
  const chosen = /\((after |before )?([01]\d|2[0-3]):([0-5]\d)(?:–([01]\d|2[0-3]):([0-5]\d))?\)/.exec(t);
  if (chosen) {
    const at = `${chosen[2]}:${chosen[3]}`;
    if (chosen[1] === 'after ') return { kind: 'window', window: { startAfter: at } };
    if (chosen[1] === 'before ') return { kind: 'window', window: { startBefore: at } };
    return { kind: 'window', window: chosen[4] ? { startAfter: at, startBefore: `${chosen[4]}:${chosen[5]}` } : hourWindow(Number(chosen[2]), Number(chosen[3])) };
  }
  // "6pm or 8pm?", "subah ya shaam", "صبح یا شام": different times named as a choice: ask.
  const parts = alternatives(t);
  if (parts) {
    const found = parts.map((p) => resolveTime(p)).filter((r) => r.kind !== 'none');
    const windows = found.flatMap((r) => (r.kind === 'window' ? [r.window] : []));
    const distinct = [...new Map(windows.map((w) => [`${w.startAfter}|${w.startBefore}`, w])).values()];
    if (found.length >= 2 && windows.length === found.length && distinct.length >= 2) return { kind: 'ambiguous', options: distinct, choice: true };
  }
  const part = PARTS.find(([re]) => re.test(t))?.[1];
  const pm = /\b(evening|shaam|sham|raat|night|tonight|dopahar|afternoon)\b|شام|رات|دوپہر/.test(t);
  const am = /\b(morning|subah|subha)\b|صبح/.test(t);

  // 8pm, 8:30 am, 20:00
  const clock = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/.exec(t) ?? /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t);
  // 8 baje, at 8, 8 bjay, ۸ بجے
  const loose = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:baje|bajay|bjay|bje|o'?clock)\b/.exec(t) ?? /(\d{1,2})\s*بجے/.exec(t) ?? /\bat\s+(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:days?|din|pm|am|:))/.exec(t);

  let hour: number | null = null;
  let minute = 0;
  let candidates: number[] = [];
  const found = clock ?? loose;
  // "after 6pm", "6 baje ke baad", "5 baje se pehle", "شام 6 بجے کے بعد": only words right next to the time count.
  const near = found ? { before: t.slice(Math.max(0, found.index - 12), found.index), after: t.slice(found.index + found[0].length, found.index + found[0].length + 16) } : { before: '', after: '' };
  const after = /\bafter\s*$/.test(near.before) || /^\s*(ke |se |k )?(baad|bad)\b/.test(near.after) || /^\s*(کے )?بعد/.test(near.after);
  const before = /\bbefore\s*$/.test(near.before) || /^\s*(se |say |s )?(pehle|pehlay|tak)\b/.test(near.after) || /^\s*(سے )?(پہلے|تک)/.test(near.after);
  if (clock) {
    hour = Number(clock[1]);
    minute = clock[2] ? Number(clock[2]) : 0;
    const suffix = clock[3]?.replace(/\./g, '');
    if (suffix === 'pm' && hour < 12) hour += 12;
    if (suffix === 'am' && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) hour = null;
  } else if (loose) {
    const h = Number(loose[1]);
    minute = loose[2] ? Number(loose[2]) : 0;
    if (h >= 13 && h <= 23) hour = h;
    else if (h >= 1 && h <= 12) {
      if (pm) hour = h === 12 ? 12 : h + 12;
      else if (am) hour = h === 12 ? 0 : h;
      else candidates = [h === 12 ? 0 : h, h === 12 ? 12 : h + 12];
    }
  }

  const shape = (h: number, m: number): TimeWindow => (after ? { startAfter: hh(h, m) } : before ? { startBefore: hh(h, m) } : hourWindow(h, m));

  if (candidates.length) return { kind: 'ambiguous', options: candidates.map((h) => shape(h, minute)) };
  if (hour !== null) return { kind: 'window', window: shape(hour, minute) };
  if (part) return { kind: 'window', window: part };
  return { kind: 'none' };
}

// ------------------------------------------------------------------ labels
const WEEKDAY_NAMES = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  'ur-roman': ['Itwar', 'Peer', 'Mangal', 'Budh', 'Jumeraat', 'Juma', 'Hafta'],
  ur: ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'],
} as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thursday 10 Dec 2026" (weekday in the user's language; the date itself stays unambiguous). */
export function dayLabel(day: string, lang: 'en' | 'ur' | 'ur-roman' = 'en'): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${WEEKDAY_NAMES[lang][weekdayOf(day)]} ${d} ${MONTH_NAMES[m! - 1]} ${y}`;
}

export function rangeLabel(r: DateRange, lang: 'en' | 'ur' | 'ur-roman' = 'en'): string {
  return r.from === r.to ? dayLabel(r.from, lang) : `${dayLabel(r.from, lang)} – ${dayLabel(r.to, lang)}`;
}

/** "8:00 PM", "after 6:00 PM", "6:00 AM – 12:00 PM". */
export function timeLabel(w: TimeWindow): string {
  const f = (v: string) => {
    const [h = 0, m = 0] = v.split(':').map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  if (w.startAfter && w.startBefore) return `${f(w.startAfter)} – ${f(w.startBefore)}`;
  if (w.startAfter) return `after ${f(w.startAfter)}`;
  if (w.startBefore) return `before ${f(w.startBefore)}`;
  return '';
}
