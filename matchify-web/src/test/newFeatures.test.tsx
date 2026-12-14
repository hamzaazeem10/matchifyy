// Player photos, bios and the directory, upcoming events, adverts, history, "How the AI works", and the booking checks.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { advertProblems, advertService, MAX_OPEN_ADVERTS } from '@/services/advertService';
import { bookingService } from '@/services/bookingService';
import { eventService } from '@/services/eventService';
import { notificationService } from '@/services/notificationService';
import { profileService } from '@/services/profileService';
import { settingsService } from '@/services/settingsService';
import { slotService } from '@/services/slotService';
import { teamService } from '@/services/teamService';
import { tournamentService } from '@/services/tournamentService';
import { findOpenSlot } from '@/test/openSlot';
import { renderApp, signInAs } from '@/test/renderApp';
import { matchFit, MATCH_WEIGHTS, noShowChance, trainingLoad } from '@/utils/aiExplain';
import { mediaUrl, preparePicture } from '@/utils/media';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AdvertInput } from '@/types';

const WAIT = { timeout: 8000 };
const { player, team_captain: captain, ground_owner: owner, admin } = DEMO_ACCOUNTS;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('player photos and bios', () => {
  it('only shows pictures from places we trust', () => {
    expect(mediaUrl('/api/media/0b7e')).toBe('/api/media/0b7e');
    expect(mediaUrl('https://lh3.googleusercontent.com/a/x')).toBe('https://lh3.googleusercontent.com/a/x');
    expect(mediaUrl(PNG)).toBe(PNG);
    for (const bad of ['javascript:alert(1)', 'http://plain.example/x.png', 'data:text/html,<b>x</b>', '', null, undefined]) expect(mediaUrl(bad)).toBeUndefined();
  });

  it('refuses files that aren’t pictures, empty files and huge ones, with a clear reason', async () => {
    const shape = { maxSide: 512, maxBytes: 1024 };
    await expect(preparePicture(new File(['x'], 'cv.pdf', { type: 'application/pdf' }), shape)).rejects.toThrow('Choose a PNG, JPEG or WebP picture.');
    await expect(preparePicture(new File([], 'a.png', { type: 'image/png' }), shape)).rejects.toThrow('That file is empty.');
    const huge = new File(['x'], 'a.png', { type: 'image/png' });
    Object.defineProperty(huge, 'size', { value: 16 * 1024 * 1024 });
    await expect(preparePicture(huge, shape)).rejects.toThrow('under 15 MB');
  });

  it('adds a photo and a bio in Settings, shows them on the profile, and asks before removing the photo', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings/profile');
    await screen.findByRole('button', { name: 'Add photo' }, WAIT);
    fireEvent.change(screen.getByLabelText('Choose a profile photo'), { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } });
    expect(await screen.findByText('Photo updated', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Change photo' }, WAIT)).toBeTruthy();

    const bio = screen.getByLabelText(/About you/);
    await user.clear(bio);
    await user.type(bio, 'Left winger, free after 7 PM.');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Profile updated', {}, WAIT)).toBeTruthy();

    const profile = await profileService.getProfile(player.id, player);
    expect(profile.bio).toBe('Left winger, free after 7 PM.');
    expect(profile.photoUrl).toMatch(/^data:image\/png/);

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove your photo?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove photo' }));
    expect(await screen.findByText('Photo removed', {}, WAIT)).toBeTruthy();
    expect((await profileService.getProfile(player.id, player)).photoUrl).toBeUndefined();
  }, 30000);

  it('opens a player card with a link to share', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp(`/players/${captain.id}`);
    await user.click(await screen.findByRole('button', { name: 'Player card' }, WAIT));
    const card = await screen.findByRole('dialog', { name: 'Player card' });
    expect(within(card).getByText('Usman Malik')).toBeTruthy();
    expect(within(card).getByRole('button', { name: new RegExp(`/players/${captain.id}`) })).toBeTruthy();
  }, 20000);
});

