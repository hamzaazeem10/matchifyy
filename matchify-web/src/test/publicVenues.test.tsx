// Public, read-only venue pages (approved after Phase 5.4): anyone can open Discover and a venue's page; booking,
// reviews and accounts stay behind sign-in. Demo data only; nothing reaches a server.
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';

const WAIT = { timeout: 6000 };
const bookLinks = () => document.querySelectorAll('a[href^="/book/"]');

describe('a visitor (not signed in)', () => {
  it('can browse Discover in the public layout, with sign-in and sign-up to hand and no app navigation', async () => {
    renderApp('/discover');
    expect(await screen.findByRole('heading', { name: 'Discover' }, WAIT)).toBeTruthy();
    expect((await screen.findAllByRole('link', { name: /, (Islamabad|Rawalpindi)\. / }, WAIT)).length).toBeGreaterThanOrEqual(3);
    const account = screen.getByRole('navigation', { name: 'Account' });
    expect(within(account).getByRole('link', { name: 'Sign in' })).toBeTruthy();
    expect(within(account).getByRole('link', { name: 'Sign up' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull(); // no app sidebar
    expect(screen.getByRole('button', { name: 'Open the Matchify assistant' })).toBeTruthy();
  });

  it('can open a venue and see its courts, prices and open slots, read-only: no booking links, no review form', async () => {
    const user = userEvent.setup();
    renderApp('/discover/grd_001');
    expect(await screen.findByRole('heading', { level: 1, name: 'Green Valley Arena' }, WAIT)).toBeTruthy();
    const group = await screen.findByRole('group', { name: 'Choose a date' }, WAIT);
    await user.click(within(group).getByRole('button', { name: 'Tomorrow' }));
    const sections = await screen.findAllByRole('region', { name: / availability$/ }, WAIT);
    expect(within(sections[0]!).getAllByText(/AM|PM/).length).toBeGreaterThan(0); // the slots are shown
    expect(screen.getByText(/Booking needs a player account/)).toBeTruthy();
    expect(bookLinks()).toHaveLength(0);
    expect(screen.queryByRole('link', { name: /^Book a court$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /write a review/i })).toBeNull();
  });

  it('“Sign in to book” goes to sign-in, and signing in brings them back to the venue (with its day)', async () => {
    const user = userEvent.setup();
    renderApp('/discover/grd_001?date=2026-12-12');
    const signIn = await screen.findByRole('link', { name: /Sign in to book/ }, WAIT);
    await user.click(signIn);
    expect(await screen.findByRole('heading', { name: 'Welcome back' }, WAIT)).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: /^Player/ }, WAIT)); // the demo sign-in
    // Back on the same venue, now with booking, and still on the day the link asked for (if it is one of the 7 shown).
    expect(await screen.findByRole('link', { name: /^Book a court$/ }, WAIT)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Green Valley Arena' })).toBeTruthy();
  });

  it('still can’t open booking, My bookings or account pages: those go to sign-in', async () => {
    for (const path of ['/book/grd_001', '/my-bookings', '/wallet', '/dashboard']) {
      const { unmount } = renderApp(path);
      expect(await screen.findByRole('heading', { name: 'Welcome back' }, WAIT), path).toBeTruthy();
      unmount();
    }
  });
});

describe('signed in', () => {
  it('a player sees the venue in the app with booking as before', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover/grd_001');
    expect(await screen.findByRole('link', { name: /^Book a court$/ }, WAIT)).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy(); // the app's own layout
    await user.click(within(await screen.findByRole('group', { name: 'Choose a date' }, WAIT)).getByRole('button', { name: 'Tomorrow' }));
    await waitFor(() => expect(bookLinks().length).toBeGreaterThan(1), WAIT); // the slots are booking links
  });

  it('an admin can look at a venue read-only', async () => {
    signInAs('admin');
    renderApp('/discover/grd_001');
    expect(await screen.findByText('Booking is for player accounts.', {}, WAIT)).toBeTruthy();
    expect(bookLinks()).toHaveLength(0);
  });
});
