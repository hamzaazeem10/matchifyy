import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { sessionStore } from '@/services/sessionStore';
import { renderApp } from './renderApp';

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('Forgot password', () => {
  it('validates the email before sending', async () => {
    renderApp('/forgot-password');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Email is required.')).toBeTruthy();

    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy();
  });

  it('confirms without revealing whether the account exists', async () => {
    renderApp('/forgot-password');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'ahmed@matchify.pk');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/If an account exists for that email/);

    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });
});

describe('Reset password', () => {
  it('explains a link without a token', async () => {
    renderApp('/reset-password');
    expect(await screen.findByRole('heading', { name: 'This reset link is incomplete' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new reset link' }).getAttribute('href')).toBe('/forgot-password');
  });

  it('checks strength and that both passwords match', async () => {
    renderApp('/reset-password?token=abc123token');
    const user = userEvent.setup();
    const submit = await screen.findByRole('button', { name: 'Update password' });

    await user.click(submit);
    expect(await screen.findByText('Enter a new password.')).toBeTruthy();

    await user.type(screen.getByLabelText('New password'), 'abcdefgh');
    await user.click(submit);
    expect(await screen.findByText(/make it stronger/)).toBeTruthy();

    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'Futsal#2026');
    await user.type(screen.getByLabelText('Confirm new password'), 'Futsal#2025');
    await user.click(submit);
    expect(await screen.findByText('Passwords do not match.')).toBeTruthy();
  });

  it('updates the password and returns to sign in', async () => {
    renderApp('/reset-password?token=abc123token');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('New password'), 'Futsal#2026');
    await user.type(screen.getByLabelText('Confirm new password'), 'Futsal#2026');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    const toast = await screen.findByText('Password updated');
    expect(toast).toBeTruthy();
  });
});

describe('Sign-in after an ended session', () => {
  it('explains why the user is back on the sign-in page, once', async () => {
    sessionStorage.setItem('matchify_session_expired', '1');
    const { unmount } = renderApp('/login');
    expect((await screen.findByRole('status')).textContent).toMatch('Your session has ended. Please sign in again.');
    unmount();

    renderApp('/login');
    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(screen.queryByText('Your session has ended. Please sign in again.')).toBeNull();
  });

  it('sends a signed-in user back to sign in when the session expires', async () => {
    localStorage.setItem(
      'matchify_session',
      JSON.stringify({ user: { id: 'usr_player_01', full_name: 'Ahmed Khan', email: 'player@matchify.app', role: 'player' }, token: 't' })
    );
    // A page that needs an account (venue pages are public, so they no longer send anyone to sign in).
    renderApp('/dashboard');
    await screen.findByRole('main', {}, { timeout: 6000 });

    sessionStore.expire();

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeTruthy());
    expect(within(screen.getByRole('status')).getByText(/session has ended/)).toBeTruthy();
  });
});
