import { describe, expect, it } from 'vitest';
import { settingsService } from '@/services/settingsService';
import { authService } from '@/services/authService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { categoriesForRole, sectionsForRole } from '@/utils/settings';
import type { AuthUser, NotificationPreferences } from '@/types';

const owner = DEMO_ACCOUNTS.ground_owner;
const player = DEMO_ACCOUNTS.player;
const captain = DEMO_ACCOUNTS.team_captain;

describe('role helpers', () => {
  it('only gives facility owners the booking-rules section', () => {
    expect(sectionsForRole('ground_owner')).toContain('booking');
    (['player', 'team_captain', 'admin'] as const).forEach((role) => expect(sectionsForRole(role)).not.toContain('booking'));
  });

  it('shows each role only the notification categories that apply to it', () => {
    expect(categoriesForRole('ground_owner')).toEqual(['booking', 'payment', 'system']);
    expect(categoriesForRole('admin')).toEqual(['system']);
    expect(categoriesForRole('player')).toContain('join_request');
  });
});

describe('profile', () => {
  it('validates name and phone before saving', async () => {
    await expect(settingsService.updateProfile(captain, { fullName: 'Al', phone: '0300 1234567' })).rejects.toThrow(/full name/i);
    await expect(settingsService.updateProfile(captain, { fullName: 'Usman Malik', phone: '12345' })).rejects.toThrow(/valid Pakistani mobile/i);
  });

  it('saves and reads back the new details', async () => {
    const saved = await settingsService.updateProfile(captain, { fullName: 'Usman Ahmed Malik', phone: '0321 7654321' });
    expect(saved).toMatchObject({ fullName: 'Usman Ahmed Malik', phone: '0321 7654321' });
    expect(await settingsService.getProfile(captain)).toMatchObject({ fullName: 'Usman Ahmed Malik', phone: '0321 7654321', email: captain.email });
  });
});

describe('registration and sign-in share one credential store', () => {
  const payload = { full_name: 'Hira Baig', email: 'hira.baig@example.com', phone: '0300 1112223', password: 'Matchify2026!', role: 'player' as const };

  it('lets a newly registered user sign in again, and rejects a duplicate email', async () => {
    await authService.register(payload);
    expect((await authService.login({ email: payload.email, password: payload.password })).user.full_name).toBe('Hira Baig');
    await expect(authService.register(payload)).rejects.toThrow(/already exists/);
    await expect(authService.login({ email: payload.email, password: 'wrong' })).rejects.toThrow(/invalid email or password/i);
  });
});

describe('change password', () => {
  const user: AuthUser = { ...DEMO_ACCOUNTS.admin };

  it('rejects a wrong current password, a reused password and a weak one', async () => {
    await expect(settingsService.changePassword(user, { currentPassword: 'nope', newPassword: 'Matchify2026!', confirmPassword: 'Matchify2026!' })).rejects.toThrow(/current password is incorrect/i);
    await expect(settingsService.changePassword(user, { currentPassword: 'demo1234', newPassword: 'demo1234', confirmPassword: 'demo1234' })).rejects.toThrow(/different/i);
    await expect(settingsService.changePassword(user, { currentPassword: 'demo1234', newPassword: 'abc', confirmPassword: 'abc' })).rejects.toThrow(/stronger password/i);
  });

  it('changes the password for real: the new one signs in, the old one no longer does', async () => {
    await settingsService.changePassword(user, { currentPassword: 'demo1234', newPassword: 'NewSecret2026!', confirmPassword: 'NewSecret2026!' });
    await expect(authService.login({ email: user.email, password: 'demo1234' })).rejects.toThrow(/invalid email or password/i);
    expect((await authService.login({ email: user.email, password: 'NewSecret2026!' })).user.id).toBe(user.id);
  });
});

