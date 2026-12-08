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
