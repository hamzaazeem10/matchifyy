import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '@/data/demoAccounts';
import type { AuthUser } from '@/types';

// DEMO MODE ONLY: an in-memory stand-in for the auth backend's user table, so that registering, signing in,
// changing a password and deactivating an account all behave consistently without a server.
// It resets on page reload, and real credentials are never stored in the browser.
interface Entry {
  user: AuthUser;
  password: string;
  phone: string;
  createdAt: string;
}

const demoPhones: Record<string, string> = {
  player: '0300 1234567',
  team_captain: '0312 2345678',
  ground_owner: '0333 3456789',
  admin: '0345 4567890',
};

const entries = new Map<string, Entry>();
Object.values(DEMO_ACCOUNTS).forEach((user) => {
  entries.set(user.id, { user, password: DEMO_PASSWORD, phone: demoPhones[user.role], createdAt: new Date(Date.now() - 200 * 86_400_000).toISOString() });
});

export const mockCredentials = {
  all(): AuthUser[] {
    return [...entries.values()].map((e) => e.user);
  },
  findByEmail(email: string): Entry | undefined {
    const needle = email.trim().toLowerCase();
    return [...entries.values()].find((e) => e.user.email.toLowerCase() === needle);
  },
  findById(id: string): Entry | undefined {
    return entries.get(id);
  },
  add(user: AuthUser, password: string, phone: string): void {
    entries.set(user.id, { user, password, phone, createdAt: new Date().toISOString() });
  },
  update(id: string, patch: Partial<Pick<Entry, 'password' | 'phone'>> & { fullName?: string }): void {
    const entry = entries.get(id);
    if (!entry) return;
    if (patch.password !== undefined) entry.password = patch.password;
    if (patch.phone !== undefined) entry.phone = patch.phone;
    if (patch.fullName !== undefined) entry.user = { ...entry.user, full_name: patch.fullName };
  },
  remove(id: string): void {
    entries.delete(id);
  },
};
