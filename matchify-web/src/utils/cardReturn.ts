import type { ChosenSlot } from '@/components/booking/BookingSummary';

/** Where Stripe sends the player back to: this booking, at the payment step, with the same booking key. */
export function cardReturnPath(facilityId: string, chosen: ChosenSlot, key: string): string {
  const q = new URLSearchParams({ court: chosen.court.id, date: chosen.date, slot: chosen.slot.id, pay: 'card', key });
  return `/book/${encodeURIComponent(facilityId)}?${q.toString()}`;
}
