import { formatDateLabel } from '@/utils/formatters';
import type { TournamentSummary } from '@/types';

/** One plain label for where a tournament stands. Registration "closed" means the date has passed but no bracket is drawn yet. */
export function statusInfo(t: Pick<TournamentSummary, 'status' | 'registrationOpen'>): { label: string; tone: 'brand' | 'warning' | 'info' | 'neutral' } {
  if (t.status === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  if (t.status === 'completed') return { label: 'Completed', tone: 'neutral' };
  if (t.status === 'in_progress') return { label: 'In progress', tone: 'info' };
  return t.registrationOpen ? { label: 'Registration open', tone: 'brand' } : { label: 'Registration closed', tone: 'warning' };
}

export const dateRange = (start: string, end: string) => (start === end ? formatDateLabel(start) : `${formatDateLabel(start)} to ${formatDateLabel(end)}`);

// ------------------------------------------------------------------ game times
/** Games start on the hour from 10 AM; the last one of a day starts at 10 PM (the backend uses the same rule). */
export const FIRST_GAME_HOUR = 10;
export const LAST_GAME_HOUR = 22;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * A first schedule for freshly drawn fixtures: rounds spread evenly from `from` to `end`, games an hour apart from
 * 10 AM, a full day spilling into the next, byes and games that don't fit before the end left without a time.
 * Returns "YYYY-MM-DDTHH:MM" (Pakistan time) or null, in the order of `games`.
 */
export function planSchedule(games: { round: number; bye: boolean }[], from: string, end: string): (string | null)[] {
  const totalDays = Math.max(1, daysApart(from, end) + 1);
  const rounds = Math.max(0, ...games.map((g) => g.round));
  const dayOfRound = (round: number) => (rounds <= 1 ? 0 : Math.floor(((round - 1) * (totalDays - 1)) / (rounds - 1)));
  const perDay = LAST_GAME_HOUR - FIRST_GAME_HOUR + 1;
  const used = new Map<number, number>();
  const out: (string | null)[] = games.map(() => null);
  let lastDay = 0;
  let currentRound = 0;
  const order = games.map((g, i) => ({ g, i })).sort((a, b) => a.g.round - b.g.round || a.i - b.i);
  for (const { g, i } of order) {
    if (g.bye) continue;
    if (g.round !== currentRound) {
      currentRound = g.round;
      lastDay = Math.max(lastDay, dayOfRound(g.round));
    }
    let day = lastDay;
    while (day < totalDays && (used.get(day) ?? 0) >= perDay) day++;
    if (day >= totalDays) continue;
    const n = used.get(day) ?? 0;
    used.set(day, n + 1);
    lastDay = day;
    out[i] = `${addDays(from, day)}T${String(FIRST_GAME_HOUR + n).padStart(2, '0')}:00`;
  }
  return out;
}

/** "2027-01-10T18:30" -> "Sun 10 Jan, 6:30 PM" */
export function gameTimeLabel(at: string): string {
  const [date = '', time = '00:00'] = at.split('T');
  const [h = 0, m = 0] = time.split(':').map(Number);
  const day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day}, ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
