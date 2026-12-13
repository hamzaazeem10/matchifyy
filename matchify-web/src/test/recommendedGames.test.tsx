// Smart player matching (6.5) UX: recommended games with "why", one-tap join with a status chip, and the empty state.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { recommendedMatchesService, type RecommendedResult } from '@/services/recommendedMatchesService';
import { matchService } from '@/services/matchService';
import type { MatchDetail, MatchSummary } from '@/types/match';

const WAIT = { timeout: 4000 };
const summary = { id: 'm9', title: 'Evening futsal', sportName: 'Futsal', date: '2026-12-20', startTime: '18:00', endTime: '19:00', skillLevel: 'Intermediate' } as MatchSummary;
const result = (data: RecommendedResult['data']): RecommendedResult => ({ source: 'rules', radiusKm: 10, suspendedUntil: null, data });
afterEach(() => vi.restoreAllMocks());

describe('recommended games', () => {
  it('shows spots, level, distance and the organizer tier, explains why, and joins / cancels in one tap', async () => {
    const user = userEvent.setup();
    vi.spyOn(recommendedMatchesService, 'list').mockResolvedValue(
      result([{ match: summary, distanceKm: 3, spotsLeft: 2, organizer: { name: 'Ali', reliabilityTier: 'Good' }, score: 0.8, compatibility: 80, breakdown: { location: 1, skill: 1, availability: 0.5, reliability: 0.5 }, reasons: ['Intermediate level, like you'], notes: [] }]),
    );
    const joinSpy = vi.spyOn(matchService, 'requestToJoin').mockResolvedValue({ myRequestId: 'r1' } as MatchDetail);
    const withdraw = vi.spyOn(matchService, 'withdrawRequest').mockResolvedValue({ success: true });
    signInAs('player');
    renderApp('/matches');
    const section = await screen.findByRole('region', { name: 'Recommended for you' }, WAIT);
    const card = await within(section).findByText('Evening futsal', {}, WAIT);
    const li = card.closest('li')!;
    expect(li.textContent).toMatch(/2 spots left/);
    expect(li.textContent).toMatch(/3 km/);
    expect(li.textContent).toMatch(/Organizer: Good/);
    expect(li.textContent).toMatch(/Why recommended \(80% fit\)/);
    expect(li.textContent).toMatch(/like you/);
    await user.click(within(li).getByRole('button', { name: 'Request to join' }));
    expect(await within(li).findByText('Request pending')).toBeTruthy();
    expect(joinSpy).toHaveBeenCalledTimes(1);
    await user.click(within(li).getByRole('button', { name: 'Cancel request' }));
    const confirm = await screen.findByRole('dialog', { name: 'Withdraw your join request?' });
    await user.click(within(confirm).getByRole('button', { name: 'Withdraw request' }));
    expect(await within(li).findByRole('button', { name: 'Request to join' })).toBeTruthy();
    expect(withdraw).toHaveBeenCalledWith(expect.anything(), 'r1');
  });

  it('says what to do when nothing fits, and changes the radius on request', async () => {
    const user = userEvent.setup();
    const list = vi.spyOn(recommendedMatchesService, 'list').mockResolvedValue(result([]));
    signInAs('player');
    renderApp('/matches');
    expect(await screen.findByText(/No open games nearby\. Widen the radius/, {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '25 km' }));
    expect(list).toHaveBeenLastCalledWith({ radiusKm: 25 });
  });
});
