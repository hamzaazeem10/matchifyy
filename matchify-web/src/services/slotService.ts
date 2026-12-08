import { api, isLive, mockDelay } from './api';

/** Facilities, courts and slots use the backend when VITE_LIVE_MODULES includes "venues" (or "all"). */
const venuesMock = () => !isLive('venues');
import { courtService } from './courtService';
import { applyRule, pricingService, ruleFor } from './pricingService';
import { groundService } from './groundService';
import { createSeedSlots } from '@/data/slotsData';
import { formatTime12 } from '@/utils/formatters';
import {
  addDaysISO,
  daysBetweenISO,
  doTimesOverlap,
  generateTimeRanges,
  isEndAfterStart,
  todayISO,
} from '@/utils/slotTime';
import type { BulkSlotFormValues, BulkSlotResult, Slot, SlotFormValues } from '@/types';

// ---------------------------------------------------------------------------
// MOCK STORE. In production the backend owns all of the rules below (overlap,
// eligibility, booked-slot locking). They are mirrored here so the UI behaves
// realistically before the API exists, and so the UI's error handling is
// exercised against the same kinds of rejection the server will send.
// ---------------------------------------------------------------------------

let store: Slot[] | null = null;

function slots(): Slot[] {
  if (!store) store = createSeedSlots(courtService.getSnapshot(), groundService.getSnapshot());
  return store;
}

export const MAX_BULK_SLOTS = 500;
export const MAX_BULK_DAYS = 62;

function sortSlots(list: Slot[]): Slot[] {
  return [...list].sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));
}

function assertCourtOperating(courtId: string): void {
  const court = courtService.getSnapshot().find((c) => c.id === courtId);
  if (!court) throw new Error('That court no longer exists.');
  if (court.status !== 'active') {
    throw new Error(
      `${court.name} is ${court.status === 'maintenance' ? 'under maintenance' : 'inactive'}, so slots can't be created for it.`
    );
  }
  const facility = groundService.getSnapshot().find((f) => f.id === court.ground_id);
  if (!facility || facility.status !== 'active') {
    throw new Error(`${facility?.name ?? 'This facility'} is not currently open, so slots can't be created for it.`);
  }
}

function assertValidWindow(date: string, startTime: string, endTime: string, price: number): void {
  if (!date) throw new Error('Date is required.');
  if (date < todayISO()) throw new Error('Slots cannot be created in the past.');
  if (!startTime || !endTime) throw new Error('Start and end time are required.');
  if (!isEndAfterStart(startTime, endTime)) throw new Error('End time must be after the start time.');
  if (!(price > 0)) throw new Error('Price must be greater than zero.');
}

function findOverlap(courtId: string, date: string, startTime: string, endTime: string, ignoreId?: string): Slot | undefined {
  return slots().find(
    (s) =>
      s.court_id === courtId &&
      s.date === date &&
      s.id !== ignoreId &&
      doTimesOverlap(startTime, endTime, s.start_time, s.end_time)
  );
}

function overlapMessage(existing: Slot): string {
  return `This court already has a slot from ${formatTime12(existing.start_time)} to ${formatTime12(existing.end_time)} on this date.`;
}

function newSlotId(): string {
  return `slt_${Math.random().toString(36).slice(2, 10)}`;
}

function getSlot(id: string): Slot {
  const slot = slots().find((s) => s.id === id);
  if (!slot) throw new Error('Slot not found. It may have been removed.');
  return slot;
}

/** Demo mode: the price (and rule) a new slot gets from the pricing rules. */
function priced(courtId: string, date: string, start: string, end: string, base: number, apply = true): Pick<Slot, 'price' | 'base_price' | 'pricing_rule'> {
  const court = courtService.getSnapshot().find((c) => c.id === courtId);
  const rule = apply && court ? ruleFor(pricingService.peekRules(), courtId, court.ground_id, date, start) : undefined;
  if (!rule) return { price: base };
  return { price: applyRule(rule, base, start, end), base_price: base, pricing_rule: { id: rule.id, name: rule.name } };
}

const BOOKED_MESSAGE = 'This slot is booked. Booked slots are managed from Bookings and can’t be changed here.';

