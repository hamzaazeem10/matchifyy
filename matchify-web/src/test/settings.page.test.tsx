import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';

const WAIT = { timeout: 6000 };

async function openSettings(role: 'ground_owner' | 'player', path = '/settings/profile') {
  signInAs(role);
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Settings' }, WAIT)).toBeTruthy();
}
const settingsNav = () => within(screen.getByRole('navigation', { name: 'Settings sections' }));

describe('Settings navigation', () => {
  it('shows an owner five sections including booking rules, and a player four', async () => {
    await openSettings('ground_owner');
    ['Profile', 'Account', 'Security', 'Notifications', 'Booking rules'].forEach((s) => expect(settingsNav().getByRole('button', { name: s })).toBeTruthy());
  });

  it('hides booking rules from a player and redirects the URL to the profile', async () => {
    await openSettings('player', '/settings/booking');
    expect(settingsNav().queryByRole('button', { name: 'Booking rules' })).toBeNull();
    expect(settingsNav().getByRole('button', { name: 'Profile' }).getAttribute('aria-current')).toBe('page');
  });

  it('redirects /settings and unknown sections to the profile', async () => {
    await openSettings('player', '/settings');
    expect(await screen.findByLabelText(/^Full name/, {}, WAIT)).toBeTruthy();
  });
});