describe('players by sport', () => {
  it('lists the same sports the profile shows, and filters by sport, level and name together', async () => {
    const all = await profileService.listPlayers({ pageSize: 60 }, player);
    expect(all.total).toBeGreaterThan(5);
    const one = all.data[0];
    expect((await profileService.getProfile(one.id, player)).skills.map((s) => s.sportId).sort()).toEqual(one.sports.map((s) => s.sportId).sort());

    const { sportId, level } = one.sports[0];
    const some = await profileService.listPlayers({ sportId, level, pageSize: 60 }, player);
    expect(some.data.map((p) => p.id)).toContain(one.id);
    // Both must be true of the same sport: an advanced padel player isn't an advanced futsal player.
    expect(some.data.every((p) => p.sports.some((s) => s.sportId === sportId && s.level === level))).toBe(true);
    expect(all.sports.find((s) => s.sportId === sportId)?.players).toBe(all.data.filter((p) => p.sports.some((s) => s.sportId === sportId)).length);
    expect((await profileService.listPlayers({ search: one.name.toUpperCase() }, player)).data.map((p) => p.id)).toContain(one.id);
  });

  it('never shows contact details or the reliability score', async () => {
    const { data } = await profileService.listPlayers({}, player);
    expect(Object.keys(data[0]).sort()).toEqual(['bio', 'id', 'isCaptain', 'matchesPlayed', 'name', 'photoUrl', 'rating', 'reviewsCount', 'sports']);
  });

  it('keeps the sport in the address and offers a way back from an empty result', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/players');
    const sports = await screen.findByRole('group', { name: 'Filter by sport' }, WAIT);
    await waitFor(() => expect(within(sports).getAllByRole('button').length).toBeGreaterThan(3), WAIT);
    await user.click(within(sports).getByRole('button', { name: /Futsal/ }));
    await waitFor(() => expect(within(sports).getByRole('button', { name: /Futsal/ }).getAttribute('aria-pressed')).toBe('true'), WAIT);
    await user.type(screen.getByRole('searchbox', { name: 'Search players by name' }), 'zzzz');
    expect(await screen.findByText('No players match', {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('heading', { name: 'Players found' }, WAIT)).toBeTruthy();
  }, 25000);
});

describe('upcoming events', () => {
  it('lists open tournaments and matches, soonest first, and nothing finished', async () => {
    const events = await eventService.upcoming({ days: 60 }, player);
    expect(events.some((e) => e.kind === 'tournament')).toBe(true);
    expect(events.some((e) => e.kind === 'match')).toBe(true);
    const keys = events.map((e) => `${e.date}${e.startTime ?? ''}`);
    expect(keys).toEqual([...keys].sort());
    expect(events.every((e) => (e.endDate ?? e.date) >= todayISO())).toBe(true);
    expect((await eventService.upcoming({ kind: 'tournament' }, player)).every((e) => e.kind === 'tournament')).toBe(true);
  });

  it('keeps a tournament further ahead when there are more matches than fit', async () => {
    const few = await eventService.upcoming({ days: 60, limit: 5 }, player);
    expect(few).toHaveLength(5);
    expect(few.some((e) => e.title === 'Islamabad Futsal Cup')).toBe(true);
    const keys = few.map((e) => `${e.date}${e.startTime ?? ''}`);
    expect(keys).toEqual([...keys].sort());
  });

  it('marks a tournament as mine for every player of an entered team, not only its captain', async () => {
    const teamId = teamService.peekCaptainedTeams(captain.id)[0];
    const member = teamService.peekMemberIds(teamId).find((id) => id !== captain.id);
    const entered = (await tournamentService.historyOf(captain.id, captain)).find((t) => t.teamId === teamId);
    expect(entered, 'the demo captain’s team is in a tournament').toBeTruthy();
    expect(tournamentService.peekIsEntered(entered!.id, captain.id)).toBe(true);
    if (member) expect(tournamentService.peekIsEntered(entered!.id, member)).toBe(true);
    expect(tournamentService.peekIsEntered(entered!.id, 'usr_nobody')).toBe(false);
  });

  it('shows them on their own page and on the dashboard', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/events');
    expect(await screen.findByRole('heading', { name: 'Upcoming events', level: 1 }, WAIT)).toBeTruthy();
    await user.click(await screen.findByRole('tab', { name: /Tournaments/ }, WAIT));
    expect(await screen.findByRole('link', { name: 'Islamabad Futsal Cup' }, WAIT)).toBeTruthy();
    cleanup();
    renderApp('/dashboard');
    expect(await screen.findByRole('link', { name: /See all upcoming events/ }, WAIT)).toBeTruthy();
  }, 25000);
});

