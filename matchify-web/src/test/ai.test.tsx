// Phase 7 screens in demo mode (no backend): the AI surfaces render, never block, and the chat assistant works.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { aiService } from '@/services/aiService';
import { combineForecasts } from '@/utils/ai';
import type { DemandForecast, InjuryRisk, RivalsView } from '@/types';

const WAIT = { timeout: 8000 };
afterEach(() => vi.restoreAllMocks());

describe('player dashboard', () => {
  it('shows suggested times, training load and recommendations with reasons', async () => {
    signInAs('player');
    renderApp('/dashboard');
    const times = await screen.findByLabelText('Suggested times', {}, WAIT);
    await waitFor(() => expect(within(times).getAllByRole('link', { name: /^Book / }).length).toBeGreaterThan(0), WAIT);
    const link = within(times).getAllByRole('link', { name: /^Book / })[0]!;
    expect(link.getAttribute('href')).toMatch(/^\/book\/[^?]+\?.*date=\d{4}-\d{2}-\d{2}/);
    const load = await screen.findByLabelText('Training load', {}, WAIT);
    expect(within(load).getByText('Low')).toBeTruthy();
    expect(within(load).getByText(/not medical advice/)).toBeTruthy();
    expect(await screen.findByText('Picked for you from where players like you book', {}, WAIT)).toBeTruthy();
  });

  it('hides suggestions quietly when they fail', async () => {
    vi.spyOn(aiService, 'slotSuggestions').mockRejectedValue(new Error('down'));
    vi.spyOn(aiService, 'recommendations').mockRejectedValue(new Error('down'));
    signInAs('player');
    renderApp('/dashboard');
    expect(await screen.findByText('Top-rated places to play', {}, WAIT)).toBeTruthy(); // falls back to top-rated
    await waitFor(() => expect(screen.queryByLabelText('Suggested times')).toBeNull(), WAIT);
  });
});

describe('booking with a heavy week', () => {
  const critical: InjuryRisk = {
    score: 88,
    level: 'Critical',
    signals: [{ code: 'back_to_back', text: 'back-to-back sessions' }],
    week: { sessions: 9, hours: 11, sports: ['Futsal'] },
    advice: 'That’s a heavy load for one week.',
  };

  it('asks the player to read the advice before continuing, but never blocks', async () => {
    vi.spyOn(aiService, 'injuryRisk').mockResolvedValue(critical);
    const user = userEvent.setup();
    signInAs('player');
    const { discoveryService } = await import('@/services/discoveryService');
    const f = (await discoveryService.search({ hasOpenSlots: true, pageSize: 1 })).data[0]!;
    renderApp(`/book/${f.id}`);
    // Tomorrow, so the test doesn't depend on the time of day (late at night, today has no slots left).
    const days = within(await screen.findByRole('group', { name: 'Choose a date' }, WAIT)).getAllByRole('button');
    await user.click(days[1]!);
    const slots = await screen.findAllByRole('button', { name: /AM|PM/ }, WAIT);
    await user.click(slots.find((b) => !(b as HTMLButtonElement).disabled)!);
    await user.click(screen.getAllByRole('button', { name: 'Continue to review' }).at(-1)!);
    const note = await screen.findByRole('note', { name: 'Rest advice' }, WAIT);
    expect(within(note).getByText(/Critical training load/)).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /cancellation policy/ }));
    await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
    expect(await screen.findByText('Please read the rest advice and tick the box to continue.')).toBeTruthy();
    await user.click(within(note).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
    await waitFor(() => expect(screen.queryByRole('note', { name: 'Rest advice' })).toBeNull(), WAIT);
  });
});

