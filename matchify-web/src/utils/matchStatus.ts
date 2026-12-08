import type { MatchSummary } from '@/types';

/** One plain phrase for where a match stands: "3 players needed", "Full", "Cancelled" or "Played". */
export function matchStatusText(m: Pick<MatchSummary, 'lifecycle' | 'spotsLeft'>): { text: string; tone: string } {
  if (m.lifecycle === 'cancelled') return { text: 'Cancelled', tone: 'text-danger' };
  if (m.lifecycle === 'completed') return { text: 'Played', tone: 'text-text-muted' };
  if (m.spotsLeft === 0) return { text: 'Full', tone: 'text-text-muted' };
  return { text: `${m.spotsLeft} ${m.spotsLeft === 1 ? 'player' : 'players'} needed`, tone: 'text-warning' };
}
