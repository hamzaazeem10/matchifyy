// The additions made after checking the app against the FYP proposal: admin Policies, date of birth in Settings,
// help prompts that open the assistant, the assistant's reply-language setting, support replies in the chat, venue
// rivalries and player rivals. Demo mode (no backend), with services mocked where a test needs a particular answer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderApp, signInAs } from '@/test/renderApp';
import { aiService } from '@/services/aiService';
import { api } from '@/services/api';
import { getAssistantLanguage, openAssistant } from '@/services/assistantPrefs';
import { policiesService } from '@/services/policiesService';
import { PlayerRivals } from '@/components/ai/PlayerRivals';
import { VenueRivalries } from '@/components/ai/VenueRivalries';
import type { AssistantMessage } from '@/types';

const WAIT = { timeout: 8000 };
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem('matchify.assistant.language');
});

describe('admin Policies', () => {
  it('is in the admin menu, checks the numbers, saves, and resets', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/policies');
    expect(await screen.findByRole('heading', { name: 'Policies' }, WAIT)).toBeTruthy();
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'Policies' }).getAttribute('href')).toBe('/admin/policies');

    const pause = await screen.findByLabelText('Pause booking after (no-shows)', {}, WAIT);
    expect((pause as HTMLInputElement).value).toBe('3');
    expect(screen.getByText('Using the default policies.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save policies' }) as HTMLButtonElement).disabled).toBe(true); // nothing changed yet

    // The second pause can't be shorter than the first.
    await user.clear(screen.getByLabelText('Second pause (days)'));
    await user.type(screen.getByLabelText('Second pause (days)'), '2');
    await user.click(screen.getByRole('button', { name: 'Save policies' }));
    expect(await screen.findByText('The second pause must be at least as long as the first.')).toBeTruthy();

    const save = vi.spyOn(policiesService, 'save');
    await user.clear(screen.getByLabelText('Second pause (days)'));
    await user.type(screen.getByLabelText('Second pause (days)'), '21');
    await user.clear(pause);
    await user.type(pause, '2');
    await user.click(screen.getByRole('button', { name: 'Save policies' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toEqual({ penalties: { warnAfterNoShows: 1, suspendAfterNoShows: 2, windowDays: 30, suspensionDays: [7, 21, 30] }, noShow: { reminderAt: 0.5, ownerAlertAt: 0.6 } });
    expect(await screen.findByText(/Last changed/, {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    await user.click(await screen.findByRole('button', { name: 'Reset' }));
    expect(await screen.findByText('Using the default policies.', {}, WAIT)).toBeTruthy();
    expect((screen.getByLabelText('Pause booking after (no-shows)') as HTMLInputElement).value).toBe('3');
  });

  it('is for admins only', async () => {
    signInAs('player');
    renderApp('/admin/policies');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Policies' })).toBeNull(), WAIT);
  });
});

describe('date of birth in Settings', () => {
  it('players get an optional date of birth; owners don’t', async () => {
    const user = userEvent.setup();
    signInAs('player');
    const { unmount } = renderApp('/settings');
    const dob = await screen.findByLabelText('Date of birth (optional)', {}, WAIT);
    await user.type(dob, '2024-01-01');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText('Enter a date of birth between 10 and 100 years ago.')).toBeTruthy();
    unmount();

    signInAs('ground_owner');
    renderApp('/settings');
    expect(await screen.findByLabelText(/^Full name/, {}, WAIT)).toBeTruthy();
    expect(screen.queryByLabelText('Date of birth (optional)')).toBeNull();
  });
});

describe('assistant: help prompts, reply language and support replies', () => {
  it('a help prompt opens the chat with the question ready (not sent)', async () => {
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    const ask = vi.spyOn(aiService, 'ask');
    signInAs('player');
    renderApp('/dashboard');
    await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT);
    openAssistant('How do wallet top-ups and refunds work?');
    const chat = await screen.findByRole('dialog', { name: 'Matchify assistant' }, WAIT);
    expect((within(chat).getByLabelText('Message') as HTMLInputElement).value).toBe('How do wallet top-ups and refunds work?');
    expect(ask).not.toHaveBeenCalled();
  });

  it('the wallet page has a help prompt', async () => {
    signInAs('player');
    renderApp('/wallet');
    expect(await screen.findByRole('button', { name: /Questions about your wallet\? Ask the assistant/ }, WAIT)).toBeTruthy();
  });

  it('the chosen reply language is kept and sent with each question', async () => {
    const user = userEvent.setup();
    vi.spyOn(aiService, 'conversation').mockResolvedValue({ conversationId: null, messages: [] });
    signInAs('player');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
    const chat = await screen.findByRole('dialog', { name: 'Matchify assistant' });
    await user.selectOptions(within(chat).getByLabelText('Reply in'), 'ur-roman');
    expect(getAssistantLanguage()).toBe('ur-roman');

    // In live mode the question carries the choice; "Auto" (the default) sends nothing extra.
    const post = vi.spyOn(api, 'post').mockResolvedValue({ conversationId: '1', messages: [], intent: null, route: 'script' });
    vi.spyOn(await import('@/services/api'), 'isLive').mockReturnValue(true);
    await aiService.ask('refund?', null).catch(() => undefined);
    expect(post).toHaveBeenCalledWith('/assistant/messages', expect.objectContaining({ preferredLanguage: 'ur-roman' }));
  });

  it('reopening the chat shows a reply the support team added since', async () => {
    const user = userEvent.setup();
    const at = new Date().toISOString();
    const first: AssistantMessage[] = [{ id: '1', sender: 'user', text: 'I was charged twice', createdAt: at }];
    const later: AssistantMessage[] = [...first, { id: '2', sender: 'assistant', text: 'Support team (ticket #4, resolved): Refunded.', route: 'handoff', createdAt: at }];
    const conversation = vi.spyOn(aiService, 'conversation').mockResolvedValueOnce({ conversationId: '9', messages: first }).mockResolvedValue({ conversationId: '9', messages: later });
    signInAs('player');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
    expect(await screen.findByText('I was charged twice', {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close the assistant' }));
    await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }));
    expect(await screen.findByText('Support team (ticket #4, resolved): Refunded.', {}, WAIT)).toBeTruthy();
    expect(conversation).toHaveBeenCalledTimes(2);
  });
});

