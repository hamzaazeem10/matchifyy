import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser } from '@/types';

/**
 * An open slot this player can really book, `daysAhead` days from now, or the first day after that with one. Nobody can
 * hold two bookings at the same time (the API refuses it, and so does the demo), so a time they already play is skipped.
 */
export async function findOpenSlot(who: AuthUser, daysAhead: number, groundId = 'grd_001') {
  for (let day = daysAhead; day < daysAhead + 10; day++) {
    const date = addDaysISO(todayISO(), day);
    for (const court of await discoveryService.getAvailability(groundId, date)) {
      for (const slot of court.slots) {
        if ((await bookingService.check(who, slot.id)).ok) return { slot, courtId: court.courtId, date };
      }
    }
  }
  throw new Error(`${who.full_name} has no bookable slot at ${groundId} from ${addDaysISO(todayISO(), daysAhead)}`);
}
