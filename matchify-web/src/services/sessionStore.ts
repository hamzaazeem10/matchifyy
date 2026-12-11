import type { AuthSession, AuthUser } from '@/types';

// Where the signed-in session lives in the browser.
// - The ACCESS TOKEN is kept in memory only, never in Web Storage, so an injected script can't read it from there.
//   After a reload the API client gets a new one from the refresh cookie (api.ts) before the first request.
// - The user's public profile (name, role) is stored so the app knows someone is signed in: "Remember me" uses
//   localStorage (survives a restart), otherwise sessionStorage (ends with the tab).
// - The refresh token is never visible to scripts: the backend keeps it in an httpOnly cookie.
const SESSION_KEY = 'matchify_session';
const TOKEN_KEY = 'matchify_token';
const EXPIRED_KEY = 'matchify_session_expired';
const EXPIRED_EVENT = 'matchify:session-expired';

let memoryToken: string | null = null;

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
    const store = activeStore();
    const raw = store?.getItem(SESSION_KEY);
    if (!store || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<AuthSession>;
      if (!parsed.user) return null;
      // Sessions saved by older versions kept the token in storage: move it to memory and remove it from there.
      if (parsed.token) {
        memoryToken ??= parsed.token;
        store.setItem(SESSION_KEY, JSON.stringify({ user: parsed.user }));
      }
      store.removeItem(TOKEN_KEY);
      return { user: parsed.user, token: memoryToken ?? '' };
    } catch {
      return null;
    }
  },

  save(session: AuthSession, remember: boolean): void {
    sessionStore.clear();
    const store = remember ? localStorage : sessionStorage;
    store.setItem(SESSION_KEY, JSON.stringify({ user: session.user }));
    memoryToken = session.token;
  },

  /** Checks both stores (the API client previously read only localStorage, missing "don't remember me" sessions). */
  getToken(): string | null {
    // No stored session (signed out here or in another tab): a token left in memory must not be used.
    if (!activeStore()) {
      memoryToken = null;
      return null;
    }
    if (!memoryToken) sessionStore.get(); // adopts a token left in storage by an older version
    return memoryToken;
  },

  /** Someone is signed in (a stored profile), whether or not this page has its access token yet. */
  hasSession(): boolean {
    return activeStore() !== null;
  },

  /** Swaps in a refreshed access token (and user details) without changing where the session is kept. */
  replace(token: string, user?: AuthUser): void {
    const store = activeStore();
    if (!store) return;
    memoryToken = token;
    if (user) store.setItem(SESSION_KEY, JSON.stringify({ user }));
  },

  updateUser(patch: Partial<AuthUser>): void {
    const store = activeStore();
    const current = sessionStore.get();
    if (!store || !current) return;
    store.setItem(SESSION_KEY, JSON.stringify({ user: { ...current.user, ...patch } }));
  },

  clear(): void {
    memoryToken = null;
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