describe('demand forecast', () => {
  it('combines facilities: expected bookings add up, the heat map averages', () => {
    const f = (id: string, n: number, score: number): DemandForecast => ({
      facilityId: id,
      source: 'model',
      daily: [{ date: '2026-12-07', expectedBookings: n, booked: 1, slots: 10 }],
      heatmap: [{ dow: 1, hour: 19, score }],
      typicalPerDay: 3,
      surgeTomorrow: false,
      expectedTomorrow: n,
    });
    const v = combineForecasts([f('1', 4, 0.8), f('2', 2.5, 0.4)]);
    expect(v.days).toEqual([{ date: '2026-12-07', expected: 6.5, booked: 2, slots: 20 }]);
    expect(v.heat.get('1|19')).toBeCloseTo(0.6);
    expect(v.top[0]).toMatchObject({ dow: 1, hour: 19 });
  });

  it('owners see it on Analytics with a busy-day warning', async () => {
    vi.spyOn(aiService, 'demand').mockResolvedValue([
      { facilityId: 'x', source: 'model', daily: [{ date: '2026-12-07', expectedBookings: 9, booked: 2, slots: 12 }], heatmap: [{ dow: 1, hour: 19, score: 0.9 }], typicalPerDay: 4, surgeTomorrow: true, expectedTomorrow: 9 },
    ]);
    signInAs('ground_owner');
    renderApp('/analytics');
    const card = await screen.findByLabelText('Demand forecast', {}, WAIT);
    expect(await within(card).findByText(/Busy day tomorrow: about 9 bookings against 4/, {}, WAIT)).toBeTruthy();
    expect(within(card).getByText('AI forecast')).toBeTruthy();
    expect(within(card).getByLabelText('Monday 7 PM: 90% likely to be booked')).toBeTruthy();
  });
});

