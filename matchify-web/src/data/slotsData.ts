import { addDaysISO, minutesToTime, timeToMinutes, todayISO } from '@/utils/slotTime';
import type { CourtWithDetails, FacilityWithDetails, Slot } from '@/types';

const SEED_PAST_DAYS = 7;
const SEED_FUTURE_DAYS = 7;
const SEED_START = '10:00';
const SEED_END = '22:00';

// Small deterministic hash so the demo schedule looks the same on every reload.
function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h) % 100;
}

/**
 * Seeds one-hour slots (10 AM - 10 PM) for the past week and the next week on every court that is
 * actually operating: court active AND its facility active. Courts under
 * maintenance or in closed facilities get no slots, exactly as the owner would expect.
 */
export function createSeedSlots(courts: CourtWithDetails[], facilities: FacilityWithDetails[]): Slot[] {
  const openFacilityIds = new Set(facilities.filter((f) => f.status === 'active').map((f) => f.id));
  const slots: Slot[] = [];

  courts
    .filter((c) => c.status === 'active' && openFacilityIds.has(c.ground_id))
    .forEach((court) => {
      for (let day = -SEED_PAST_DAYS; day < SEED_FUTURE_DAYS; day++) {
        const date = addDaysISO(todayISO(), day);
        for (let m = timeToMinutes(SEED_START); m < timeToMinutes(SEED_END); m += 60) {
          const startTime = minutesToTime(m);
          const roll = hash(`${court.id}${date}${startTime}`);
          slots.push({
            id: `slt_${court.id}_${date}_${startTime.replace(':', '')}`,
            court_id: court.id,
            date,
            start_time: startTime,
            end_time: minutesToTime(m + 60),
            price: court.base_price_per_hour,
            status: roll < 30 ? 'booked' : roll < 34 ? 'blocked' : 'available',
          });
        }
      }
    });

  return slots;
}
