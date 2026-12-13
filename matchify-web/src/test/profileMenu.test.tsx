import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ProfileMenu } from '@/components/layout/ProfileMenu';
import { AuthProvider } from '@/context/AuthProvider';
import { ToastProvider } from '@/context/ToastProvider';
import { authService } from '@/services/authService';
import { signInAs } from '@/test/renderApp';

const show = () =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <ProfileMenu />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  );

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the profile menu', () => {
  it('offers the demo role switch in demo mode', async () => {
    signInAs('player');
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: /Ahmed|Player/i }));
    expect(screen.getByText(/Demo mode · switch role/i)).toBeTruthy();
  });

  it('never offers it with real sign-in: the role comes from the account', async () => {
    vi.spyOn(authService, 'isDemoMode').mockReturnValue(false);
    signInAs('player');
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: /Ahmed|Player/i }));
    expect(screen.getByRole('menuitem', { name: /Log out/ })).toBeTruthy();
    expect(screen.queryByText(/Demo mode/i)).toBeNull();
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });
});

describe('logging out from the profile menu', () => {
  it('asks first; Cancel keeps the session and Yes, Log Out ends it once, even when clicked twice', async () => {
    const logout = vi.spyOn(authService, 'logout');
    signInAs('player');
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Ahmed|Player/i }));
    await user.click(screen.getByRole('menuitem', { name: /Log out/ }));
    let dialog = await screen.findByRole('dialog', { name: 'Confirm Logout' });
    expect(within(dialog).getByText('Are you sure you want to log out of your Matchify account?')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Confirm Logout' })).toBeNull();
    expect(logout).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Ahmed|Player/i }));
    await user.click(screen.getByRole('menuitem', { name: /Log out/ }));
    dialog = await screen.findByRole('dialog', { name: 'Confirm Logout' });
    const yes = within(dialog).getByRole('button', { name: 'Yes, Log Out' });
    await user.dblClick(yes);
    await waitFor(() => expect(localStorage.getItem('matchify_session')).toBeNull());
    expect(logout).toHaveBeenCalledTimes(1);
  });
});
