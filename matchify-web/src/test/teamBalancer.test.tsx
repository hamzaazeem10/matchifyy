// Team balancing panel (Phase 7): generate, swap by hand, keep manual changes unless regenerating is confirmed.
// The API is mocked; nothing reaches a server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TeamBalancer } from '@/components/ai/TeamBalancer';
import { SavedTeamsCard } from '@/components/ai/SavedTeams';
import { aiService } from '@/services/aiService';
import type { MatchDetail, TeamBalance } from '@/types';

afterEach(() => vi.restoreAllMocks());

const pl = (id: string, level: string | null, strength: number) => ({ userId: id, name: `Player ${id}`, skillLevel: level, strength, unknown: level === null, basis: level ? `${level} level` : 'no level set' });
const balance = (a: ReturnType<typeof pl>[], b: ReturnType<typeof pl>[], method = 'exhaustive search'): TeamBalance => {
  const s = (t: typeof a) => t.reduce((x, p) => x + p.strength, 0);
  return {
    teams: [{ players: a, strength: s(a), average: s(a) / a.length, unknownPlayers: 0 }, { players: b, strength: s(b), average: s(b) / b.length, unknownPlayers: 0 }],
    difference: Math.abs(s(a) - s(b)), evenness: 100, verdict: 'Very even', sizes: [a.length, b.length], method, explanation: ['Team strength is the sum of levels.'],
  };
};
const match = { id: '9', playersCount: 4 } as unknown as MatchDetail;
const first = balance([pl('1', 'Expert', 4), pl('2', 'Beginner', 1)], [pl('3', 'Advanced', 3), pl('4', 'Intermediate', 2)]);

describe('team balancer', () => {
  it('generates teams with the balance and explanation', async () => {
    vi.spyOn(aiService, 'teamSuggestion').mockResolvedValue({ players: 4, balance: first });
    render(<TeamBalancer match={match} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Generate teams' }));
    expect(await screen.findByText('Very even')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Team A' })).getByText('Player 1')).toBeTruthy();
    expect(screen.getByText(/found by exhaustive search/)).toBeTruthy();
    expect(screen.getByText(/Nothing is saved until you press Save teams/)).toBeTruthy();
  });

  it('saves only after the organizer confirms', async () => {
    const user = userEvent.setup();
    vi.spyOn(aiService, 'teamSuggestion').mockResolvedValue({ players: 4, balance: first });
    const saveTeams = vi.spyOn(aiService, 'saveTeams').mockResolvedValue({ savedAt: '2026-12-11T10:00:00Z', teams: [], unassigned: [], outOfDate: false });
    const onSaved = vi.fn();
    render(<TeamBalancer match={match} onSaved={onSaved} />);
    await user.click(screen.getByRole('button', { name: 'Generate teams' }));
    await user.click(await screen.findByRole('button', { name: 'Save teams' }));
    let dialog = await screen.findByRole('dialog', { name: 'Save these teams?' });
    await user.click(within(dialog).getByRole('button', { name: 'Not yet' }));
    expect(saveTeams).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save teams' }));
    dialog = await screen.findByRole('dialog', { name: 'Save these teams?' });
    await user.click(within(dialog).getByRole('button', { name: 'Save teams' }));
    expect(saveTeams).toHaveBeenCalledWith('9', ['1', '2'], ['3', '4']);
    expect(await screen.findByText('Teams saved')).toBeTruthy();
    expect(onSaved).toHaveBeenCalled();
  });

  it('swaps the selected players through the server check, and keeps the swap unless regenerating is confirmed', async () => {
    const user = userEvent.setup();
    const suggest = vi.spyOn(aiService, 'teamSuggestion').mockResolvedValue({ players: 4, balance: first });
    const evaluate = vi.spyOn(aiService, 'evaluateTeams').mockResolvedValue({ players: 4, balance: balance([pl('3', 'Advanced', 3), pl('2', 'Beginner', 1)], [pl('1', 'Expert', 4), pl('4', 'Intermediate', 2)], 'arranged by the organizer') });
    render(<TeamBalancer match={match} />);
    await user.click(screen.getByRole('button', { name: 'Generate teams' }));
    await user.click(await screen.findByRole('button', { name: /Player 1/ }));
    await user.click(screen.getByRole('button', { name: /Player 3/ }));
    await user.click(screen.getByRole('button', { name: 'Swap selected' }));
    expect(evaluate).toHaveBeenCalledWith('9', ['3', '2'], ['1', '4']);
    expect(await screen.findByText(/arranged by you/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Generate again' }));
    const dialog = await screen.findByRole('dialog', { name: 'Generate new teams?' });
    await user.click(within(dialog).getByRole('button', { name: 'Keep my swaps' }));
    expect(suggest).toHaveBeenCalledTimes(1); // declined: manual teams kept
    expect(screen.getByText(/arranged by you/)).toBeTruthy();
  });

  it('shows the server’s message when the players changed', async () => {
    vi.spyOn(aiService, 'teamSuggestion').mockResolvedValue({ players: 4, balance: first });
    vi.spyOn(aiService, 'evaluateTeams').mockRejectedValue(new Error('The players in this match have changed. Generate the teams again.'));
    const user = userEvent.setup();
    render(<TeamBalancer match={match} />);
    await user.click(screen.getByRole('button', { name: 'Generate teams' }));
    await user.click(await screen.findByRole('button', { name: /Player 2/ }));
    await user.click(screen.getByRole('button', { name: /Player 4/ }));
    await user.click(screen.getByRole('button', { name: 'Swap selected' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Generate the teams again/);
  });
});

describe('saved teams card', () => {
  it('shows the teams and who joined since', async () => {
    vi.spyOn(aiService, 'matchTeams').mockResolvedValue({
      savedAt: '2026-12-11T10:00:00Z',
      teams: [{ name: 'Team A', players: [{ userId: '1', name: 'Ali' }] }, { name: 'Team B', players: [{ userId: '2', name: 'Bilal' }] }],
      unassigned: [{ userId: '3', name: 'Late Comer' }],
      outOfDate: true,
    });
    render(<SavedTeamsCard matchId="9" />);
    expect(await screen.findByText('Ali')).toBeTruthy();
    expect(screen.getByText(/Not on a team yet .*Late Comer/)).toBeTruthy();
  });

  it('is hidden until teams are saved', async () => {
    const spy = vi.spyOn(aiService, 'matchTeams').mockResolvedValue({ savedAt: null, teams: null, unassigned: [], outOfDate: false });
    const { container } = render(<SavedTeamsCard matchId="9" />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
