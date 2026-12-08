import { isoDateFromToday } from '@/utils/formatters';

export function todayISO(): string {
  return isoDateFromToday(0);
}

export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Whole days between two ISO dates (end - start). Uses local dates, so no timezone drift. */
export function daysBetweenISO(startISO: string, endISO: string): number {
  const [y1, m1, d1] = startISO.split('-').map(Number);
  const [y2, m2, d2] = endISO.split('-').map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / 86_400_000);
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isEndAfterStart(start: string, end: string): boolean {
  return timeToMinutes(end) > timeToMinutes(start);
}

/** [aStart, aEnd) overlaps [bStart, bEnd). Touching edges (11:00 end vs 11:00 start) are NOT an overlap. */
export function doTimesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return timeToMinutes(aStart) < timeToMinutes(bEnd) && timeToMinutes(bStart) < timeToMinutes(aEnd);
}

/** Splits [start, end) into back-to-back windows of `durationMinutes`; a trailing partial window is dropped. */
export function generateTimeRanges(
  start: string,
  end: string,
  durationMinutes: number
): { startTime: string; endTime: string }[] {
  const ranges: { startTime: string; endTime: string }[] = [];
  if (durationMinutes <= 0) return ranges;
  const endMin = timeToMinutes(end);
  for (let cursor = timeToMinutes(start); cursor + durationMinutes <= endMin; cursor += durationMinutes) {
    ranges.push({ startTime: minutesToTime(cursor), endTime: minutesToTime(cursor + durationMinutes) });
  }
  return ranges;
}

/** True once the given local date + HH:mm is in the past. */
export function hasTimePassed(dateISO: string, time: string, now: Date = new Date()): boolean {
  const [y, m, d] = dateISO.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min).getTime() <= now.getTime();
}
