import type { Sport } from '@/types';

export const sportsCatalog: Sport[] = [
  { id: 'sport_futsal', name: 'Futsal' },
  { id: 'sport_cricket', name: 'Cricket' },
  { id: 'sport_padel', name: 'Padel' },
  { id: 'sport_basketball', name: 'Basketball' },
  { id: 'sport_badminton', name: 'Badminton' },
  { id: 'sport_table_tennis', name: 'Table Tennis' },
];

export function getSportsByIds(ids: string[]): Sport[] {
  return sportsCatalog.filter((sport) => ids.includes(sport.id));
}

export function getSportById(id: string): Sport {
  const sport = sportsCatalog.find((s) => s.id === id);
  if (!sport) throw new Error(`Unknown sport id: ${id}`);
  return sport;
}
