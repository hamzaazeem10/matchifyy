import { describe, expect, it } from 'vitest';
import { discoveryService } from '@/services/discoveryService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { slotService } from '@/services/slotService';
import { bookingService } from '@/services/bookingService';
import { formatDistance, haversineKm } from '@/utils/geo';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type { DiscoverFacility } from '@/types';

const F7 = { lat: 33.7215, lng: 73.056 }; // F-7, Islamabad
const all = async (query: Parameters<typeof discoveryService.search>[0] = {}) => (await discoveryService.search({ pageSize: 50, ...query })).data;
const names = (list: DiscoverFacility[]) => list.map((f) => f.name);

describe('geo helpers', () => {
  it('computes great-circle distance', () => {
    expect(haversineKm(F7, F7)).toBe(0);
    const saddar = { lat: 33.597, lng: 73.048 };
    expect(haversineKm(F7, saddar)).toBeGreaterThan(13);
    expect(haversineKm(F7, saddar)).toBeLessThan(15);
    expect(haversineKm(saddar, F7)).toBeCloseTo(haversineKm(F7, saddar), 6);
  });

  it('formats short distances in metres and longer ones in kilometres', () => {
    expect(formatDistance(0.4)).toBe('400 m');
    expect(formatDistance(0.03)).toBe('50 m');
    expect(formatDistance(1.234)).toBe('1.2 km');
    expect(formatDistance(13.84)).toBe('13.8 km');
  });
});

describe('what players can see', () => {
  it('only lists open facilities that have a bookable court, all in Islamabad or Rawalpindi', async () => {
    const list = await all();
    const closed = groundService.getSnapshot().filter((f) => f.status !== 'active').map((f) => f.name);
    expect(closed.length).toBeGreaterThan(0);
    closed.forEach((name) => expect(names(list)).not.toContain(name));
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((f) => f.region === 'Islamabad' || f.region === 'Rawalpindi')).toBe(true);
  });

  it('builds each card from live court data: active courts, their sports and the cheapest price', async () => {
    const courts = courtService.getSnapshot();
    for (const f of await all()) {
      const active = courts.filter((c) => c.ground_id === f.id && c.status === 'active');
      expect(f.courtsCount).toBe(active.length);
      expect(f.startingPricePerHour).toBe(Math.min(...active.map((c) => c.base_price_per_hour)));
      expect(f.sports.map((s) => s.id).sort()).toEqual([...new Set(active.map((c) => c.sport_id))].sort());
    }
  });

  it('counts open slots today and finds the next one, from slots that are really bookable', async () => {
    const slots = slotService.getSnapshot();
    const courts = courtService.getSnapshot();
    for (const f of await all()) {
      const ids = new Set(courts.filter((c) => c.ground_id === f.id && c.status === 'active').map((c) => c.id));
      const open = slots.filter((s) => ids.has(s.court_id) && s.status === 'available' && !hasTimePassed(s.date, s.start_time));
      expect(f.openSlotsToday).toBe(open.filter((s) => s.date === todayISO()).length);
      expect(!!f.nextSlot).toBe(open.length > 0);
    }
  });
});

describe('filters and search', () => {
  it('filters by sport, city, price and rating', async () => {
    const padel = await all({ sportId: 'sport_padel' });
    expect(padel.length).toBeGreaterThan(0);
    expect(padel.every((f) => f.sports.some((s) => s.id === 'sport_padel'))).toBe(true);

    const rwp = await all({ region: 'Rawalpindi' });
    expect(rwp.length).toBeGreaterThan(0);
    expect(rwp.every((f) => f.region === 'Rawalpindi')).toBe(true);

    const cheap = await all({ maxPrice: 3000 });
    expect(cheap.every((f) => f.startingPricePerHour <= 3000)).toBe(true);
    expect(cheap.length).toBeLessThan((await all()).length);

    const top = await all({ minRating: 4.5 });
    expect(top.every((f) => f.rating >= 4.5)).toBe(true);
  });

  it('searches by name, area and sport, ignoring case', async () => {
    expect(names(await all({ search: 'green valley' }))).toContain('Green Valley Arena');
    expect(names(await all({ search: 'saddar' }))).toEqual(['Saddar Sports Hub']);
    expect((await all({ search: 'padel' })).every((f) => f.sports.some((s) => s.name === 'Padel'))).toBe(true);
    expect(await all({ search: 'zzz-nothing' })).toEqual([]);
  });

  it('can limit results to facilities with open slots', async () => {
    const open = await all({ hasOpenSlots: true });
    expect(open.every((f) => !!f.nextSlot)).toBe(true);
  });
});

