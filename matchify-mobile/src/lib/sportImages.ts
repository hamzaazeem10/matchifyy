/** The website's sport photos (credits in assets/images/sports/CREDITS.md), matched by the sport's name. */
const futsal = require('@assets/images/sports/futsal.jpg') as number;
const padel = require('@assets/images/sports/padel.jpg') as number;
const tennis = require('@assets/images/sports/tennis.jpg') as number;
const IMAGES: Record<string, number> = {
  futsal,
  football: futsal,
  cricket: require('@assets/images/sports/cricket.jpg') as number,
  badminton: require('@assets/images/sports/badminton.jpg') as number,
  basketball: require('@assets/images/sports/basketball.jpg') as number,
  padel,
  squash: padel,
  tennis,
  'table tennis': tennis,
};

export const sportImage = (sport?: string): number => IMAGES[(sport ?? '').toLowerCase().trim()] ?? futsal;
