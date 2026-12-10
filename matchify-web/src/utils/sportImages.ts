/** Photos in public/images/sports (credits in CREDITS.md there), matched to a sport by its name. */
const IMAGES: Record<string, string> = {
  futsal: '/images/sports/futsal.jpg',
  football: '/images/sports/futsal.jpg',
  soccer: '/images/sports/futsal.jpg',
  cricket: '/images/sports/cricket.jpg',
  badminton: '/images/sports/badminton.jpg',
  padel: '/images/sports/padel.jpg',
  basketball: '/images/sports/basketball.jpg',
  tennis: '/images/sports/tennis.jpg',
  'table tennis': '/images/sports/tennis.jpg',
  squash: '/images/sports/padel.jpg',
};

export const HERO_IMAGE = '/images/sports/hero.jpg';
export const ACTION_IMAGE = '/images/sports/action.jpg';

/** The photo for a sport ("Futsal", "sport_futsal", "Table Tennis"); futsal's when there is none. */
export function sportImage(sport: string | undefined | null): string {
  const key = (sport ?? '').toLowerCase().replace(/^sport_/, '').replace(/[_-]+/g, ' ').trim();
  return IMAGES[key] ?? IMAGES.futsal!;
}
