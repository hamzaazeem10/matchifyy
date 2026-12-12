import * as SecureStore from 'expo-secure-store';
import type { AuthUser } from '@/api/types';

/*
 * What survives closing the app, encrypted with a key held in the Android Keystore: the refresh token and who it
 * belongs to. The access token (15 minutes) stays in memory only. Passwords are never stored.
 */
const SESSION = 'matchify.session';
/** Sessions signed out of while offline, still to be ended on the server. */
const REVOKE = 'matchify.revoke';

export interface SavedSession {
  refreshToken: string;
  user: AuthUser;
}

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await SecureStore.getItemAsync(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    // Unreadable (the phone's key store was reset): the same as not being signed in.
    await SecureStore.deleteItemAsync(key).catch(() => undefined);
    return null;
  }
}

export const vault = {
  async load(): Promise<SavedSession | null> {
    const saved = await readJson<SavedSession>(SESSION);
    return saved?.refreshToken && saved.user?.id ? saved : null;
  },
  save: (session: SavedSession) => SecureStore.setItemAsync(SESSION, JSON.stringify(session)),
  clear: () => SecureStore.deleteItemAsync(SESSION),

  loadRevocations: async () => (await readJson<string[]>(REVOKE)) ?? [],
  saveRevocations: (tokens: string[]) =>
    tokens.length ? SecureStore.setItemAsync(REVOKE, JSON.stringify(tokens.slice(-5))) : SecureStore.deleteItemAsync(REVOKE),
};
