import { useSyncExternalStore } from 'react';
import { ApiError, send } from '@/api/http';
import type { AuthSession, AuthUser } from '@/api/types';
import { vault } from './vault';

/*
 * The one place that knows whether someone is signed in. Tokens never leave this file except as the Authorization
 * header (api/client.ts).
 *
 *   loading    the saved session is being read (splash screen)
 *   signedIn   there is a session; it may still turn out to have ended, which the next request discovers
 *   signedOut  `ended` says whether the server ended it, so the sign-in screen can explain
 */
export interface SessionState {
  status: 'loading' | 'signedIn' | 'signedOut';
  user: AuthUser | null;
  ended: boolean;
}

export type RefreshResult = 'ok' | 'ended' | 'unavailable';

let state: SessionState = { status: 'loading', user: null, ended: false };
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshing: Promise<RefreshResult> | null = null;
/** Goes up at every sign-in and sign-out, so an answer that belongs to an earlier session is recognised and dropped. */
let generation = 0;
const listeners = new Set<() => void>();

function setState(next: SessionState) {
  state = next;
  listeners.forEach((l) => l());
}

async function adopt(next: AuthSession) {
  accessToken = next.token;
  refreshToken = next.refresh_token;
  setState({ status: 'signedIn', user: next.user, ended: false });
  // If the phone can't store it, the session still works until the app is closed.
  await vault.save({ refreshToken: next.refresh_token, user: next.user }).catch(() => undefined);
}

async function forget(ended: boolean) {
  generation++;
  accessToken = null;
  refreshToken = null;
  refreshing = null;
  setState({ status: 'signedOut', user: null, ended });
  await vault.clear().catch(() => undefined);
}

async function runRefresh(): Promise<RefreshResult> {
  const mine = generation;
  const presented = refreshToken;
  if (!presented) return 'ended';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const next = await send<AuthSession>('POST', '/auth/refresh', { body: { refresh_token: presented } });
      if (mine !== generation) return 'ended';
      await adopt(next);
      return 'ok';
    } catch (error) {
      if (mine !== generation) return 'ended';
      // Only the API itself can end a session. No signal, a timeout or a server problem never signs anyone out.
      if (error instanceof ApiError && error.status === 401 && error.fromApi) {
        await forget(true);
        return 'ended';
      }
      if (!(error instanceof ApiError) || !error.offline) return 'unavailable';
      // No answer: asking once more with the same token is safe, the server repeats its answer.
    }
  }
  return 'unavailable';
}

/** Ends, on the server, sessions that were signed out of without a connection. */
async function revoke(tokens: string[]): Promise<void> {
  const left: string[] = [];
  for (const token of tokens) {
    try {
      await send('POST', '/auth/logout', { body: { refresh_token: token } });
    } catch (error) {
      // Kept for later, unless the API itself refused it: asking again would not change its answer.
      const refused = error instanceof ApiError && error.fromApi && error.status < 500 && error.status !== 429;
      if (!refused) left.push(token);
    }
  }
  await vault.saveRevocations(left).catch(() => undefined);
}

export const session = {
  getState: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  accessToken: () => accessToken,
  /** Changes with every sign-in and sign-out. */
  generation: () => generation,

  /** At start-up. Opens the app straight away for someone who was signed in, even without a connection. */
  async restore(): Promise<void> {
    const mine = generation;
    const saved = await vault.load();
    if (mine !== generation) return;
    if (!saved) return setState({ status: 'signedOut', user: null, ended: false });
    refreshToken = saved.refreshToken;
    setState({ status: 'signedIn', user: saved.user, ended: false });
  },

  async start(next: AuthSession): Promise<void> {
    generation++;
    refreshing = null;
    await adopt(next);
  },

  /** New tokens for old. Everyone who asks at the same time shares one request: each refresh token works once. */
  refresh(): Promise<RefreshResult> {
    if (!refreshing) {
      const run: Promise<RefreshResult> = runRefresh().finally(() => {
        if (refreshing === run) refreshing = null;
      });
      refreshing = run;
    }
    return refreshing;
  },

  /** Signs out at once on this phone; the server is told now, or when there is a connection again. */
  async signOut(): Promise<void> {
    const token = refreshToken;
    await forget(false);
    if (!token) return;
    const pending = [...(await vault.loadRevocations()), token];
    await vault.saveRevocations(pending).catch(() => undefined);
    await revoke(pending);
  },

  async flushRevocations(): Promise<void> {
    const pending = await vault.loadRevocations();
    if (pending.length) await revoke(pending);
  },

  /** Keeps the signed-in person in step with a profile change or a confirmed email. */
  updateUser(patch: Partial<AuthUser>): void {
    if (state.status !== 'signedIn' || !state.user || !refreshToken) return;
    const user = { ...state.user, ...patch };
    setState({ ...state, user });
    void vault.save({ refreshToken, user }).catch(() => undefined);
  },
};

export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.getState);
}

/** For screens behind sign-in, where there always is a user. */
export function useUser(): AuthUser {
  const { user } = useSession();
  // While signing out, a screen can render once more before it is removed.
  return user ?? { id: '', full_name: '', email: '', role: 'player' };
}
