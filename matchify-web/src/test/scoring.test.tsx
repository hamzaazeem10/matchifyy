import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { findOpenSlot } from '@/test/openSlot';
import { bookingService } from '@/services/bookingService';
import { scoreProblems, scoringService } from '@/services/scoringService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { getNavSections } from '@/utils/navigation';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const captain = DEMO_ACCOUNTS.team_captain;
const owner = DEMO_ACCOUNTS.ground_owner;

beforeEach(() => scoringService.resetDemo());

async function newBooking(key: string) {
  const { slot } = await findOpenSlot(player, 4);
  return (await bookingService.createBooking(player, { slotId: slot.id, method: 'bank_transfer', idempotencyKey: key })).booking;
}

describe('scoring rules', () => {
  it('checks names and scores like the API', () => {
    expect(scoreProblems({ teamA: '', teamB: 'B', scoreA: 1, scoreB: 2 }).teamA).toBeTruthy();
    expect(scoreProblems({ teamA: 'Reds', teamB: 'reds', scoreA: 1, scoreB: 2 }).teamB).toMatch(/different/);
    expect(scoreProblems({ teamA: 'A', teamB: 'B', scoreA: -1, scoreB: 2 }).scoreA).toBeTruthy();
    expect(scoreProblems({ teamA: 'A', teamB: 'B', scoreA: 1.5, scoreB: 2 }).scoreA).toBeTruthy();
    expect(scoreProblems({ teamA: 'A', teamB: 'B', scoreA: 3, scoreB: 2 })).toEqual({});
  });

  it('the booker asks a scorer, who accepts; nobody can score a game that hasn’t started', async () => {
    const b = await newBooking('score-1');
    await expect(scoringService.ask(player, b.id, player.id)).rejects.toThrow(/someone else/);
    await expect(scoringService.ask(captain, b.id, player.id)).rejects.toMatchObject({ statusCode: 404 });

    const asked = await scoringService.ask(player, b.id, captain.id);
    expect(asked).toMatchObject({ scorer: { id: captain.id }, scorerStatus: 'requested' });
    await expect(scoringService.record(captain, b.id, { teamA: 'A', teamB: 'B', scoreA: 1, scoreB: 0 })).rejects.toMatchObject({ statusCode: 403 });

    expect((await scoringService.answer(captain, b.id, true)).scorerStatus).toBe('accepted');
    expect((await scoringService.mine(captain)).map((i) => i.bookingId)).toContain(b.id);
    await expect(scoringService.record(captain, b.id, { teamA: 'A', teamB: 'B', scoreA: 1, scoreB: 0 })).rejects.toMatchObject({ statusCode: 409 });
    await expect(scoringService.record(owner, b.id, { teamA: 'A', teamB: 'B', scoreA: 1, scoreB: 0 })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('scoring screens', () => {
  it('the player asks someone from My bookings', async () => {
    const user = userEvent.setup();
    await newBooking('score-2');
    signInAs('player');
    renderApp('/my-bookings');
    await user.click((await screen.findAllByText('Score', { selector: 'summary' }, WAIT))[0]!);
    await user.click((await screen.findAllByRole('button', { name: /Ask someone to keep score/ }, WAIT))[0]!);
    await user.type(screen.getByLabelText('Search for a scorer'), captain.full_name.split(' ')[0]!);
    await user.click(await screen.findByRole('button', { name: new RegExp(captain.full_name) }, WAIT));
    expect(await screen.findByText(`Scorer: ${captain.full_name}`, {}, WAIT)).toBeTruthy();
    expect(screen.getByText('Waiting for them to accept')).toBeTruthy();
  });

  it('the scorer accepts on the Scoring page, which is in the player menu', async () => {
    const user = userEvent.setup();
    const b = await newBooking('score-3');
    await scoringService.ask(player, b.id, captain.id);
    expect(getNavSections('team_captain').some((s) => s.items.some((i) => i.path === '/scoring'))).toBe(true);
    expect(getNavSections('ground_owner').some((s) => s.items.some((i) => i.path === '/scoring'))).toBe(false);
    signInAs('team_captain');
    renderApp('/scoring');
    expect(await screen.findByRole('heading', { name: 'Scoring', level: 1 }, WAIT)).toBeTruthy();
    const card = (await screen.findByText(`Booked by ${player.full_name} · ${b.reference}`, {}, WAIT)).closest('div.rounded-3xl') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText(/hasn’t confirmed this booking yet/, {}, WAIT)).toBeTruthy(); // paid to the owner, not approved yet
  });
});