describe('rivals on venue pages and player rivals', () => {
  it('a venue shows its rivalries, and nothing when it has none', async () => {
    const board = vi.spyOn(aiService, 'rivalsLeaderboard').mockResolvedValueOnce([
      { rank: 1, teamA: { id: '1', name: 'Kick Kings' }, teamB: { id: '2', name: 'Squad FC' }, sport: 'Futsal', played: 3, record: { winsA: 2, winsB: 1, draws: 0 }, lastPlayed: '2026-12-01', tier: 'regular' },
    ]);
    const { unmount } = render(<VenueRivalries facilityId="12" />);
    expect(await screen.findByText(/Kick Kings/, {}, WAIT)).toBeTruthy();
    expect(board).toHaveBeenCalledWith('12');
    unmount();
    board.mockResolvedValueOnce([]);
    const { container } = render(<VenueRivalries facilityId="13" />);
    await waitFor(() => expect(board).toHaveBeenCalledWith('13'));
    expect(container.textContent).toBe('');
  });

  it('player rivals list who you keep meeting', async () => {
    vi.spyOn(aiService, 'playerRivals').mockResolvedValue([{ player: { id: '7', name: 'Bilal Shah' }, sport: 'Futsal', played: 2, lastPlayed: '2026-12-10', tier: 'regular', active: true, mutual: true }]);
    render(
      <MemoryRouter>
        <PlayerRivals />
      </MemoryRouter>,
    );
    expect((await screen.findByRole('link', { name: 'Bilal Shah' }, WAIT)).getAttribute('href')).toBe('/players/7');
    expect(screen.getByText('Rated each other')).toBeTruthy();
  });
});