export const slotService = {
  /** Mock-only: every slot currently in the store (used to seed bookings consistently). */
  getSnapshot(): Slot[] {
    return slots().map((s) => ({ ...s }));
  },

  /** Mock-only: marks a slot as taken once a booking is created. In production `create_booking` does this atomically. */
  markBooked(slotId: string): void {
    const slot = slots().find((s) => s.id === slotId);
    if (slot) slot.status = 'booked';
  },

  /**
   * Mock-only: frees a slot when its booking is cancelled. In production the database function
   * (cancel_booking / sync_slot_status) does this, so the frontend never calls it.
   */
  releaseSlot(slotId: string): void {
    const slot = slots().find((s) => s.id === slotId);
    if (slot && slot.status === 'booked') slot.status = 'available';
  },

  async getByDate(date: string): Promise<Slot[]> {
    if (venuesMock()) {
      return mockDelay(sortSlots(slots().filter((s) => s.date === date)), 350);
    }
    return api.get<Slot[]>('/slots', { params: { date } });
  },

  async create(values: SlotFormValues): Promise<Slot> {
    if (venuesMock()) {
      const price = Number(values.price);
      assertCourtOperating(values.courtId);
      assertValidWindow(values.date, values.startTime, values.endTime, price);
      const clash = findOverlap(values.courtId, values.date, values.startTime, values.endTime);
      if (clash) throw new Error(overlapMessage(clash));

      const created: Slot = {
        id: newSlotId(),
        court_id: values.courtId,
        date: values.date,
        start_time: values.startTime,
        end_time: values.endTime,
        status: 'available',
        ...priced(values.courtId, values.date, values.startTime, values.endTime, price, values.applyPricing),
      };
      slots().push(created);
      return mockDelay(created, 450);
    }
    return api.post<Slot>('/slots', {
      court_id: values.courtId,
      date: values.date,
      start_time: values.startTime,
      end_time: values.endTime,
      price: Number(values.price),
      ...(values.applyPricing === false ? { apply_pricing: false } : {}),
    });
  },

  async update(id: string, values: SlotFormValues): Promise<Slot> {
    if (venuesMock()) {
      const existing = getSlot(id);
      if (existing.status === 'booked') throw new Error(BOOKED_MESSAGE);
      const price = Number(values.price);
      assertValidWindow(values.date, values.startTime, values.endTime, price);
      const clash = findOverlap(existing.court_id, values.date, values.startTime, values.endTime, id);
      if (clash) throw new Error(overlapMessage(clash));

      existing.date = values.date;
      existing.start_time = values.startTime;
      existing.end_time = values.endTime;
      existing.price = price; // a hand-set price is final
      delete existing.base_price;
      delete existing.pricing_rule;
      return mockDelay({ ...existing }, 450);
    }
    return api.put<Slot>(`/slots/${id}`, {
      date: values.date,
      start_time: values.startTime,
      end_time: values.endTime,
      price: Number(values.price),
    });
  },

  /** Owners can only toggle between available and blocked. 'booked' is owned by the booking system. */
  async setStatus(id: string, status: 'available' | 'blocked'): Promise<Slot> {
    if (venuesMock()) {
      const existing = getSlot(id);
      if (existing.status === 'booked') throw new Error(BOOKED_MESSAGE);
      existing.status = status;
      return mockDelay({ ...existing }, 300);
    }
    return api.patch<Slot>(`/slots/${id}/status`, { status });
  },

  async remove(id: string): Promise<{ success: true }> {
    if (venuesMock()) {
      const existing = getSlot(id);
      if (existing.status === 'booked') throw new Error(BOOKED_MESSAGE);
      store = slots().filter((s) => s.id !== id);
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/slots/${id}`);
  },

  /** Creates back-to-back slots across a date range. Windows that would overlap an existing slot are skipped. */
  async bulkGenerate(values: BulkSlotFormValues): Promise<BulkSlotResult> {
    if (venuesMock()) {
      const price = Number(values.price);
      const duration = Number(values.durationMinutes);
      assertCourtOperating(values.courtId);

      if (!values.startDate || !values.endDate) throw new Error('Start and end dates are required.');
      if (values.startDate < todayISO()) throw new Error('Slots cannot be created in the past.');
      if (values.endDate < values.startDate) throw new Error('End date must be on or after the start date.');
      if (daysBetweenISO(values.startDate, values.endDate) + 1 > MAX_BULK_DAYS) {
        throw new Error(`Choose a range of ${MAX_BULK_DAYS} days or fewer.`);
      }
      if (!values.startTime || !values.endTime || !isEndAfterStart(values.startTime, values.endTime)) {
        throw new Error('End time must be after the start time.');
      }
      if (!(duration >= 15 && duration <= 480)) throw new Error('Slot length must be between 15 and 480 minutes.');
      if (!(price > 0)) throw new Error('Price must be greater than zero.');

      const ranges = generateTimeRanges(values.startTime, values.endTime, duration);
      if (ranges.length === 0) throw new Error('That time window is shorter than one slot.');
      const days = daysBetweenISO(values.startDate, values.endDate) + 1;
      if (ranges.length * days > MAX_BULK_SLOTS) {
        throw new Error(`That would create more than ${MAX_BULK_SLOTS} slots at once. Try a shorter range.`);
      }

      let created = 0;
      let skipped = 0;
      for (let d = 0; d < days; d++) {
        const date = addDaysISO(values.startDate, d);
        for (const range of ranges) {
          if (findOverlap(values.courtId, date, range.startTime, range.endTime)) {
            skipped++;
            continue;
          }
          slots().push({
            id: newSlotId(),
            court_id: values.courtId,
            date,
            start_time: range.startTime,
            end_time: range.endTime,
            status: 'available',
            ...priced(values.courtId, date, range.startTime, range.endTime, price, values.applyPricing),
          });
          created++;
        }
      }
      return mockDelay({ created, skipped }, 700);
    }
    return api.post<BulkSlotResult>('/slots/bulk', {
      court_id: values.courtId,
      start_date: values.startDate,
      end_date: values.endDate,
      start_time: values.startTime,
      end_time: values.endTime,
      duration_minutes: Number(values.durationMinutes),
      price: Number(values.price),
      ...(values.applyPricing === false ? { apply_pricing: false } : {}),
    });
  },

  /** Demo mode: re-prices a facility's open upcoming slots from the rules (the server does this in live mode). */
  repriceOpenSlots(facilityId: string, rules = pricingService.peekRules()): number {
    const courts = new Map(courtService.getSnapshot().map((c) => [c.id, c]));
    const today = todayISO();
    let updated = 0;
    for (const s of slots()) {
      const court = courts.get(s.court_id);
      if (!court || court.ground_id !== facilityId || s.status !== 'available' || s.date < today) continue;
      const base = s.base_price ?? s.price;
      const rule = ruleFor(rules, s.court_id, facilityId, s.date, s.start_time);
      const price = applyRule(rule, base, s.start_time, s.end_time);
      if (price === s.price && s.pricing_rule?.id === rule?.id) continue;
      s.price = price;
      if (rule) {
        s.base_price = base;
        s.pricing_rule = { id: rule.id, name: rule.name };
      } else {
        delete s.base_price;
        delete s.pricing_rule;
      }
      updated++;
    }
    return updated;
  },
};
