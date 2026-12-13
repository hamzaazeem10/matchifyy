import { createContext } from 'react';
import type { AuthUser, GoogleSignupDetails, GoogleSignupNeeded, LoginPayload, RegisterPayload, RoleName } from '@/types';

export interface AuthContextValue {
  user: AuthUser | null;
  login: (payload: LoginPayload, remember: boolean) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  loginAsDemo: (role: RoleName) => Promise<void>;
  /** Google sign-in: signs in (returns null), or returns what a new account still needs. */
  googleSignIn: (credential: string, details?: GoogleSignupDetails) => Promise<GoogleSignupNeeded | null>;
  /** Signs out on the server and on this device. Resolves false when only this device could be signed out. */
  logout: () => Promise<boolean>;
  /** Updates the signed-in user's display details everywhere (header, menus) after a profile edit. */
  updateUser: (patch: Partial<AuthUser>) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
