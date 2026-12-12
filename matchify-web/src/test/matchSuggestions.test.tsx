// Smart player matching (Phase 4), organizer's panel: completion progress, reasons, and missing data shown as such.
// The API is mocked; nothing reaches a server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SuggestedPlayersPanel } from '@/components/ai/MatchInvites';
import { ToastProvider } from '@/context/ToastProvider';
import { aiService } from '@/services/aiService';
import type { MatchDetail, SuggestedPlayersResult } from '@/types';

afterEach(() => vi.restoreAllMocks());

const WEIGHTS = { location: 0.25, skill: 0.3, availability: 0.25, reliability: 0.2 };
const match = { id: '7', spotsLeft: 4, playersCount: 6, invitations: [] } as unknown as MatchDetail;
const result = (over: Partial<SuggestedPlayersResult> = {}): SuggestedPlayersResult => ({
  weights: WEIGHTS,
  spotsLeft: 4,
  completion: { maxPlayers: 10, players: 6, spotsLeft: 4, pendingInvitations: 1, pendingRequests: 0, canInviteMore: true },
  players: [
    { userId: '1', name: 'Near Player', skillLevel: 'Intermediate', reliabilityTier: 'Excellent', distanceKm: 0, score: 0.9, compatibility: 90, breakdown: { location: 1, skill: 1, availability: 0.5, reliability: 0.95 }, reasons: ['Under 1 km from the venue', 'Reliable: turned up 4 of 4 times'], notes: [], playedTogether: 0 },
    { userId: '2', name: 'Fresh Player', skillLevel: null, reliabilityTier: 'New', distanceKm: null, score: 0.6, compatibility: 60, breakdown: { location: 0.25, skill: 0.5, availability: 0.5, reliability: 0.5 }, reasons: ['Free at this time: no other booking or match'], notes: ['Skill level not set', 'New player: no attendance record yet'], playedTogether: 0 },
  ],
  ...over,
});
const show = () =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <SuggestedPlayersPanel match={match} onChanged={() => undefined} />
      </ToastProvider>
    </MemoryRouter>,
  );

describe('suggested players panel', () => {
  it('shows how far the team is from complete', async () => {
    vi.spyOn(aiService, 'suggestedPlayers').mockResolvedValue(result());
    show();
    expect(await screen.findByText('6 of 10 players')).toBeTruthy();
    expect(screen.getByText('4 spots left')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Players joined' }).getAttribute('aria-valuenow')).toBe('6');
    expect(screen.getByText(/Waiting on 1 invitation/)).toBeTruthy();
  });

  it('shows match, reasons and missing data as missing, not as values', async () => {
    vi.spyOn(aiService, 'suggestedPlayers').mockResolvedValue(result());
    show();
    const list = await screen.findByRole('list', { name: 'Players to invite' });
    const [near, fresh] = within(list).getAllByRole('listitem').filter((li) => li.parentElement === list);
    expect(within(near!).getByText('90% match')).toBeTruthy();
    expect(within(near!).getByText('under 1 km')).toBeTruthy();
    expect(within(near!).getByText('Excellent')).toBeTruthy();
    expect(within(near!).queryByText(/\d+%$/)).toBeNull(); // no numeric reliability for the organizer
    expect(within(near!).getByText(/Reliable: turned up 4 of 4 times/)).toBeTruthy();
    expect(within(fresh!).getByText('not set')).toBeTruthy();
    expect(within(fresh!).getByText('unknown')).toBeTruthy();
    expect(within(fresh!).getByText('new player')).toBeTruthy();
    expect(within(fresh!).getByText(/New player: no attendance record yet/)).toBeTruthy();
  });

  it('disables inviting once enough people are asked, and says why', async () => {
    vi.spyOn(aiService, 'suggestedPlayers').mockResolvedValue(result({ completion: { maxPlayers: 10, players: 6, spotsLeft: 4, pendingInvitations: 8, pendingRequests: 0, canInviteMore: false } }));
    show();
    expect(await screen.findByText(/invited enough people/)).toBeTruthy();
    for (const b of screen.getAllByRole('button', { name: 'Invite' })) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it('says when nobody fits', async () => {
    vi.spyOn(aiService, 'suggestedPlayers').mockResolvedValue(result({ players: [] }));
    show();
    expect(await screen.findByText(/No one else fits right now/)).toBeTruthy();
  });
});