describe('sorting and distance', () => {
  it('sorts by rating and by price both ways', async () => {
    const ratings = (await all({ sort: 'rating' })).map((f) => f.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
    const asc = (await all({ sort: 'price_asc' })).map((f) => f.startingPricePerHour);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const desc = (await all({ sort: 'price_desc' })).map((f) => f.startingPricePerHour);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
  });

  it('only reports distance when the player’s location is known, and sorts nearest first', async () => {
    expect((await all()).every((f) => f.distanceKm === undefined)).toBe(true);

    const near = await all({ origin: F7, sort: 'distance' });
    expect(near.every((f) => typeof f.distanceKm === 'number')).toBe(true);
    const km = near.map((f) => f.distanceKm as number);
    expect(km).toEqual([...km].sort((a, b) => a - b));
    expect(near[0].name).toBe('Green Valley Arena'); // it is in F-7
    expect(near[0].distanceKm).toBeLessThan(0.1);

    const saddar = groundService.getSnapshot().find((g) => g.name === 'Saddar Sports Hub');
    const hit = near.find((f) => f.name === 'Saddar Sports Hub');
    expect(hit?.distanceKm).toBeCloseTo(haversineKm(F7, { lat: saddar?.latitude as number, lng: saddar?.longitude as number }), 6);
  });

  it('limits results to a radius, and falls back to "recommended" when asked for nearest without a location', async () => {
    const within5 = await all({ origin: F7, maxDistanceKm: 5 });
    expect(within5.length).toBeGreaterThan(0);
    expect(within5.every((f) => (f.distanceKm as number) <= 5)).toBe(true);
    expect(within5.length).toBeLessThan((await all({ origin: F7 })).length);

    expect(names(await all({ sort: 'distance' }))).toEqual(names(await all({ sort: 'recommended' })));
  });

  it('paginates', async () => {
    const page1 = await discoveryService.search({ pageSize: 2, page: 1 });
    const page2 = await discoveryService.search({ pageSize: 2, page: 2 });
    expect(page1.data).toHaveLength(2);
    expect(page1.totalPages).toBe(Math.ceil(page1.total / 2));
    expect(page2.data[0].id).not.toBe(page1.data[0].id);
    expect((await discoveryService.search({ pageSize: 2, page: 99 })).page).toBe(page1.totalPages);
  });
});

describe('facility detail', () => {
  it('shows only bookable courts, plus amenities, hours and reviews', async () => {
    const detail = await discoveryService.getFacility('grd_001');
    const courts = courtService.getSnapshot();
    const maintenance = courts.find((c) => c.ground_id === 'grd_001' && c.status === 'maintenance');
    expect(maintenance).toBeTruthy(); // the seed has one court under maintenance here
    expect(detail.courts.map((c) => c.id)).not.toContain(maintenance?.id);
    expect(detail.courts).toHaveLength(courts.filter((c) => c.ground_id === 'grd_001' && c.status === 'active').length);
    expect(detail.amenities.length).toBeGreaterThan(0);
    expect(detail.openingHours).toMatch(/10:00 AM/);
    expect(detail.reviews).toHaveLength(5);
    expect(detail.reviews.every((r) => r.rating >= 1 && r.rating <= 5 && r.playerName && r.comment)).toBe(true);
  });

  it('reports not-found (404) for an unknown or closed facility', async () => {
    await expect(discoveryService.getFacility('nope')).rejects.toMatchObject({ statusCode: 404 });
    const closed = groundService.getSnapshot().find((f) => f.status !== 'active');
    await expect(discoveryService.getFacility(closed?.id as string)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('availability reflects the owner’s changes in real time', () => {
  const tomorrow = addDaysISO(todayISO(), 1);

  it('lists only open, not-yet-started slots on active courts, soonest first', async () => {
    const availability = await discoveryService.getAvailability('grd_001', tomorrow);
    const courts = courtService.getSnapshot();
    expect(availability.map((a) => a.courtId)).not.toContain(courts.find((c) => c.status === 'maintenance' && c.ground_id === 'grd_001')?.id);

    const raw = slotService.getSnapshot();
    for (const court of availability) {
      const expected = raw.filter((s) => s.court_id === court.courtId && s.date === tomorrow && s.status === 'available').map((s) => s.id);
      expect(court.slots.map((s) => s.id).sort()).toEqual(expected.sort());
      const times = court.slots.map((s) => s.startTime);
      expect(times).toEqual([...times].sort());
    }
  });

  it('returns empty lists for a day with no slots', async () => {
    const far = await discoveryService.getAvailability('grd_001', addDaysISO(todayISO(), 60));
    expect(far.length).toBeGreaterThan(0);
    expect(far.every((c) => c.slots.length === 0)).toBe(true);
  });

  it('hides a slot the owner blocks and shows it again when unblocked', async () => {
    const slot = (await discoveryService.getAvailability('grd_001', tomorrow)).flatMap((c) => c.slots)[0];
    expect(slot).toBeTruthy();
    const has = async () => (await discoveryService.getAvailability('grd_001', tomorrow)).some((c) => c.slots.some((s) => s.id === slot.id));

    await slotService.setStatus(slot.id, 'blocked');
    expect(await has()).toBe(false);
    await slotService.setStatus(slot.id, 'available');
    expect(await has()).toBe(true);
  });

  it('shows a slot again after its booking is cancelled', async () => {
    const booking = (await bookingService.list({ status: 'confirmed', paymentStatus: 'paid', pageSize: 500 })).data.find((b) => b.booking_date > todayISO());
    expect(booking).toBeTruthy();
    if (!booking) return;
    const has = async () => (await discoveryService.getAvailability(booking.ground_id, booking.booking_date)).some((c) => c.slots.some((s) => s.id === booking.slot_id));

    expect(await has()).toBe(false); // booked, so not on offer
    await bookingService.cancel(booking.id);
    expect(await has()).toBe(true); // freed, so players can book it again
  });
});
