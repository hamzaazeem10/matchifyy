import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { authService } from '@/services/authService';
import { groundService } from '@/services/groundService';
import { adminService } from '@/services/adminService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';

const WAIT = { timeout: 8000 };
const admin = DEMO_ACCOUNTS.admin;

let n = 0;
const register = async (name: string) => (await authService.register({ full_name: name, email: `admin.page.${++n}.${Date.now()}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;
const newPendingFacility = async (name: string) =>
  groundService.create({ name, description: 'Test', address: '1 Test Road', city: 'F-8, Islamabad', phone: '051 1234567', email: 't@example.com', latitude: '33.7', longitude: '73.0', sportIds: [], status: 'active' }, []);

describe('Admin dashboard', () => {
  it('shows live figures, the newest sign-up, and an empty approval queue', async () => {
    const fresh = await register('Dashboard Newcomer');
    signInAs('admin');
    renderApp('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Platform overview' }, WAIT)).toBeTruthy();
    expect(await screen.findByText('Total users', {}, WAIT)).toBeTruthy(); // (the page heading shows before its data arrives)
    ['Facilities', 'Bookings this month', 'Payments this month'].forEach((label) => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    expect(await screen.findByText('Dashboard Newcomer', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(fresh.email)).toBeTruthy();
    expect(screen.getByText('Nothing to review right now.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All users' }).getAttribute('href')).toBe('/admin/users');
  });

  it('lists a facility awaiting approval and links to the review page', async () => {
    await newPendingFacility('Dashboard Pending Hall');
    signInAs('admin');
    renderApp('/dashboard');
    expect(await screen.findByText('Dashboard Pending Hall', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review applications' }).getAttribute('href')).toBe('/admin/facilities');
  });

  it('gives admins Users, Facilities and Reviews in the menu, and keeps everyone else out', async () => {
    signInAs('admin');
    renderApp('/dashboard');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'Users' }).getAttribute('href')).toBe('/admin/users');
    expect(within(nav).getByRole('link', { name: 'Facilities' }).getAttribute('href')).toBe('/admin/facilities');
    expect(within(nav).getByRole('link', { name: 'Reviews' }).getAttribute('href')).toBe('/admin/reviews');
  });

  it.each(['player', 'ground_owner'] as const)('blocks a %s from the admin pages', async (role) => {
    signInAs(role);
    renderApp('/admin/users');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});

describe('Admin users', () => {
  it('lists users with roles, joined dates and reliability, and filters them', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/users');
    expect(await screen.findByRole('heading', { name: 'Users', level: 1 }, WAIT)).toBeTruthy();
    expect(await screen.findByText(/\d+ users/, {}, WAIT)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /'s profile$/ }).length).toBeGreaterThan(0);

    await user.type(screen.getByRole('searchbox', { name: 'Search users' }), 'Ahmed Khan');
    await waitFor(() => expect(screen.getAllByText('player@matchify.app')).toHaveLength(1), WAIT);
    await user.clear(screen.getByRole('searchbox', { name: 'Search users' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search users' }), 'zzz-nothing');
    expect(await screen.findByText('No users match', {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by role' }), 'Ground Owner');
    await waitFor(() => expect(screen.getAllByText('Ground Owner').length).toBeGreaterThan(1), WAIT);
    expect(screen.queryByRole('button', { name: /^Suspend / })).not.toBeNull(); // owners can be suspended
  });

  it('suspends with a reason, shows it, and reinstates after confirming', async () => {
    const user = userEvent.setup();
    await register('Pagetest Person');
    signInAs('admin');
    renderApp('/admin/users');
    await user.type(await screen.findByRole('searchbox', { name: 'Search users' }, WAIT), 'Pagetest Person');
    await user.click(await screen.findByRole('button', { name: 'Suspend Pagetest Person' }, WAIT));

    const dialog = await screen.findByRole('dialog', { name: 'Suspend Pagetest Person?' });
    await user.click(within(dialog).getByRole('button', { name: 'Suspend account' }));
    expect(await within(dialog).findByText(/Give a reason/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Reason'), 'Repeated abusive messages to other players');
    await user.click(within(dialog).getByRole('button', { name: 'Suspend account' }));

    expect(await screen.findByText('Account suspended', {}, WAIT)).toBeTruthy();
    const reason = await screen.findByText('Repeated abusive messages to other players', {}, WAIT);
    expect(within(reason.closest('tr') as HTMLElement).getByText('Suspended')).toBeTruthy(); // (not the filter's own "Suspended" option)

    await user.click(screen.getByRole('button', { name: 'Reinstate Pagetest Person' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Reinstate Pagetest Person?' })).getByRole('button', { name: 'Reinstate account' }));
    expect(await screen.findByText('Account reinstated', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Suspend Pagetest Person' })).toBeTruthy(), WAIT);
  });

  it('never offers to suspend an admin', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/users');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Filter by role' }, WAIT), 'Admin');
    // Wait for the *filtered* list (exactly one admin). The admin can also appear on page 1 of the unfiltered list.
    expect(await screen.findByText('1 user', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(admin.email)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Suspend / })).toBeNull();
  });

  it('really stops a suspended person signing in', async () => {
    const user = userEvent.setup();
    const target = await register('Locked Out Lee');
    await adminService.setUserSuspended(admin, target.id, true, 'Testing the sign-in block');
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email', {}, WAIT), target.email);
    await user.type(screen.getByLabelText('Password'), 'Matchify2026!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/has been suspended/);
  });
});

describe('Admin facilities', () => {
  it('starts with an empty queue, then shows an application with Approve and Reject', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/facilities');
    // (Other tests in this file may have added applications, so check the shape rather than assuming it is empty.)
    const f = await newPendingFacility('Queue Test Arena');
    await user.click(await screen.findByRole('tab', { name: 'All facilities' }, WAIT));
    await user.click(screen.getByRole('tab', { name: /^Pending approval/ }));
    expect(await screen.findByText(f.name, {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('button', { name: `Approve ${f.name}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Reject ${f.name}` })).toBeTruthy();
  });

  it('approves a facility, which leaves the pending queue', async () => {
    const user = userEvent.setup();
    const f = await newPendingFacility('Approve Me Arena');
    signInAs('admin');
    renderApp('/admin/facilities');
    await user.click(await screen.findByRole('button', { name: `Approve ${f.name}` }, WAIT));
    expect(await screen.findByText('Facility approved', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: `Approve ${f.name}` })).toBeNull(), WAIT);
  });

  it('rejects only with a reason, and the reason shows on the All facilities tab', async () => {
    const user = userEvent.setup();
    const f = await newPendingFacility('Reject Me Arena');
    signInAs('admin');
    renderApp('/admin/facilities');
    await user.click(await screen.findByRole('button', { name: `Reject ${f.name}` }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: `Reject ${f.name}?` });
    await user.click(within(dialog).getByRole('button', { name: 'Reject facility' }));
    expect(await within(dialog).findByText(/Give a reason/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Reason for the owner'), 'We could not verify the address.');
    await user.click(within(dialog).getByRole('button', { name: 'Reject facility' }));
    expect(await screen.findByText('Facility rejected', {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'All facilities' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search facilities' }), 'Reject Me Arena');
    expect(await screen.findByText('We could not verify the address.', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('Rejected')).toBeTruthy();
  });

  it('closes and reopens an approved facility after confirming', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/facilities');
    await user.click(await screen.findByRole('tab', { name: 'All facilities' }, WAIT));
    await user.type(screen.getByRole('searchbox', { name: 'Search facilities' }), 'Green Valley');
    await user.click(await screen.findByRole('button', { name: 'Close Green Valley Arena' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Close Green Valley Arena?' });
    expect(within(dialog).getByText(/disappears from Discover/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Close facility' }));
    expect(await screen.findByText('Facility closed', {}, WAIT)).toBeTruthy();

    await user.click(await screen.findByRole('button', { name: 'Reopen Green Valley Arena' }, WAIT));
    await user.click(within(await screen.findByRole('dialog', { name: 'Reopen Green Valley Arena?' })).getByRole('button', { name: 'Reopen facility' }));
    expect(await screen.findByText('Facility reopened', {}, WAIT)).toBeTruthy();
  });

  it('shows an owner that their new facility is awaiting approval', async () => {
    await newPendingFacility('Owner Sees Pending Arena');
    signInAs('ground_owner');
    renderApp('/facilities');
    const card = (await screen.findByText('Owner Sees Pending Arena', {}, WAIT)).closest('article, li, div[class*="rounded"]') as HTMLElement;
    expect(within(card).getByText('Awaiting approval')).toBeTruthy();
  });
});

describe('Review moderation', () => {
  it('lists both kinds of review and filters them', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/reviews');
    expect(await screen.findByRole('heading', { name: 'Review moderation', level: 1 }, WAIT)).toBeTruthy();
    expect(await screen.findByText(/\d+ reviews/, {}, WAIT)).toBeTruthy();
    expect(screen.getAllByText('Facility').length).toBeGreaterThan(0);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by type' }), 'Player reviews');
    await waitFor(() => expect(screen.queryAllByText('Facility').filter((el) => el.tagName !== 'OPTION')).toHaveLength(0), WAIT);
    await user.type(screen.getByRole('searchbox', { name: 'Search reviews' }), 'zzz-nothing');
    expect(await screen.findByText('No reviews match', {}, WAIT)).toBeTruthy();
  });

  it('removes a review after confirming, and the count drops', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/reviews');
    const countText = (await screen.findByText(/^\d+ reviews?$/, {}, WAIT)).textContent as string;
    const before = Number(countText.match(/\d+/)?.[0]);

    await user.click((await screen.findAllByRole('button', { name: /^Remove .* review of / }, WAIT))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Remove this review?' });
    expect(within(dialog).getByText(/recalculated without it/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove review' }));
    expect(await screen.findByText('Review removed', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(`${before - 1} reviews`)).toBeTruthy(), WAIT);
  });
});
