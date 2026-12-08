import type { FacilityReview } from '@/types';

// NOT in the current database schema (the `grounds` table has no amenities or opening hours). Mocked here and
// listed in docs/BACKEND_REQUIREMENTS.md so the backend team can decide where they live.
export const AMENITIES_BY_FACILITY: Record<string, string[]> = {
  grd_001: ['Floodlights', 'Parking', 'Changing rooms', 'Showers', 'Cafeteria', 'Equipment rental', 'Air conditioning'],
  grd_002: ['Parking', 'Floodlights', 'Spectator seating', 'First-aid kit', 'Prayer area'],
  grd_003: ['Parking', 'Changing rooms', 'Cafeteria', 'Wi-Fi', 'Prayer area'],
  grd_004: ['Floodlights', 'Parking', 'Equipment rental'],
  grd_005: ['Air conditioning', 'Parking', 'Changing rooms', 'Showers', 'Equipment rental', 'Wi-Fi', 'Cafeteria'],
  grd_006: ['Floodlights', 'Parking', 'First-aid kit', 'Prayer area'],
};

export const DEFAULT_AMENITIES = ['Parking', 'Floodlights'];
export const OPENING_HOURS = '10:00 AM – 10:00 PM, every day';

const REVIEWERS = ['Bilal Ahmed', 'Sana Malik', 'Danish Iqbal', 'Ayesha Raza', 'Usman Tariq', 'Fatima Noor', 'Hamza Ali', 'Saad Ahmed', 'Zainab Farooq', 'Ali Hassan', 'Mehak Siddiqui', 'Omar Sheikh'];
const COMMENTS: { rating: number; text: string }[] = [
  { rating: 5, text: 'Spotless courts and the floodlights make evening games a pleasure. Booked again for next week.' },
  { rating: 5, text: 'Easy to find, easy to book, and the staff were friendly. Our whole team loved it.' },
  { rating: 4, text: 'Great surface and good value. Parking gets busy around 8 PM, so arrive early.' },
  { rating: 4, text: 'Well-maintained and always on time. Could use a few more changing-room lockers.' },
  { rating: 5, text: 'Best court in the area for the price. The booking confirmation was instant.' },
  { rating: 4, text: 'Good lighting and a proper playing surface. Would recommend for weekend matches.' },
  { rating: 3, text: 'Decent facility, but our slot started ten minutes late. Everything else was fine.' },
];

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Seed reviews for each facility (the review service owns them from there), deterministic so the page looks the same on every reload. */
export function reviewsFor(facilityId: string): FacilityReview[] {
  return Array.from({ length: 5 }, (_, i) => {
    const seed = hash(`${facilityId}_${i}`);
    const comment = COMMENTS[seed % COMMENTS.length];
    return {
      id: `rev_${facilityId}_${i}`,
      playerName: REVIEWERS[(seed >> 3) % REVIEWERS.length],
      rating: comment.rating,
      comment: comment.text,
      createdAt: new Date(Date.now() - (3 + i * 9 + (seed % 5)) * 86_400_000).toISOString(),
    };
  });
}
