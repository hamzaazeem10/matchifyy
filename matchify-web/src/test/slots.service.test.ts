import { describe, expect, it } from 'vitest';
import { slotService } from '@/services/slotService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { addDaysISO, doTimesOverlap, generateTimeRanges, todayISO } from '@/utils/slotTime';
import type { SlotFormValues } from '@/types';

const ACTIVE_COURT = 'crt_001'; // active court in an active facility
const ACTIVE_COURT_2 = 'crt_002';
const MAINTENANCE_COURT = 'crt_005'; // "Premium Court" is under maintenance

const form = (over: Partial<SlotFormValues>): SlotFormValues => ({
  courtId: ACTIVE_COURT,
  date: addDaysISO(todayISO(), 20), // beyond the seeded week, so the day starts empty
  startTime: '10:00',
  endTime: '11:00',
  price: '3000',
  ...over,
});

describe('time helpers', () => {
  it('detects overlaps the way the brief describes', () => {
    expect(doTimesOverlap('10:30', '11:30', '10:00', '11:00')).toBe(true); // starts inside
    expect(doTimesOverlap('09:30', '10:30', '10:00', '11:00')).toBe(true); // ends inside
    expect(doTimesOverlap('10:00', '11:00', '10:00', '11:00')).toBe(true); // exact duplicate
    expect(doTimesOverlap('10:15', '10:45', '10:00', '11:00')).toBe(true); // fully inside
    expect(doTimesOverlap('11:00', '12:00', '10:00', '11:00')).toBe(false); // touching edge is fine
    expect(doTimesOverlap('08:00', '09:00', '10:00', '11:00')).toBe(false);
  });

  it('splits a window into slots and drops a trailing partial one', () => {
    expect(generateTimeRanges('10:00', '12:00', 60)).toHaveLength(2);
    expect(generateTimeRanges('10:00', '12:30', 60)).toHaveLength(2);
    expect(generateTimeRanges('10:00', '10:45', 60)).toHaveLength(0);
    expect(generateTimeRanges('10:00', '12:00', 45).map((r) => r.endTime)).toEqual(['10:45', '11:30']);
  });
});

describe('slotService.create', () => {
  it('rejects overlapping slots with a clear message but allows back-to-back ones', async () => {
    await slotService.create(form({ startTime: '10:00', endTime: '11:00' }));

    await expect(slotService.create(form({ startTime: '10:30', endTime: '11:30' }))).rejects.toThrow(/already has a slot from 10:00 AM to 11:00 AM/);
    await expect(slotService.create(form({ startTime: '09:30', endTime: '10:30' }))).rejects.toThrow(/already has a slot/);
    await expect(slotService.create(form({ startTime: '10:00', endTime: '11:00' }))).rejects.toThrow(/already has a slot/);

    await expect(slotService.create(form({ startTime: '11:00', endTime: '12:00' }))).resolves.toMatchObject({ status: 'available' });
  });

  it('allows the same time on a different court or a different date', async () => {
    await expect(slotService.create(form({ courtId: ACTIVE_COURT_2 }))).resolves.toBeTruthy();
    await expect(slotService.create(form({ date: addDaysISO(todayISO(), 21) }))).resolves.toBeTruthy();
  });

  it('rejects invalid input', async () => {
    const date = addDaysISO(todayISO(), 22);
    await expect(slotService.create(form({ date, startTime: '12:00', endTime: '11:00' }))).rejects.toThrow(/after the start time/);
    await expect(slotService.create(form({ date, startTime: '12:00', endTime: '12:00' }))).rejects.toThrow(/after the start time/);
    await expect(slotService.create(form({ date, price: '0' }))).rejects.toThrow(/greater than zero/);
    await expect(slotService.create(form({ date, price: '-500' }))).rejects.toThrow(/greater than zero/);
    await expect(slotService.create(form({ date: addDaysISO(todayISO(), -1) }))).rejects.toThrow(/in the past/);
  });

  it('refuses courts that are under maintenance or in a closed facility', async () => {
    await expect(slotService.create(form({ courtId: MAINTENANCE_COURT, date: addDaysISO(todayISO(), 23) }))).rejects.toThrow(/under maintenance/);

    const closed = groundService.getSnapshot().find((f) => f.status === 'temporarily_closed');
    const courtInClosedFacility = courtService.getSnapshot().find((c) => c.ground_id === closed?.id && c.status === 'active');
    if (courtInClosedFacility) {
      await expect(slotService.create(form({ courtId: courtInClosedFacility.id, date: addDaysISO(todayISO(), 23) }))).rejects.toThrow(/not currently open/);
    }
  });
});

describe('slotService.bulkGenerate', () => {
  const base = {
    courtId: ACTIVE_COURT_2,
    startDate: addDaysISO(todayISO(), 30),
    endDate: addDaysISO(todayISO(), 32),
    startTime: '06:00',
    endTime: '09:00',
    durationMinutes: '60',
    price: '2500',
  };

  it('creates a week of slots, then skips them all when run again', async () => {
    expect(await slotService.bulkGenerate(base)).toEqual({ created: 9, skipped: 0 }); // 3 days x 3 slots
    expect(await slotService.bulkGenerate(base)).toEqual({ created: 0, skipped: 9 });
  });

  it('skips only the windows that overlap existing slots', async () => {
    // Seeded schedule has 10-11 and 11-12 on every day in the next week.
    const result = await slotService.bulkGenerate({
      ...base,
      startDate: addDaysISO(todayISO(), 3),
      endDate: addDaysISO(todayISO(), 3),
      startTime: '09:00',
      endTime: '12:00',
    });
    expect(result).toEqual({ created: 1, skipped: 2 });
  });

  it('validates its inputs', async () => {
    await expect(slotService.bulkGenerate({ ...base, endDate: addDaysISO(todayISO(), 29) })).rejects.toThrow(/on or after the start date/);
    await expect(slotService.bulkGenerate({ ...base, endTime: '06:30' })).rejects.toThrow(/shorter than one slot/);
    await expect(slotService.bulkGenerate({ ...base, endDate: addDaysISO(todayISO(), 200) })).rejects.toThrow(/62 days or fewer/);
    await expect(slotService.bulkGenerate({ ...base, courtId: MAINTENANCE_COURT })).rejects.toThrow(/under maintenance/);
  });
});

describe('booked slots are locked', () => {
  it('cannot be edited, blocked or deleted from the Slots module', async () => {
    const day = await slotService.getByDate(addDaysISO(todayISO(), 1));
    const booked = day.find((s) => s.status === 'booked');
    expect(booked).toBeTruthy();
    if (!booked) return;

    await expect(slotService.setStatus(booked.id, 'blocked')).rejects.toThrow(/booked/i);
    await expect(slotService.remove(booked.id)).rejects.toThrow(/booked/i);
    await expect(
      slotService.update(booked.id, { courtId: booked.court_id, date: booked.date, startTime: '06:00', endTime: '07:00', price: '1000' })
    ).rejects.toThrow(/booked/i);
  });

  it('lets an owner block and unblock an available slot', async () => {
    const day = await slotService.getByDate(addDaysISO(todayISO(), 1));
    const free = day.find((s) => s.status === 'available');
    expect(free).toBeTruthy();
    if (!free) return;

    expect((await slotService.setStatus(free.id, 'blocked')).status).toBe('blocked');
    expect((await slotService.setStatus(free.id, 'available')).status).toBe('available');
  });
});
