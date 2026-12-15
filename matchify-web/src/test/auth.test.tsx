import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '@/test/renderApp';

const WAIT = { timeout: 4000 };

describe('route protection', () => {
  it('redirects an unauthenticated visitor from /dashboard to the login page', async () => {
    renderApp('/dashboard');
    expect(await screen.findByRole('heading', { name: /welcome back/i }, WAIT)).toBeTruthy();
  });

  it('shows the branded 404 page for unknown routes', async () => {
    renderApp('/definitely-not-a-page');
    expect(await screen.findByText(/out of bounds/i, {}, WAIT)).toBeTruthy();
  });
});

describe('login', () => {
  it('shows field validation without calling the backend', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByText('Email is required.')).toBeTruthy();
    expect(screen.getByText('Password is required.')).toBeTruthy();
  });

  it('rejects wrong credentials with a clear message', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'owner@matchify.app');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/invalid email or password/i);
  });

  it('signs in with valid credentials and lands on the role dashboard', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'owner@matchify.app');
    await user.type(screen.getByLabelText('Password'), 'demo1234');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByRole('navigation', { name: /main navigation/i }, WAIT)).toBeTruthy();
  });
});

describe('role-based experience', () => {
  it('gives a Ground Owner the management navigation', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: /ground owner/i }));
    const nav = await screen.findByRole('navigation', { name: /main navigation/i }, WAIT);
    ['My facilities', 'Courts', 'Slots', 'Bookings'].forEach((label) => {
      expect(within(nav).getByText(label)).toBeTruthy();
    });
  });

  it('does not show owner navigation to a Player', async () => {
    const user = userEvent.setup();
    const view = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: /^player/i }));
    const nav = await screen.findByRole('navigation', { name: /main navigation/i }, WAIT);
    expect(within(nav).queryByText('Facilities')).toBeNull();
    expect(within(nav).getByText('Dashboard')).toBeTruthy();
    view.unmount();
  });

  it('shows the Unauthorized screen when a Player opens an owner-only URL', async () => {
    localStorage.setItem(
      'matchify_session',
      JSON.stringify({
        user: { id: 'usr_player_01', full_name: 'Ahmed Khan', email: 'player@matchify.app', role: 'player' },
        token: 'mock_token_usr_player_01',
      })
    );
    renderApp('/facilities');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });

  it('renders the player dashboard for a Player', async () => {
    localStorage.setItem(
      'matchify_session',
      JSON.stringify({
        user: { id: 'usr_player_01', full_name: 'Ahmed Khan', email: 'player@matchify.app', role: 'player' },
        token: 'x',
      })
    );
    renderApp('/dashboard');
    expect(await screen.findByText(/welcome back, ahmed/i, {}, WAIT)).toBeTruthy();
    expect(await screen.findByText('Upcoming booking', {}, WAIT)).toBeTruthy();
  });
});

describe('registration', () => {
  it('flags mismatched passwords and a missing terms checkbox', async () => {
    const user = userEvent.setup();
    renderApp('/register');
    await user.type(await screen.findByLabelText('Full name'), 'Fahad Ahmed');
    await user.type(screen.getByLabelText('Email'), 'fahad@example.com');
    await user.type(screen.getByLabelText('Phone'), '0300 1234567');
    await user.type(screen.getByLabelText('Password'), 'Matchify2026!');
    await user.type(screen.getByLabelText('Confirm password'), 'Different123!');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Passwords do not match.')).toBeTruthy();
    expect(screen.getByText('You must accept the terms to continue.')).toBeTruthy();
  });
});

describe('notifications', () => {
  it('shows an unread count in the header and clears it with "Mark all as read"', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      'matchify_session',
      JSON.stringify({
        user: { id: 'usr_owner_01', full_name: 'Hamza Azeem', email: 'owner@matchify.app', role: 'ground_owner' },
        token: 'x',
      })
    );
    renderApp('/notifications');
    expect(await screen.findByRole('link', { name: /3 unread/i }, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /mark all as read/i }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /unread/i })).toBeNull(), WAIT);
  });
});
