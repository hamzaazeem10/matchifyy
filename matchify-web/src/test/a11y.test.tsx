import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp, signInAs } from '@/test/renderApp';

// Automated accessibility checks with axe-core over the main screens of every role, plus two open dialogs.
// Colour contrast is NOT covered: it can't be computed without a real browser (see docs/ACCESSIBILITY.md).

type Role = 'player' | 'ground_owner' | 'admin' | 'facility_staff';
const WAIT = { timeout: 8000 };

async function violationsOf(container: HTMLElement): Promise<string[]> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations.map((v) => `${v.id} [${v.impact}]: ${v.help}. First: ${v.nodes[0].target.join(' ')}  ${v.nodes[0].html.slice(0, 140).replace(/\n/g, ' ')}`);
}

async function settle() {
  await waitFor(() => expect(document.querySelectorAll('h1, h2, h3').length).toBeGreaterThan(0), WAIT);
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull(), WAIT);
}

afterEach(() => cleanup());

const PUBLIC: string[] = ['/login', '/register', '/'];
const SCREENS: [Role, string][] = [
  ['ground_owner', '/dashboard'], ['ground_owner', '/slots'], ['ground_owner', '/schedule'], ['ground_owner', '/facilities'], ['ground_owner', '/courts'], ['ground_owner', '/bookings'], ['ground_owner', '/payments'], ['ground_owner', '/analytics'],
  ['ground_owner', '/facilities'], ['ground_owner', '/courts'], ['ground_owner', '/settings/profile'], ['ground_owner', '/tournaments'], ['ground_owner', '/notifications'],
  ['player', '/dashboard'], ['player', '/discover'], ['player', '/discover/grd_001'], ['player', '/book/grd_001'], ['player', '/matches'], ['player', '/teams'], ['player', '/teams/team_001'],
  ['player', '/my-bookings'], ['player', '/settings/sports'], ['ground_owner', '/facilities/grd_001'], ['admin', '/admin/admins'], ['player', '/players/usr_player_0'], ['player', '/matches/mch_none'], ['player', '/tournaments'], ['player', '/tournaments/tour_002'], ['player', '/settings/security'], ['player', '/settings/notifications'],
  ['admin', '/dashboard'], ['admin', '/admin/users'], ['admin', '/admin/facilities'], ['admin', '/admin/reviews'],
  ['ground_owner', '/pricing'], ['ground_owner', '/staff'], ['ground_owner', '/reports'], ['admin', '/analytics'], ['admin', '/reports'],
  ['facility_staff', '/dashboard'], ['facility_staff', '/schedule'], ['facility_staff', '/bookings'],
  ['player', '/rivals'], ['player', '/support'], ['admin', '/support'], ['admin', '/admin/ai'],
  ['player', '/players'], ['player', '/events'], ['player', '/history'], ['player', '/how-ai-works'], ['ground_owner', '/how-ai-works'], ['ground_owner', '/adverts'], ['admin', '/admin/adverts'],
];

describe('accessibility (axe) — public pages', () => {
  it.each(PUBLIC)('%s has no violations', async (path) => {
    localStorage.clear();
    renderApp(path);
    await settle();
    expect(await violationsOf(document.body)).toEqual([]);
  }, 30000);
});

describe('accessibility (axe) — signed-in screens', () => {
  it.each(SCREENS)('%s: %s has no violations', async (role, path) => {
    signInAs(role);
    renderApp(path);
    await settle();
    expect(await violationsOf(document.body)).toEqual([]);
  }, 30000);
});

describe('accessibility (axe) — open dialogs', () => {
  it('the search overlay has no violations, with results showing', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: /^Search/ }, WAIT));
    await user.type(await screen.findByRole('searchbox', { name: 'Search Matchify' }, WAIT), 'green');
    await screen.findByRole('region', { name: 'Facilities' }, WAIT);
    expect(await violationsOf(document.body)).toEqual([]);
  }, 30000);

  it('the create-match dialog has no violations', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/matches');
    await user.click(await screen.findByRole('button', { name: 'Create match' }, WAIT));
    await screen.findByRole('dialog', { name: 'Create a match' }, WAIT);
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull(), WAIT);
    expect(await violationsOf(document.body)).toEqual([]);
  }, 30000);

  it('the chat assistant has no violations, with an answer and a support form', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
    const chat = await screen.findByRole('dialog', { name: 'Matchify assistant' }, WAIT);
    await user.type(within(chat).getByLabelText('Message'), 'xyz');
    await user.click(within(chat).getByRole('button', { name: 'Send' }));
    await user.click(await within(chat).findByRole('button', { name: 'Talk to support' }, WAIT));
    await within(chat).findByRole('form', { name: 'Contact support' });
    expect(await violationsOf(document.body)).toEqual([]);
  }, 30000);
});
