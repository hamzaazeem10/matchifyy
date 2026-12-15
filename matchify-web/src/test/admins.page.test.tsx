import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { adminService } from '@/services/adminService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';

const WAIT = { timeout: 8000 };

describe('admin login on the landing page', () => {
  it('has an Admin login link that opens the sign-in labelled for admins, without sign-up', async () => {
    const user = userEvent.setup();
    renderApp('/');
    const link = (await screen.findAllByRole('link', { name: /Admin login/ }, WAIT))[0]!;
    expect(link.getAttribute('href')).toBe('/login?admin=1');
    await user.click(link);
    expect(await screen.findByRole('heading', { name: 'Admin sign-in' }, WAIT)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
  });
});

describe('Admins page', () => {
  it('lets the main admin add a junior admin and remove them again', async () => {
    const user = userEvent.setup();
    signInAs('admin');
    renderApp('/admin/admins');
    expect(await screen.findByRole('heading', { name: 'Admins', level: 1 }, WAIT)).toBeTruthy();
    expect(await screen.findByText('Main admin', {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Add junior admin/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add junior admin' });
    await user.click(within(dialog).getByRole('button', { name: 'Add admin' }));
    expect(await within(dialog).findByText('Enter their full name.')).toBeTruthy();

    await user.type(within(dialog).getByLabelText('Full name'), 'Ayesha Junior');
    await user.type(within(dialog).getByLabelText('Email'), 'ayesha.junior@example.com');
    await user.type(within(dialog).getByLabelText('First password'), 'Junior#2026');
    await user.type(within(dialog).getByLabelText('Confirm password'), 'Junior#2027');
    await user.click(within(dialog).getByRole('button', { name: 'Add admin' }));
    expect(await within(dialog).findByText('The passwords don’t match.')).toBeTruthy();
    await user.clear(within(dialog).getByLabelText('Confirm password'));
    await user.type(within(dialog).getByLabelText('Confirm password'), 'Junior#2026');
    await user.click(within(dialog).getByRole('button', { name: 'Add admin' }));
    expect(await screen.findByText('Ayesha Junior', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('Junior admin')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove Ayesha Junior as admin' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove admin' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Ayesha Junior')).toBeNull(), WAIT);
  });

  it('is read-only for a junior admin, and the service refuses them too', async () => {
    const junior = { ...DEMO_ACCOUNTS.admin, id: 'usr_admin_junior', admin_level: 'junior' as const };
    localStorage.setItem('matchify_session', JSON.stringify({ user: junior, token: 'test-token' }));
    renderApp('/admin/admins');
    expect(await screen.findByText(/Only the main admin can add or remove admins/, {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add junior admin/ })).toBeNull();
    await expect(adminService.addAdmin(junior, { fullName: 'X Y', email: 'x@example.com', password: 'Junior#2026' })).rejects.toThrow(/main admin/);
  });

  it('is in the admin menu only', async () => {
    signInAs('admin');
    const view = renderApp('/dashboard');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'Admins' }).getAttribute('href')).toBe('/admin/admins');
    view.unmount();
    signInAs('ground_owner');
    renderApp('/dashboard');
    expect(within(await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT)).queryByRole('link', { name: 'Admins' })).toBeNull();
  });
});
