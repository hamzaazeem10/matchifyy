import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AuthContext } from '@/context/authContext';
import type { AuthContextValue } from '@/context/authContext';
import { authService } from '@/services/authService';
import { guestChatStore } from '@/services/assistantGuestStore';
import { sessionStore } from '@/services/sessionStore';
import type { AuthSession, AuthUser } from '@/types';

export function AuthProvider({ children }: { children: ReactNode }) {
  // Restored synchronously so protected routes never flash the login page on refresh.
  const [session, setSession] = useState<AuthSession | null>(() => authService.getStoredSession());

  // The API client signals when the backend has ended the session (expired, revoked, suspended).
  // Clearing it here sends protected routes back to the sign-in page.
  useEffect(() => sessionStore.onExpired(() => setSession(null)), []);

  const login = useCallback<AuthContextValue['login']>(async (payload, remember) => {
    const next = await authService.login(payload, remember);
    authService.storeSession(next, remember);
    guestChatStore.clear();
    setSession(next);
  }, []);

  const register = useCallback<AuthContextValue['register']>(async (payload) => {
    const next = await authService.register(payload);
    authService.storeSession(next, true);
    guestChatStore.clear();
    setSession(next);
  }, []);

  const googleSignIn = useCallback<AuthContextValue['googleSignIn']>(async (credential, details) => {
    const result = await authService.googleSignIn(credential, details);
    if ('needsSignup' in result) return result;
    authService.storeSession(result, true);
    guestChatStore.clear();
    setSession(result);
    return null;
  }, []);

  const loginAsDemo = useCallback<AuthContextValue['loginAsDemo']>(async (role) => {
    const next = await authService.loginAsDemo(role);
    authService.storeSession(next, true);
    guestChatStore.clear();
    setSession(next);
  }, []);

  const logout = useCallback(async () => {
    const { serverConfirmed } = await authService.logout();
    // A visitor's chat from before signing in must not reappear for whoever uses this tab next.
    guestChatStore.clear();
    setSession(null);
    return serverConfirmed;
  }, []);

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    authService.updateStoredUser(patch);
    setSession((prev) => (prev ? { ...prev, user: { ...prev.user, ...patch } } : prev));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user: session?.user ?? null, login, register, loginAsDemo, googleSignIn, logout, updateUser }),
    [session, login, register, loginAsDemo, googleSignIn, logout, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
