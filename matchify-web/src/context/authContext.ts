import { createContext } from 'react';
import type { AuthUser, LoginPayload, RegisterPayload, RoleName } from '@/types';

export interface AuthContextValue {
  user: AuthUser | null;
  login: (payload: LoginPayload, remember: boolean) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  loginAsDemo: (role: RoleName) => Promise<void>;
  logout: () => void;
  /** Updates the signed-in user's display details everywhere (header, menus) after a profile edit. */
  updateUser: (patch: Partial<AuthUser>) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