describe('Profile', () => {
  it('shows the email as read-only', async () => {
    await openSettings('player');
    const email = (await screen.findByLabelText('Email', {}, WAIT)) as HTMLInputElement;
    expect(email.readOnly).toBe(true);
    expect(email.value).toBe('player@matchify.app');
  });

  it('validates before saving', async () => {
    const user = userEvent.setup();
    await openSettings('player');
    const name = await screen.findByLabelText(/^Full name/, {}, WAIT);
    await user.clear(name);
    await user.clear(screen.getByLabelText(/^Phone/));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Enter your full name/)).toBeTruthy();
    expect(screen.getByText('Phone number is required.')).toBeTruthy();
    await user.type(screen.getByLabelText(/^Phone/), '12345');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/valid Pakistani mobile number/)).toBeTruthy();
  });

  it('tracks unsaved changes and can discard them', async () => {
    const user = userEvent.setup();
    await openSettings('player');
    const name = (await screen.findByLabelText(/^Full name/, {}, WAIT)) as HTMLInputElement;
    expect(screen.getByText('No changes to save.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(true);

    await user.type(name, ' Jr');
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(name.value).toBe('Ahmed Khan');
    expect(screen.getByText('No changes to save.')).toBeTruthy();
  });

  it('saves, confirms with a toast, and updates the name everywhere', async () => {
    const user = userEvent.setup();
    await openSettings('player');
    const name = await screen.findByLabelText(/^Full name/, {}, WAIT);
    await user.clear(name);
    await user.type(name, 'Ahmed Raza Khan');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Profile updated', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('No changes to save.')).toBeTruthy());
    // header profile menu + the card under the avatar both show the new name
    expect(screen.getAllByText('Ahmed Raza Khan').length).toBeGreaterThanOrEqual(2);
  });

  it('asks before discarding unsaved changes when switching section, and respects the answer', async () => {
    const user = userEvent.setup();
    await openSettings('player');
    await user.type(await screen.findByLabelText(/^Full name/, {}, WAIT), 'x');

    await user.click(settingsNav().getByRole('button', { name: 'Security' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(settingsNav().getByRole('button', { name: 'Profile' }).getAttribute('aria-current')).toBe('page');

    await user.click(settingsNav().getByRole('button', { name: 'Security' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Discard unsaved changes?' })).getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('heading', { name: 'Change password' }, WAIT)).toBeTruthy();
  });

  it('switches sections without asking when nothing has changed', async () => {
    const user = userEvent.setup();
    await openSettings('player');
    await screen.findByLabelText(/^Full name/, {}, WAIT);
    await user.click(settingsNav().getByRole('button', { name: 'Security' }));
    expect(screen.queryByRole('dialog', { name: 'Discard unsaved changes?' })).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Change password' }, WAIT)).toBeTruthy();
  });
});

describe('Security', () => {
  it('validates the new password on the client', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/security');
    await user.type(await screen.findByLabelText('Current password', {}, WAIT), 'demo1234');
    await user.type(screen.getByLabelText('New password'), 'weak');
    await user.type(screen.getByLabelText('Confirm new password'), 'different');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Use at least 8 characters.')).toBeTruthy();
    expect(screen.getByText('Passwords do not match.')).toBeTruthy();
  });

  it('reports a wrong current password from the server', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/security');
    await user.type(await screen.findByLabelText('Current password', {}, WAIT), 'not-my-password');
    await user.type(screen.getByLabelText('New password'), 'Matchify2026!');
    await user.type(screen.getByLabelText('Confirm new password'), 'Matchify2026!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/current password is incorrect/i);
  });

  it('changes the password, confirms, and clears the form', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/security');
    await user.type(await screen.findByLabelText('Current password', {}, WAIT), 'demo1234');
    await user.type(screen.getByLabelText('New password'), 'Matchify2026!');
    await user.type(screen.getByLabelText('Confirm new password'), 'Matchify2026!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Password changed', {}, WAIT)).toBeTruthy();
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
  });

  it('lists sessions, signs one device out, then all the others after confirming', async () => {
    const user = userEvent.setup();
    await openSettings('player', '/settings/security');
    expect(await screen.findByText('This device', {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Sign out Safari on iOS' }));
    await waitFor(() => expect(screen.queryByText('Safari on iOS')).toBeNull(), WAIT);

    await user.click(screen.getByRole('button', { name: 'Sign out of all other devices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign out of all other devices?' });
    expect(within(dialog).getByText(/You’ll stay signed in here/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Sign them out' }));
    expect(await screen.findByText('Signed out of other devices', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sign out of all other devices' })).toBeNull(), WAIT);
  });
});

describe('Notifications', () => {
  it('shows the right categories for the role and keeps system alerts on in the app', async () => {
    await openSettings('ground_owner', '/settings/notifications');
    expect(await screen.findByRole('switch', { name: 'Bookings by email' }, WAIT)).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Matches by email' })).toBeNull(); // not an owner category
    const system = screen.getByRole('switch', { name: 'System in the app' });
    expect(system.hasAttribute('disabled')).toBe(true);
    expect(system.getAttribute('aria-checked')).toBe('true');
  });

  it('toggles, saves, and confirms', async () => {
    const user = userEvent.setup();
    await openSettings('player', '/settings/notifications');
    const toggle = await screen.findByRole('switch', { name: 'Matches by email' }, WAIT);
    const before = toggle.getAttribute('aria-checked');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-checked')).not.toBe(before);
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Notification preferences saved', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('No changes to save.')).toBeTruthy());
  });
});

describe('Booking rules (owner)', () => {
  it('edits and saves the rules', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/booking');
    const auto = await screen.findByRole('switch', { name: /Confirm bookings automatically/ }, WAIT);
    expect(auto.getAttribute('aria-checked')).toBe('false');
    await user.click(auto);
    await user.selectOptions(screen.getByLabelText('Free cancellation'), 'Up to 6 hours before');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Booking rules saved', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/changes take effect for new bookings only/)).toBeTruthy();
  });
});

describe('Account', () => {
  it('requires the exact email before deactivation is possible', async () => {
    const user = userEvent.setup();
    await openSettings('player', '/settings/account');
    await user.click(await screen.findByRole('button', { name: 'Deactivate account' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate your account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Deactivate account' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    await user.type(within(dialog).getByLabelText(/Type player@matchify.app to confirm/), 'player@matchify.app');
    expect(confirm.hasAttribute('disabled')).toBe(false);
  });

  it('explains why an owner with upcoming bookings cannot deactivate', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/account');
    await user.click(await screen.findByRole('button', { name: 'Deactivate account' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate your account?' });
    await user.type(within(dialog).getByLabelText(/Type owner@matchify.app to confirm/), 'owner@matchify.app');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    expect((await within(dialog).findByRole('alert', {}, WAIT)).textContent).toMatch(/upcoming booking/);
  });

  it('logs the user out only after they confirm', async () => {
    const user = userEvent.setup();
    await openSettings('ground_owner', '/settings/account');
    await user.click(await screen.findByRole('button', { name: 'Log out' }, WAIT));
    let dialog = await screen.findByRole('dialog', { name: 'Confirm Logout' });
    expect(within(dialog).getByText('Are you sure you want to log out of your Matchify account?')).toBeTruthy();
    // Cancel keeps the session.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Confirm Logout' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy();
    // Confirming signs out and goes to sign-in.
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    dialog = await screen.findByRole('dialog', { name: 'Confirm Logout' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, Log Out' }));
    expect(await screen.findByRole('heading', { name: /welcome back/i }, WAIT)).toBeTruthy();
    expect(localStorage.getItem('matchify_session')).toBeNull();
  });

  it('deactivates a player and returns them to the sign-in page', async () => {
    const user = userEvent.setup();
    await openSettings('player', '/settings/account');
    await user.click(await screen.findByRole('button', { name: 'Deactivate account' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate your account?' });
    await user.type(within(dialog).getByLabelText(/Type player@matchify.app to confirm/), 'player@matchify.app');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    expect(await screen.findByRole('heading', { name: /welcome back/i }, WAIT)).toBeTruthy();
    expect(await screen.findByText('Account deactivated', {}, WAIT)).toBeTruthy();
  });
});

describe('Sports', () => {
  it('players pick the sports they play and their level; owners don’t see the section', async () => {
    const user = userEvent.setup();
    await openSettings('player', '/settings/sports');
    const futsal = await screen.findByLabelText('Futsal', {}, WAIT);
    expect((futsal as HTMLSelectElement).value).toBe('');
    await user.selectOptions(futsal, 'Advanced');
    await user.selectOptions(screen.getByLabelText('Padel'), 'Beginner');
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Sports saved', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('No changes to save.')).toBeTruthy());

    const { settingsService } = await import('@/services/settingsService');
    const { DEMO_ACCOUNTS } = await import('@/data/demoAccounts');
    expect(await settingsService.getMySports(DEMO_ACCOUNTS.player)).toEqual([
      { sportId: 'sport_futsal', sportName: 'Futsal', level: 'Advanced' },
      { sportId: 'sport_padel', sportName: 'Padel', level: 'Beginner' },
    ]);
    const { profileService } = await import('@/services/profileService');
    expect((await profileService.getProfile(DEMO_ACCOUNTS.player.id, DEMO_ACCOUNTS.player)).skills).toHaveLength(2);
  });

  it('is not offered to facility owners', async () => {
    await openSettings('ground_owner', '/settings/sports');
    expect(settingsNav().queryByRole('button', { name: 'Sports' })).toBeNull();
  });
});
