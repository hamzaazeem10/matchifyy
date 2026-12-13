import { api, isLive, mockDelay } from './api';
import { DEFAULT_EMAIL_DOMAINS } from '@/utils/emailDomains';
import { sessionStore } from './sessionStore';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { mockCredentials } from '@/data/mockCredentials';
import { suspensions } from '@/data/moderation';
import type { AuthSession, AuthUser, GoogleSignupDetails, GoogleSignupNeeded, LoginPayload, RegisterPayload, RoleName } from '@/types';

/** Auth talks to the real backend when VITE_LIVE_MODULES includes "auth" (or "all"). */
const authIsMock = () => !isLive('auth');

function buildMockSession(user: AuthUser): AuthSession {
  // Mock token only. A real backend issues and validates a signed JWT.
  return { user, token: `mock_token_${user.id}` };
}

export const authService = {
  async login(payload: LoginPayload, remember = false): Promise<AuthSession> {
    if (authIsMock()) {
      const entry = mockCredentials.findByEmail(payload.email);
      if (!entry || entry.password !== payload.password) {
        await mockDelay(null, 500);
        throw new Error('Invalid email or password. Please check your details and try again.');
      }
      if (suspensions.has(entry.user.id)) throw new Error('This account has been suspended. Please contact Matchify support.');
      return mockDelay(buildMockSession(entry.user), 600);
    }
    return api.post<AuthSession>('/auth/login', { ...payload, remember });
  },

  /** The Google client ID when the server has Google sign-in switched on; null otherwise (and in demo mode). */
  async googleClientId(): Promise<string | null> {
    if (authIsMock()) return null;
    const providers = await api.get<{ google: { clientId: string } | null }>('/auth/providers');
    return providers.google?.clientId ?? null;
  },

  /**
   * Signs in with the ID token from Google's button. A Google account without a Matchify account comes back as
   * `needsSignup`; send the same credential again with `details` to create it.
   */
  async googleSignIn(credential: string, details?: GoogleSignupDetails, remember = true): Promise<AuthSession | GoogleSignupNeeded> {
    return api.post<AuthSession | GoogleSignupNeeded>('/auth/google', { credential, remember, ...(details ?? {}) });
  },

  /** True while sign-in uses the built-in demo accounts rather than the backend. */
  isDemoMode(): boolean {
    return authIsMock();
  },

  /** Demo-mode shortcut: sign in as one of the seeded role accounts. */
  async loginAsDemo(role: RoleName): Promise<AuthSession> {
    if (!authIsMock()) throw new Error('Demo accounts are not available when connected to the live backend.');
    if (suspensions.has(DEMO_ACCOUNTS[role].id)) throw new Error('This account has been suspended. Please contact Matchify support.');
    return mockDelay(buildMockSession(DEMO_ACCOUNTS[role]), 350);
  },

  async register(payload: RegisterPayload): Promise<AuthSession> {
    if (authIsMock()) {
      if (mockCredentials.findByEmail(payload.email)) {
        await mockDelay(null, 500);
        throw new Error('An account with this email already exists. Try signing in instead.');
      }
      const user: AuthUser = {
        id: `usr_${Math.random().toString(36).slice(2, 9)}`,
        full_name: payload.full_name.trim(),
        email: payload.email.trim().toLowerCase(),
        role: payload.role,
      };
      mockCredentials.add(user, payload.password, payload.phone.trim());
      return mockDelay(buildMockSession(user), 800);
    }
    return api.post<AuthSession>('/auth/register', payload);
  },

  /** The approved email providers for sign-up, from the server (the authority); the built-in copy in demo mode. */
  async emailDomains(): Promise<string[]> {
    if (authIsMock()) return DEFAULT_EMAIL_DOMAINS;
    return (await api.get<{ domains: string[] }>('/auth/email-domains')).domains;
  },

  async verifyEmail(token: string): Promise<{ message: string }> {
    if (authIsMock()) return mockDelay({ message: 'Your email is confirmed. Thank you!' }, 500);
    return api.post('/auth/verify-email', { token });
  },

  async resendVerification(): Promise<{ message: string; alreadyVerified: boolean }> {
    if (authIsMock()) return mockDelay({ message: 'We’ve sent a new confirmation link.', alreadyVerified: false }, 500);
    return api.post('/auth/resend-verification', {});
  },

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    if (authIsMock()) {
      // Same wording as the backend, which never reveals whether an email has an account.
      return mockDelay({ message: "If an account exists for that email, we've sent instructions to reset the password." });
    }
    return api.post('/auth/forgot-password', { email });
  },

  async resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
    if (authIsMock()) {
      return mockDelay({ message: 'Your password has been updated. Sign in with your new password.' }, 600);
    }
    return api.post('/auth/reset-password', { token, newPassword });
  },

  getStoredSession(): AuthSession | null {
    return sessionStore.get();
  },

  /** `remember` keeps the session across browser restarts; otherwise it lasts for the tab only. */
  storeSession(session: AuthSession, remember: boolean): void {
    sessionStore.save(session, remember);
  },

  /** Keeps the stored session in step with profile edits (e.g. a new display name). */
  updateStoredUser(patch: Partial<AuthUser>): void {
    sessionStore.updateUser(patch);
  },

  clearSession(): void {
    sessionStore.clear();
  },

  /**
   * Ends the session on the server (revoking the refresh cookie) and forgets it locally. The local session is always
   * cleared, even when the server can't be reached; the result says whether the server confirmed it.
   */
  async logout(): Promise<{ serverConfirmed: boolean }> {
    const hadSession = sessionStore.get() !== null;
    if (authIsMock() || !hadSession) {
      authService.clearSession();
      return { serverConfirmed: true };
    }
    try {
      // Bounded, so a server that hangs can't keep someone signed in on a shared computer.
      await Promise.race([
        api.post('/auth/logout'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
      ]);
      return { serverConfirmed: true };
    } catch {
      return { serverConfirmed: false };
    } finally {
      authService.clearSession();
    }
  },
};
