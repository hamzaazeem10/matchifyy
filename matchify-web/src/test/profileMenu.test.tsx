import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeTruthy();
    expect(screen.queryByText(/Demo mode/i)).toBeNull();
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });
});
