import { describe, expect, it } from 'vitest';
import { dayLabel, resolveDate, resolveTime } from '../src/assistant/dates.js';

/*
 * Dates and times in English, Roman Urdu and Urdu, resolved against a fixed "today" (the assistant passes app_now()'s
 * Pakistan date). 2026-12-08 is a Tuesday; 2026-12-31 is a Thursday.
 */

const TUE = '2026-12-08';
const NYE = '2026-12-31';
const day = (d: string) => ({ kind: 'range', range: { from: d, to: d } });
const span = (from: string, to: string) => ({ kind: 'range', range: { from, to } });
const either = (...days: string[]) => ({ kind: 'ambiguous', options: days.map((d) => ({ from: d, to: d })) });

describe('relative days', () => {
  it('today, tomorrow and yesterday in three languages', () => {
    for (const t of ['today', 'aaj', 'آج کوئی سلاٹ ہے؟', 'tonight']) expect(resolveDate(t, TUE), t).toEqual(day(TUE));
    expect(resolveDate('tomorrow', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('yesterday', TUE)).toEqual(day('2026-12-07'));
    expect(resolveDate('day after tomorrow', TUE)).toEqual(day('2026-12-10'));
  });

  it('"kal" and "parson" go forwards for availability and backwards for things that happened', () => {
    expect(resolveDate('kal slot khali hai?', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('کل کوئی سلاٹ خالی ہے؟', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('kal', TUE, 'future')).toEqual(day('2026-12-09'));
    expect(resolveDate('kal meri booking thi', TUE)).toEqual(day('2026-12-07'));
    expect(resolveDate('کل میری بکنگ تھی', TUE)).toEqual(day('2026-12-07'));
    expect(resolveDate('parson court book karna hai', TUE)).toEqual(day('2026-12-10'));
    expect(resolveDate('پرسوں', TUE, 'future')).toEqual(day('2026-12-10'));
    expect(resolveDate('parson khela tha', TUE)).toEqual(day('2026-12-06'));
  });

  it('asks when "kal" could be either', () => {
    expect(resolveDate('kal meri booking', TUE)).toEqual(either('2026-12-07', '2026-12-09'));
    expect(resolveDate('parson wali booking', TUE)).toEqual(either('2026-12-06', '2026-12-10'));
  });

  it('in N days', () => {
    expect(resolveDate('in 3 days', TUE)).toEqual(day('2026-12-11'));
    expect(resolveDate('3 din baad', TUE)).toEqual(day('2026-12-11'));
  });
});

describe('year-end rollover', () => {
  it('tomorrow, kal and parson cross into the new year', () => {
    expect(resolveDate('tomorrow', NYE)).toEqual(day('2027-01-01'));
    expect(resolveDate('kal', NYE, 'future')).toEqual(day('2027-01-01'));
    expect(resolveDate('parson', NYE, 'future')).toEqual(day('2027-01-02'));
    expect(resolveDate('kal booking hui thi', '2027-01-01')).toEqual(day('2026-12-31'));
  });

  it('a day and month without a year is the next one (or the last one, looking back)', () => {
    expect(resolveDate('5 Jan', NYE)).toEqual(day('2027-01-05'));
    expect(resolveDate('Dec 25', NYE, 'future')).toEqual(day('2027-12-25'));
    expect(resolveDate('Dec 25', NYE, 'past')).toEqual(day('2026-12-25'));
    expect(resolveDate('31 December', NYE)).toEqual(day(NYE));
  });

  it('weekdays wrap into next year', () => {
    expect(resolveDate('monday', NYE)).toEqual(day('2027-01-04'));
    expect(resolveDate('this weekend', NYE)).toEqual(span('2027-01-02', '2027-01-03'));
    expect(resolveDate('next week', NYE)).toEqual(span('2027-01-04', '2027-01-10'));
  });
});

describe('weekdays and weeks', () => {
  it('English, Roman Urdu and Urdu names', () => {
    expect(resolveDate('friday', TUE)).toEqual(day('2026-12-11'));
    expect(resolveDate('juma ko free hai?', TUE)).toEqual(day('2026-12-11'));
    expect(resolveDate('جمعہ کو', TUE)).toEqual(day('2026-12-11'));
    expect(resolveDate('جمعرات', TUE)).toEqual(day('2026-12-10'));
    expect(resolveDate('itwar', TUE)).toEqual(day('2026-12-13'));
    expect(resolveDate('ہفتہ کو کھیلنا ہے', TUE)).toEqual(day('2026-12-12'));
    expect(resolveDate('tuesday', TUE)).toEqual(day(TUE)); // today
  });

  it('"next Friday" could be this coming one or the one after: ask', () => {
    expect(resolveDate('next friday', TUE)).toEqual(either('2026-12-11', '2026-12-18'));
    expect(resolveDate('agle juma', TUE)).toEqual(either('2026-12-11', '2026-12-18'));
    expect(resolveDate('next tuesday', TUE)).toEqual(day('2026-12-15')); // today is Tuesday: only one reading
    expect(resolveDate('last friday', TUE)).toEqual(day('2026-12-04'));
    expect(resolveDate('friday', TUE, 'past')).toEqual(day('2026-12-04'));
  });

  // Phase 5.4: "Friday or Saturday?" used to be read as Friday alone (the first weekday matched).
  it('two weekdays to choose between: ask, in the order the user named them', () => {
    expect(resolveDate('Friday or Saturday?', TUE)).toEqual(either('2026-12-11', '2026-12-12'));
    expect(resolveDate('Saturday or Friday?', TUE)).toEqual(either('2026-12-12', '2026-12-11'));
    expect(resolveDate('Is it free Friday ya Saturday?', TUE)).toEqual(either('2026-12-11', '2026-12-12'));
    expect(resolveDate('juma ya itwar ko khali hai?', TUE)).toEqual(either('2026-12-11', '2026-12-13'));
    expect(resolveDate('جمعہ یا ہفتہ؟', TUE)).toEqual(either('2026-12-11', '2026-12-12'));
    expect(resolveDate('جمعرات یا جمعہ کو خالی ہے؟', TUE)).toEqual(either('2026-12-10', '2026-12-11'));
    expect(resolveDate('Monday, Wednesday or Friday', TUE)).toEqual(either('2026-12-14', '2026-12-09', '2026-12-11'));
    expect(resolveDate('next friday or saturday', TUE)).toEqual(either('2026-12-11', '2026-12-12'));
    expect(resolveDate('tuesday or wednesday', TUE)).toEqual(either(TUE, '2026-12-09')); // today counts
    expect(resolveDate('Monday or Friday', TUE, 'past')).toEqual(either('2026-12-07', '2026-12-04'));
    expect(resolveDate('last friday or saturday', TUE)).toEqual(either('2026-12-04', '2026-12-05'));
    expect(resolveDate('monday and friday', TUE)).toEqual(either('2026-12-14', '2026-12-11')); // not next to each other
  });

  it('any two days offered as a choice: ask (relative days, dates, a mix)', () => {
    expect(resolveDate('today or tomorrow?', TUE)).toEqual(either(TUE, '2026-12-09'));
    expect(resolveDate('kal ya parson khali hai?', TUE)).toEqual(either('2026-12-09', '2026-12-10'));
    expect(resolveDate('کل یا پرسوں کوئی سلاٹ خالی ہے؟', TUE)).toEqual(either('2026-12-09', '2026-12-10'));
    expect(resolveDate('aaj ya kal', TUE, 'future')).toEqual(either(TUE, '2026-12-09'));
    expect(resolveDate('25 Dec or 26 Dec', TUE)).toEqual(either('2026-12-25', '2026-12-26'));
    expect(resolveDate('tomorrow or Saturday', TUE)).toEqual(either('2026-12-09', '2026-12-12'));
    // Not a choice of days: one day, with "or" about something else.
    expect(resolveDate('Is Kickoff or Sea Breeze free tomorrow?', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('tomorrow or not?', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('tomorrow, morning or evening?', TUE)).toEqual(day('2026-12-09'));
    expect(resolveDate('kal ya kal?', TUE, 'future')).toEqual(day('2026-12-09')); // the same day twice
  });

  it('a span between two weekdays is one range; one day named twice is still one day', () => {
    expect(resolveDate('friday to sunday', TUE)).toEqual(span('2026-12-11', '2026-12-13'));
    expect(resolveDate('juma se itwar tak', TUE)).toEqual(span('2026-12-11', '2026-12-13'));
    expect(resolveDate('جمعہ سے اتوار تک', TUE)).toEqual(span('2026-12-11', '2026-12-13'));
    expect(resolveDate('saturday to monday', TUE)).toEqual(span('2026-12-12', '2026-12-14'));
    expect(resolveDate('friday and saturday', TUE)).toEqual(span('2026-12-11', '2026-12-12'));
    expect(resolveDate('Friday? friday evening please', TUE)).toEqual(day('2026-12-11'));
    // An explicit date (what a "which day?" button sends) still wins over the weekday names around it.
    expect(resolveDate('Friday or Saturday? (2026-12-12)', TUE)).toEqual(day('2026-12-12'));
  });

  it('weeks and weekends', () => {
    expect(resolveDate('this weekend', TUE)).toEqual(span('2026-12-12', '2026-12-13'));
    expect(resolveDate('weekend', '2026-12-13')).toEqual(day('2026-12-13')); // on Sunday: today
    expect(resolveDate('is hafte', TUE)).toEqual(span(TUE, '2026-12-13'));
    expect(resolveDate('agle hafte', TUE)).toEqual(span('2026-12-14', '2026-12-20'));
    expect(resolveDate('اگلے ہفتے', TUE)).toEqual(span('2026-12-14', '2026-12-20'));
  });
});

describe('explicit dates', () => {
  it('day first, as in Pakistan; asks when both numbers could be the month', () => {
    expect(resolveDate('25/12', TUE)).toEqual(day('2026-12-25'));
    expect(resolveDate('25-12-2026', TUE)).toEqual(day('2026-12-25'));
    expect(resolveDate('2027-01-15', TUE)).toEqual(day('2027-01-15'));
    expect(resolveDate('05/06', TUE)).toEqual(either('2027-06-05', '2027-05-06'));
    expect(resolveDate('۲۵ دسمبر', TUE)).toEqual(day('2026-12-25'));
    expect(resolveDate('25th of December', TUE)).toEqual(day('2026-12-25'));
  });

  it('impossible dates are reported, not shifted', () => {
    expect(resolveDate('31/02', TUE)).toEqual({ kind: 'invalid', text: '31/02' });
    expect(resolveDate('2026-02-30', TUE)).toEqual({ kind: 'invalid', text: '2026-02-30' });
    expect(resolveDate('29 feb', TUE).kind).toBe('invalid'); // neither 2027 nor 2026 is a leap year
  });

  it('nothing to resolve', () => {
    expect(resolveDate('what are the rules of futsal?', TUE)).toEqual({ kind: 'none' });
    expect(resolveDate('8.30 pm', TUE)).toEqual({ kind: 'none' });
    expect(resolveDate('booking BK-10042', TUE)).toEqual({ kind: 'none' });
  });

  it('labels show the weekday in the user’s language and the full date', () => {
    expect(dayLabel('2027-01-01')).toBe('Friday 1 Jan 2027');
    expect(dayLabel('2027-01-01', 'ur-roman')).toBe('Juma 1 Jan 2027');
  });
});

describe('times', () => {
  const win = (startAfter?: string, startBefore?: string) => ({ kind: 'window', window: { ...(startAfter ? { startAfter } : {}), ...(startBefore ? { startBefore } : {}) } });
  it('specific hours', () => {
    expect(resolveTime('8pm')).toEqual(win('20:00', '21:00'));
    expect(resolveTime('8:30 pm')).toEqual(win('20:30', '21:30'));
    expect(resolveTime('18:00')).toEqual(win('18:00', '19:00'));
    expect(resolveTime('shaam 8 baje')).toEqual(win('20:00', '21:00'));
    expect(resolveTime('subah 7 baje')).toEqual(win('07:00', '08:00'));
    expect(resolveTime('شام ۸ بجے')).toEqual(win('20:00', '21:00'));
  });
  it('before and after, only when next to the time', () => {
    expect(resolveTime('after 6pm')).toEqual(win('18:00'));
    expect(resolveTime('shaam 6 baje ke baad')).toEqual(win('18:00'));
    expect(resolveTime('before 5pm')).toEqual(win(undefined, '17:00'));
    expect(resolveTime('3 din baad shaam 8 baje')).toEqual(win('20:00', '21:00'));
  });
  it('parts of the day', () => {
    expect(resolveTime('evening')).toEqual(win('17:00', '21:00'));
    expect(resolveTime('رات کو')).toEqual(win('19:00', '23:59'));
    expect(resolveTime('subah')).toEqual(win('06:00', '12:00'));
  });
  it('asks when the hour could be morning or evening', () => {
    expect(resolveTime('8 baje')).toEqual({ kind: 'ambiguous', options: [{ startAfter: '08:00', startBefore: '09:00' }, { startAfter: '20:00', startBefore: '21:00' }] });
    expect(resolveTime('6 baje ke baad')).toEqual({ kind: 'ambiguous', options: [{ startAfter: '06:00' }, { startAfter: '18:00' }] });
    expect(resolveTime('what time is good')).toEqual({ kind: 'none' });
  });
  // Phase 5.4: "morning or evening" used to be read as the morning (the first one matched).
  it('two times offered as a choice: ask, in the order named', () => {
    const choice = (...options: object[]) => ({ kind: 'ambiguous', options, choice: true });
    expect(resolveTime('6pm or 8pm?')).toEqual(choice({ startAfter: '18:00', startBefore: '19:00' }, { startAfter: '20:00', startBefore: '21:00' }));
    expect(resolveTime('morning or evening?')).toEqual(choice({ startAfter: '06:00', startBefore: '12:00' }, { startAfter: '17:00', startBefore: '21:00' }));
    expect(resolveTime('subah ya shaam?')).toEqual(choice({ startAfter: '06:00', startBefore: '12:00' }, { startAfter: '17:00', startBefore: '21:00' }));
    expect(resolveTime('صبح یا شام؟')).toEqual(choice({ startAfter: '06:00', startBefore: '12:00' }, { startAfter: '17:00', startBefore: '21:00' }));
    expect(resolveTime('Kickoff or Sea Breeze at 8pm?')).toEqual(win('20:00', '21:00'));
  });
  it('a time a button chose, in brackets, wins over the question’s own words', () => {
    expect(resolveTime('morning or evening? (17:00–21:00)')).toEqual(win('17:00', '21:00'));
    // and it isn't read as a date ("17:00-21:00" with a hyphen would have been "00-21")
    expect(resolveDate('Saturday, morning or evening? (17:00–21:00)', TUE)).toEqual(day('2026-12-12'));
    expect(resolveTime('8 baje? (20:00)')).toEqual(win('20:00', '21:00')); // the older button format
    expect(resolveTime('6 baje ke baad? (after 18:00)')).toEqual(win('18:00'));
    expect(resolveTime('before 5? (before 05:00)')).toEqual(win(undefined, '05:00'));
  });
});
