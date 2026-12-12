import { api } from '@/api/client';
import { send } from '@/api/http';
import type { AuthSession, AuthUser } from '@/api/types';
import { stopPush } from '@/push/push';
import { session } from './session';

/** Everything the auth screens do, against the same endpoints as the website. */
export const auth = {
  async login(email: string, password: string): Promise<void> {
    // A phone is a personal device: always the 30-day session ("remember me" on the website).
    await session.start(await send<AuthSession>('POST', '/auth/login', { body: { email, password, remember: true } }));
  },

  async register(input: { fullName: string; email: string; phone: string; password: string; role: string }): Promise<void> {
    const body = { full_name: input.fullName, email: input.email, phone: input.phone, password: input.password, role: input.role, remember: true };
    await session.start(await send<AuthSession>('POST', '/auth/register', { body }));
  },

  async signOut(): Promise<void> {
    stopPush();
    await session.signOut();
  },

  emailDomains: async () => (await send<{ domains: string[] }>('GET', '/auth/email-domains')).domains,
  forgotPassword: (email: string) => send<{ message: string }>('POST', '/auth/forgot-password', { body: { email } }),
  resetPassword: (token: string, newPassword: string) => send<{ message: string }>('POST', '/auth/reset-password', { body: { token, newPassword } }),

  async verifyEmail(token: string): Promise<{ message: string }> {
    const result = await send<{ message: string }>('POST', '/auth/verify-email', { body: { token } });
    // The link may belong to another account than the one signed in here, so ask instead of assuming.
    if (session.getState().status === 'signedIn') await auth.reloadUser().catch(() => undefined);
    return result;
  },
  resendVerification: () => api.post<{ message: string; alreadyVerified: boolean }>('/auth/resend-verification'),

  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ success: boolean }>('/auth/change-password', { current_password: currentPassword, new_password: newPassword }),

  async reloadUser(): Promise<void> {
    session.updateUser(await api.get<AuthUser>('/auth/me'));
  },
};