describe('rivals', () => {
  const view: RivalsView = {
    optedIn: true,
    teams: [{ id: '1', name: 'Falcons', isCaptain: true }],
    rivals: [
      {
        myTeam: { id: '1', name: 'Falcons', isCaptain: true },
        rival: { id: '2', name: 'Hawks', captainName: 'Bilal', members: 7 },
        sport: { id: 'sport_futsal', name: 'Futsal' },
        tier: 'regular',
        active: true,
        record: { wins: 2, losses: 1, draws: 0, played: 3, close: 2 },
        lastPlayed: '2026-11-20',
        suggestion: {
          facilityId: '9',
          facilityName: 'Arena',
          area: 'F-7',
          slots: [{ slotId: '50', facilityId: '9', facilityName: 'Arena', area: 'F-7', courtId: '3', courtName: 'Pitch 1', sport: { id: 'sport_futsal', name: 'Futsal' }, date: '2026-12-10', startTime: '19:00', endTime: '20:00', price: 4000, reasons: [] }],
        },
      },
    ],
    challenges: [
      {
        id: '7', direction: 'incoming', myTeam: { id: '1', name: 'Falcons' }, rival: { id: '3', name: 'Eagles', captainName: 'Ali' }, sport: { id: 'sport_futsal', name: 'Futsal' }, message: 'Rematch?', status: 'pending', stage: 'pending',
        proposedSlots: [{ slotId: '60', facilityId: '9', facilityName: 'Arena', area: 'F-7', courtId: '3', courtName: 'Pitch 1', sport: { id: 'sport_futsal', name: 'Futsal' }, date: '2026-12-11', startTime: '20:00', endTime: '21:00', price: 4000, reasons: [], available: true }],
        createdAt: '2026-12-01T10:00:00Z',
      },
    ],
  };

  it('shows the head-to-head, sends a challenge and accepts one', async () => {
    vi.spyOn(aiService, 'rivals').mockResolvedValue(view);
    const challenge = vi.spyOn(aiService, 'challenge').mockResolvedValue({ id: '8' });
    const act = vi.spyOn(aiService, 'actOnChallenge').mockResolvedValue();
    const user = userEvent.setup();
    signInAs('team_captain');
    renderApp('/rivals');
    const list = await screen.findByLabelText('Your rivals', {}, WAIT);
    expect(within(list).getByText('Regular rivals')).toBeTruthy();
    expect(within(list).getByLabelText('Head-to-head record').textContent).toContain('2 won · 1 lost · 0 drawn');
    await user.click(within(list).getByRole('button', { name: 'Send challenge' }));
    await waitFor(() => expect(challenge).toHaveBeenCalledWith('1', '2', ['50'], undefined));

    const ch = await screen.findByLabelText('Challenges', {}, WAIT);
    expect(within(ch).getByText(/Eagles challenged Falcons/)).toBeTruthy();
    await user.click(within(ch).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(act).toHaveBeenCalledWith('7', { action: 'accept', slotId: '60' }));
  });

  it('blocks a rival after asking, and lists blocked teams to unblock', async () => {
    vi.spyOn(aiService, 'rivals').mockResolvedValue({ ...view, blocked: [{ teamId: '1', rival: { id: '4', name: 'Crows' } }] });
    const block = vi.spyOn(aiService, 'blockRival').mockResolvedValue();
    const unblock = vi.spyOn(aiService, 'unblockRival').mockResolvedValue();
    const user = userEvent.setup();
    signInAs('team_captain');
    renderApp('/rivals');
    await user.click(await screen.findByRole('button', { name: 'Block Hawks' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Block Hawks?' });
    expect(block).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Block' }));
    await waitFor(() => expect(block).toHaveBeenCalledWith('1', '2'));
    await user.click(await screen.findByRole('button', { name: 'Unblock Crows' }, WAIT));
    await waitFor(() => expect(unblock).toHaveBeenCalledWith('1', '4'));
  });
});

describe('chat assistant', () => {
  it('answers, follows links and passes a question to support', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
    const chat = await screen.findByRole('dialog', { name: 'Matchify assistant' });
    await user.click(await within(chat).findByRole('button', { name: 'How do I book a ground?' }, WAIT));
    expect(await within(chat).findByText(/Open Discover, pick a facility/, {}, WAIT)).toBeTruthy();

    await user.type(within(chat).getByLabelText('Message'), 'qwerty');
    await user.click(within(chat).getByRole('button', { name: 'Send' }));
    await user.click(await within(chat).findByRole('button', { name: 'Talk to support' }, WAIT));
    const form = within(chat).getByRole('form', { name: 'Contact support' });
    await user.selectOptions(within(form).getByLabelText('What’s it about?'), 'payment');
    await user.type(within(form).getByLabelText('What happened?'), 'I was charged twice');
    await user.click(within(form).getByRole('button', { name: 'Send to support' }));
    expect(await within(chat).findByText(/Ticket #\d+ is with our support team \(high priority\)/, {}, WAIT)).toBeTruthy();

    await user.click(within(chat).getByRole('button', { name: 'Open Discover' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Matchify assistant' })).toBeNull());
    expect(await screen.findByRole('heading', { name: /Discover|Find/ }, WAIT)).toBeTruthy();
  });
});

describe('admin', () => {
  it('the AI page says plainly when the AI service isn’t set up', async () => {
    signInAs('admin');
    renderApp('/admin/ai');
    expect(await screen.findByText('AI service not set up', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/Every AI feature still works with simpler rule-based answers/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retrain now' })).toBeNull();
  });

  it('support tickets: open one, a reply is required to resolve', async () => {
    vi.spyOn(aiService, 'tickets').mockResolvedValue([{ id: '4', subject: 'Charged twice', description: 'Help', category: 'payment', status: 'open', priority: 'high', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), user: { id: '9', name: 'Zara Iqbal', email: 'z@x.pk' } }]);
    vi.spyOn(aiService, 'ticket').mockResolvedValue({ id: '4', subject: 'Charged twice', description: 'Help', category: 'payment', status: 'open', priority: 'high', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), user: { id: '9', name: 'Zara Iqbal', email: 'z@x.pk' }, transcript: [{ id: '1', sender: 'user', text: 'refund please', createdAt: new Date().toISOString() }] });
    const update = vi.spyOn(aiService, 'updateTicket').mockResolvedValue({} as never);
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/support');
    await user.click(await screen.findByRole('button', { name: /#4 Charged twice/ }, WAIT));
    const drawer = await screen.findByRole('dialog', { name: /#4 Charged twice/ }, WAIT);
    expect(await within(drawer).findByText('refund please', {}, WAIT)).toBeTruthy();
    await user.selectOptions(within(drawer).getByLabelText('Status'), 'resolved');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(drawer).findByText('Write a short reply for the user (at least 5 characters).')).toBeTruthy();
    await user.type(within(drawer).getByLabelText('Reply to the user (required)'), 'Refunded to your wallet.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('4', 'resolved', 'Refunded to your wallet.'));
  });
});
