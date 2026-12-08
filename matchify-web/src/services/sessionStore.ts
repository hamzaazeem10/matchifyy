import type { AuthSession, AuthUser } from '@/types';

// Where the signed-in session lives in the browser. "Remember me" uses localStorage
// (survives a restart); otherwise sessionStorage (ends with the tab).
// The refresh token is never stored here: the backend keeps it in an httpOnly cookie.
const SESSION_KEY = 'matchify_session';
const TOKEN_KEY = 'matchify_token';
const EXPIRED_KEY = 'matchify_session_expired';
const EXPIRED_EVENT = 'matchify:session-expired';

function stores(): Storage[] {
  try {
    return [localStorage, sessionStorage];
  } catch {
    return [];
  }
}

/** The store that currently holds the session, if any. */
function activeStore(): Storage | null {
  return stores().find((s) => s.getItem(SESSION_KEY) !== null) ?? null;
}

export const sessionStore = {
  get(): AuthSession | null {
    const raw = activeStore()?.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthSession;
    } catch {
      return null;
    }
  },

  save(session: AuthSession, remember: boolean): void {
    sessionStore.clear();
    const store = remember ? localStorage : sessionStorage;
    store.setItem(SESSION_KEY, JSON.stringify(session));
    store.setItem(TOKEN_KEY, session.token);
  },

  /** Checks both stores (the API client previously read only localStorage, missing "don't remember me" sessions). */
  getToken(): string | null {
    for (const store of stores()) {
      const token = store.getItem(TOKEN_KEY);
      if (token) return token;
    }
    return null;
  },

  /** Swaps in a refreshed access token (and user details) without changing where the session is kept. */
  replace(token: string, user?: AuthUser): void {
    const store = activeStore();
    if (!store) return;
    const current = sessionStore.get();
    if (current) store.setItem(SESSION_KEY, JSON.stringify({ user: user ?? current.user, token }));
    store.setItem(TOKEN_KEY, token);
  },

  updateUser(patch: Partial<AuthUser>): void {
    const store = activeStore();
    const current = sessionStore.get();
    if (!store || !current) return;
    store.setItem(SESSION_KEY, JSON.stringify({ ...current, user: { ...current.user, ...patch } }));
  },

  clear(): void {
    stores().forEach((s) => {
      s.removeItem(SESSION_KEY);
      s.removeItem(TOKEN_KEY);
    });
  },

  /** Called when the backend says the session is over: clears it and tells the app. */
  expire(): void {
    sessionStore.clear();
    try {
      sessionStorage.setItem(EXPIRED_KEY, '1');
    } catch {
      /* storage unavailable: the redirect to sign in still happens */
    }
    window.dispatchEvent(new Event(EXPIRED_EVENT));
  },

  onExpired(listener: () => void): () => void {
    window.addEventListener(EXPIRED_EVENT, listener);
    return () => window.removeEventListener(EXPIRED_EVENT, listener);
  },

  /** True once after an expiry, so the sign-in page can explain why the user landed there. */
  consumeExpiredFlag(): boolean {
    try {
      const flagged = sessionStorage.getItem(EXPIRED_KEY) === '1';
      sessionStorage.removeItem(EXPIRED_KEY);
      return flagged;
    } catch {
      return false;
    }
  },
};