describe('sessions', () => {
  it('signs out another device but never the current one', async () => {
    const before = await settingsService.getSessions(player);
    expect(before.filter((s) => s.current)).toHaveLength(1);

    const other = before.find((s) => !s.current);
    expect(other).toBeTruthy();
    await settingsService.revokeSession(player, (other as { id: string }).id);
    expect(await settingsService.getSessions(player)).toHaveLength(before.length - 1);

    await expect(settingsService.revokeSession(player, 'sess_current')).rejects.toThrow(/device you’re using/);
    await expect(settingsService.revokeSession(player, 'sess_missing')).rejects.toThrow(/already ended/);
  });

  it('signs out every other device at once', async () => {
    const result = await settingsService.revokeOtherSessions(owner);
    expect(result.revoked).toBeGreaterThan(0);
    const after = await settingsService.getSessions(owner);
    expect(after).toHaveLength(1);
    expect(after[0].current).toBe(true);
  });
});

describe('notification preferences', () => {
  it('saves per-category choices and returns an independent copy', async () => {
    const prefs = await settingsService.getNotificationPreferences(player);
    const next: NotificationPreferences = JSON.parse(JSON.stringify(prefs));
    next.categories.booking.email = false;
    next.promotionsEmail = true;
    await settingsService.saveNotificationPreferences(player, next);

    const reloaded = await settingsService.getNotificationPreferences(player);
    expect(reloaded.categories.booking.email).toBe(false);
    expect(reloaded.promotionsEmail).toBe(true);
    reloaded.categories.booking.email = true; // mutating a returned copy must not change the stored value
    expect((await settingsService.getNotificationPreferences(player)).categories.booking.email).toBe(false);
  });

  it('refuses to turn off in-app system notifications', async () => {
    const prefs = await settingsService.getNotificationPreferences(player);
    prefs.categories.system.inApp = false;
    await expect(settingsService.saveNotificationPreferences(player, prefs)).rejects.toThrow(/can’t be turned off/);
  });
});

describe('owner booking rules', () => {
  it('is restricted to facility owners', async () => {
    await expect(settingsService.getBookingSettings(player)).rejects.toThrow(/only available to facility owners/);
  });

  it('saves valid rules and rejects values outside the allowed options', async () => {
    const current = await settingsService.getBookingSettings(owner);
    const saved = await settingsService.saveBookingSettings(owner, { ...current, autoConfirm: true, freeCancellationHours: 12 });
    expect(saved).toMatchObject({ autoConfirm: true, freeCancellationHours: 12 });
    expect(await settingsService.getBookingSettings(owner)).toMatchObject({ autoConfirm: true, freeCancellationHours: 12 });

    await expect(settingsService.saveBookingSettings(owner, { ...current, freeCancellationHours: 5 })).rejects.toThrow(/cancellation window/);
    await expect(settingsService.saveBookingSettings(owner, { ...current, advanceBookingDays: 1 })).rejects.toThrow(/advance-booking/);
    await expect(settingsService.saveBookingSettings(owner, { ...current, defaultSlotMinutes: 50 })).rejects.toThrow(/slot length/);
  });
});

describe('deactivate account', () => {
  it('needs the email typed exactly', async () => {
    await expect(settingsService.deactivateAccount(player, 'someone@else.com')).rejects.toThrow(/doesn’t match/);
  });

  it('blocks an owner who still has upcoming bookings', async () => {
    await expect(settingsService.deactivateAccount(owner, owner.email)).rejects.toThrow(/still have \d+ upcoming/);
  });

  it('deactivates a player, who then can no longer sign in', async () => {
    const user = (await authService.register({ full_name: 'Temp Player', email: 'temp.player@example.com', phone: '0300 9998887', password: 'Matchify2026!', role: 'player' })).user;
    await settingsService.deactivateAccount(user, ' TEMP.player@example.com ');
    await expect(authService.login({ email: user.email, password: 'Matchify2026!' })).rejects.toThrow(/invalid email or password/i);
  });
});
