import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';

const WAIT = { timeout: 8000 };

describe('an owner’s own facility page', () => {
  it('opens from the facilities list', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/facilities');
    await user.click(await screen.findByRole('link', { name: 'Green Valley Arena' }, WAIT));
    expect(await screen.findByRole('heading', { name: 'Green Valley Arena', level: 1 }, WAIT)).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'My facilities' }).getAttribute('href')).toBe('/facilities');
  });

  it('shows only that facility’s courts and links its tools filtered to it', async () => {
    signInAs('ground_owner');
    renderApp('/facilities/grd_001');
    await screen.findByRole('heading', { name: 'Green Valley Arena', level: 1 }, WAIT);
    const courts = (await screen.findByRole('heading', { name: 'Courts', level: 2 }, WAIT)).closest('div.rounded-3xl') as HTMLElement;
    expect(within(courts).getAllByRole('row').length).toBeGreaterThan(1);
    expect(within(courts).getByText('Futsal Court A')).toBeTruthy();
    expect(within(courts).queryByText('Table Tennis Court 1')).toBeNull(); // Bahria Sports City's court, not this one
    expect(screen.getByRole('link', { name: /Manage courts/ }).getAttribute('href')).toBe('/courts?facility=grd_001');
    expect(screen.getByRole('link', { name: /All bookings/ }).getAttribute('href')).toBe('/bookings?facility=grd_001');
  });

  it('says so when the facility doesn’t exist or isn’t theirs', async () => {
    signInAs('ground_owner');
    renderApp('/facilities/grd_nope');
    expect(await screen.findByText('Facility not found', {}, WAIT)).toBeTruthy();
  });

  it('is for owners only: players and front-desk staff are turned away', async () => {
    signInAs('player');
    const view = renderApp('/facilities/grd_001');
    expect(await screen.findByText(/don.t have access|not authori[sz]ed|unauthori[sz]ed/i, {}, WAIT)).toBeTruthy();
    view.unmount();

    signInAs('facility_staff');
    renderApp('/facilities/grd_001');
    expect(await screen.findByText(/don.t have access|not authori[sz]ed|unauthori[sz]ed/i, {}, WAIT)).toBeTruthy();
  });

  it('opens the courts page filtered to the facility it came from', async () => {
    signInAs('ground_owner');
    renderApp('/courts?facility=grd_005');
    expect(await screen.findByText('Badminton Court 2', {}, WAIT)).toBeTruthy();
    expect(screen.queryByText(/Green Valley Arena/, { selector: 'p,span' })).toBeNull();
  });
});

describe('menus per role', () => {
  it('leads a team captain’s menu with their teams, and keeps it plain "Teams" for a player', async () => {
    signInAs('team_captain');
    const view = renderApp('/dashboard');
    const captainNav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(captainNav).getByRole('link', { name: 'My teams' }).getAttribute('href')).toBe('/teams');
    expect(within(captainNav).queryByRole('link', { name: 'My facilities' })).toBeNull();
    view.unmount();

    signInAs('player');
    renderApp('/dashboard');
    const playerNav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(playerNav).getByRole('link', { name: 'Teams' })).toBeTruthy();
    expect(within(playerNav).queryByRole('link', { name: 'My teams' })).toBeNull();
  });
});