describe('tournament notices reach the players', () => {
  it('a new tournament is announced to people who play that sport', async () => {
    const before = (await notificationService.getAll('team_captain')).length;
    const grounds = (await import('@/services/groundService')).groundService.getSnapshot();
    const courts = (await import('@/services/courtService')).courtService.getSnapshot();
    const sport = teamService.peekTeamSports(captain.id)[0];
    const ground = grounds.find((g) => g.owner_id === owner.id && g.status === 'active' && courts.some((c) => c.ground_id === g.id && c.sport_id === sport && c.status === 'active'))!;
    const t = await tournamentService.create(owner, { facilityId: ground.id, sportId: sport, name: 'Announced Cup', startDate: addDaysISO(todayISO(), 9), endDate: addDaysISO(todayISO(), 10), maxTeams: 4, format: 'knockout' });
    const notes = await notificationService.getAll('team_captain');
    expect(notes.length).toBe(before + 1);
    expect(notes[0]).toMatchObject({ category: 'suggestion', actionPath: `/tournaments/${t.id}`, message: expect.stringContaining('Announced Cup') });
  });
});

describe('adverts', () => {
  const good = (over: Partial<AdvertInput> = {}): AdvertInput => ({ title: 'Ladies’ padel evening', body: 'Every Thursday at 7 PM, coaching included.', facilityId: 'grd_001', linkUrl: '', startsOn: todayISO(), endsOn: addDaysISO(todayISO(), 6), ...over });

  it('checks every field, and only accepts https links', () => {
    const check = (over: Partial<AdvertInput>, keepStart?: string) => advertProblems(good(over), { needsFacility: true, keepStart });
    expect(check({})).toEqual({});
    expect(check({ title: 'Hey', body: 'Too short', facilityId: null })).toMatchObject({ title: expect.any(String), body: expect.any(String), facilityId: expect.any(String) });
    for (const linkUrl of ['http://example.com', 'javascript:alert(1)', 'example.com', 'https://user:pass@example.com', 'https://localhost']) expect(check({ linkUrl }).linkUrl, linkUrl).toBeTruthy();
    expect(check({ linkUrl: 'https://example.com/offer' })).toEqual({});
    const yesterday = addDaysISO(todayISO(), -1);
    expect(check({ startsOn: yesterday }).startsOn).toBeTruthy();
    expect(check({ startsOn: yesterday }, yesterday).startsOn).toBeUndefined(); // one that already started can still be edited
    expect(check({ endsOn: addDaysISO(todayISO(), 59) })).toEqual({});
    expect(check({ endsOn: addDaysISO(todayISO(), 60) }).endsOn).toMatch(/at most 60 days/);
  });

  it('players see an advert only after approval, and again only after an edit is approved', async () => {
    const shown = async () => (await advertService.active()).map((a) => a.id);
    const ad = await advertService.create(owner, good());
    expect(ad.status).toBe('pending');
    expect(await shown()).not.toContain(ad.id);
    expect((await notificationService.getAll('admin'))[0]).toMatchObject({ title: 'Advert to review', actionPath: '/admin/adverts' });

    await expect(advertService.review(owner, ad.id, 'approved')).rejects.toMatchObject({ statusCode: 403 });
    await advertService.review(admin, ad.id, 'approved');
    expect(await shown()).toContain(ad.id);

    expect((await advertService.update(owner, ad.id, good({ title: 'Ladies’ padel night' }))).status).toBe('pending');
    expect(await shown()).not.toContain(ad.id);

    await expect(advertService.review(admin, ad.id, 'rejected', 'No')).rejects.toMatchObject({ statusCode: 400 });
    const rejected = await advertService.review(admin, ad.id, 'rejected', 'Please add the price.');
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'Please add the price.' });
    await advertService.withdraw(owner, ad.id);
    await expect(advertService.update(owner, ad.id, good())).rejects.toMatchObject({ statusCode: 409 });
  });

  it('keeps players out, other owners’ adverts private, and limits how many can be open', async () => {
    await expect(advertService.create(player, good())).rejects.toMatchObject({ statusCode: 403 });
    const other = { ...owner, id: 'usr_owner_99' };
    const mine = (await advertService.mine(owner))[0];
    await expect(advertService.withdraw(other, mine.id)).rejects.toMatchObject({ statusCode: 404 });
    const made: string[] = [];
    for (;;) {
      const open = (await advertService.mine(owner)).filter((a) => (a.status === 'pending' || a.status === 'approved') && !a.ended).length;
      if (open >= MAX_OPEN_ADVERTS) break;
      made.push((await advertService.create(owner, good())).id);
    }
    await expect(advertService.create(owner, good())).rejects.toMatchObject({ statusCode: 422 });
    for (const id of made) await advertService.withdraw(owner, id);
  });

  it('an owner writes one with a preview, and is asked before losing it', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/adverts');
    await user.click(await screen.findByRole('button', { name: 'New advert' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'New advert' });
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    expect(within(dialog).getByText('Give the advert a title of at least 5 characters.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Title/), 'Half price mornings');
    expect(within(within(dialog).getByRole('region', { name: 'Preview' })).getByText('Half price mornings')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const ask = await screen.findByRole('dialog', { name: 'Discard this advert?' });
    await user.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    await user.type(within(dialog).getByLabelText(/What’s on offer/), 'All courts are half price before 11 AM this month.');
    await user.selectOptions(within(dialog).getByLabelText(/Facility/), 'grd_001');
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('Sent for approval', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Edit Half price mornings' }, WAIT)).toBeTruthy();
  }, 30000);

  it('an admin approves one after confirming, and players see it labelled as an advert', async () => {
    const user = userEvent.setup();
    const ad = await advertService.create(admin, good({ title: 'Admin notice for players', facilityId: null }));
    expect(ad.status).toBe('approved'); // an admin's own post needs no approval
    signInAs('admin');
    renderApp('/admin/adverts');
    await user.click(await screen.findByRole('button', { name: 'Approve New floodlights are in' }, WAIT));
    await user.click(within(await screen.findByRole('dialog', { name: 'Approve this advert?' })).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Advert approved', {}, WAIT)).toBeTruthy();
    cleanup();
    signInAs('player');
    renderApp('/discover');
    const strip = await screen.findByRole('region', { name: 'Adverts from venues' }, WAIT);
    expect(within(strip).getByText('Advert')).toBeTruthy();
    const first = within(strip).getByRole('heading', { level: 3 }).textContent;
    await user.click(within(strip).getByRole('button', { name: 'Next advert' }));
    expect(within(strip).getByRole('heading', { level: 3 }).textContent).not.toBe(first);
    expect(within(strip).getByRole('button', { name: /^(Pause|Play) adverts$/ })).toBeTruthy();
  }, 30000);
});

describe('history', () => {
  it('adds up each tournament from the team’s finished games', async () => {
    const items = await tournamentService.historyOf(captain.id, captain);
    expect(items.length).toBeGreaterThan(0);
    for (const t of items) {
      expect(t.won + t.lost + t.drawn).toBe(t.played);
      if (t.champion) expect(t.status).toBe('completed');
      if (t.status === 'registration') expect(t.played).toBe(0);
    }
    expect(items.map((t) => t.startDate)).toEqual([...items.map((t) => t.startDate)].sort().reverse());
  });

  it('shows only what is over, in tabs', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/history');
    expect(await screen.findByRole('heading', { name: 'History', level: 1 }, WAIT)).toBeTruthy();
    const tab = await screen.findByRole('tab', { name: /Bookings/ }, WAIT);
    await user.click(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText(/^Showing \d+ of \d+$/)).toBeTruthy();
    expect(screen.queryByText('Pending')).toBeNull();
  }, 20000);
});

describe('How the AI works', () => {
  it('its calculators follow the API’s own rules', () => {
    expect(Object.values(MATCH_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(matchFit({ skillGap: 0, distanceKm: 5, usualTime: true, reliability: 'Excellent' }).total).toBe(99);
    expect(matchFit({ skillGap: 2, distanceKm: 11, usualTime: false, reliability: 'Low' }).total).toBe(28); // 9 + 0 + 12.5 + 6
    expect(trainingLoad({ sessions: 3, mostInOneDay: 2, intense: true, over35: true })).toEqual({ score: 0, level: 'Low' });
    expect(trainingLoad({ sessions: 10, mostInOneDay: 3, intense: false, over35: false })).toEqual({ score: 84, level: 'Critical' }); // 49 + 15 + 20
    expect(noShowChance({ attended: 0, missed: 0, paidAhead: false, lastMinute: true })).toBeNull(); // no record, no guess
    expect(noShowChance({ attended: 1, missed: 4, paidAhead: false, lastMinute: false })).toBe(64);
    expect(noShowChance({ attended: 0, missed: 50, paidAhead: false, lastMinute: true })).toBe(90); // never certain
  });

  it('puts the features this person uses first, and works with the arrow keys', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/how-ai-works');
    const tabs = await screen.findAllByRole('tab', {}, WAIT);
    expect(tabs[0].textContent).toBe('No-show prediction');
    expect(tabs).toHaveLength(9);
    tabs[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: 'Demand forecast' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('link', { name: /See Analytics/ })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Player matching' }));
    expect(screen.getByText('96% fit')).toBeTruthy(); // 30 + 25 + 25 + 16
  }, 20000);
});

describe('booking checks', () => {
  it('warns about a clash as soon as the time is picked, before payment', async () => {
    const first = await findOpenSlot(captain, 6);
    await bookingService.createBooking(captain, { slotId: first.slot.id, method: 'cash', idempotencyKey: 'clash-1' });
    const other = slotService.getSnapshot().find((s) => s.id !== first.slot.id && s.date === first.date && s.status === 'available' && s.start_time === first.slot.startTime);
    expect(other, 'another court is free at that hour').toBeTruthy();
    const check = await bookingService.check(captain, other!.id);
    expect(check.ok).toBe(false);
    expect(check.problems[0]).toMatchObject({ code: 'clash', message: expect.stringMatching(/^You already have a booking at /) });
    await expect(bookingService.createBooking(captain, { slotId: other!.id, method: 'cash', idempotencyKey: 'clash-2' })).rejects.toMatchObject({ statusCode: 422 });
    expect((await bookingService.check(player, first.slot.id)).problems[0].code).toBe('unavailable'); // someone else has it
  });

  it('stops the player on the page with the reason', async () => {
    const user = userEvent.setup();
    vi.spyOn(bookingService, 'check').mockResolvedValue({ ok: false, problems: [{ code: 'paused', message: 'Booking is paused until 3 January 2027 because of repeated no-shows.' }], price: 3000, cashAllowed: true });
    const { slot, courtId, date } = await (async () => {
      vi.mocked(bookingService.check).mockResolvedValueOnce({ ok: true, problems: [], price: 3000, cashAllowed: true });
      return findOpenSlot(player, 5);
    })();
    signInAs('player');
    renderApp(`/book/grd_001?court=${courtId}&date=${date}&slot=${slot.id}`);
    const alert = await screen.findByText('You can’t book this time', {}, WAIT);
    expect(within(alert.closest('[role="alert"]') as HTMLElement).getByText(/Booking is paused until/)).toBeTruthy();
    const next = screen.getByRole('button', { name: 'Choose another time' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await user.click(next);
    expect(screen.queryByRole('heading', { name: 'Review your booking' })).toBeNull();
  }, 20000);

  it('never charges a price the player wasn’t shown', async () => {
    const { slot } = await findOpenSlot(player, 5);
    await expect(bookingService.createBooking(player, { slotId: slot.id, method: 'cash', idempotencyKey: 'price-1', expectedAmount: slot.price - 500 })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/price of this slot changed/) });
    expect((await bookingService.check(player, slot.id)).ok).toBe(true); // nothing was booked
    expect((await bookingService.createBooking(player, { slotId: slot.id, method: 'cash', idempotencyKey: 'price-2', expectedAmount: slot.price })).booking.total_amount).toBe(slot.price);
  });

  it('asks before sending money out of the wallet', async () => {
    const user = userEvent.setup();
    const { walletService, postMockWallet } = await import('@/services/walletService');
    postMockWallet(owner.id, 5000, 'topup', 'withdraw-confirm-fund', 'Test');
    const before = (await walletService.get(owner.id)).balance;
    signInAs('ground_owner');
    renderApp('/wallet');
    await user.type(await screen.findByLabelText('Withdrawal amount (PKR)', {}, WAIT), '1000');
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw PKR 1,000?' });
    expect((await walletService.get(owner.id)).balance).toBe(before); // nothing moves until they confirm
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw money' }));
    await waitFor(async () => expect((await walletService.get(owner.id)).balance).toBe(before - 1000), WAIT);
  }, 20000);
});

describe('settings service', () => {
  it('refuses a bio that is too long', async () => {
    await expect(settingsService.updateProfile(player, { fullName: 'Ahmed Khan', phone: '0300 1234567', bio: 'x'.repeat(301) })).rejects.toThrow('under 300 characters');
  });
});
