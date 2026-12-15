import type { RoleName } from './entities';

// Shared shapes for the API/service layer.

export interface ApiResponse<T> {
  data: T;
  success: boolean;
  message?: string;
}

export interface ApiError {
  success: false;
  message: string;
  statusCode?: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  role: RoleName;
  /** Missing on demo accounts and older sessions: treated as not needing a reminder. */
  email_verified?: boolean;
  /** true for accounts created with Google that haven't set a password yet. */
  google_only?: boolean;
  avatar_url?: string;
  /** Admins only: 'main' adds and removes admins, 'junior' can't. Missing (demo, older API): treated as main. */
  admin_level?: 'main' | 'junior';
}

/** Sign in with Google: a new Google account must still choose a role and give a mobile number. */
export interface GoogleSignupNeeded {
  needsSignup: true;
  email: string;
  full_name: string;
}

export interface GoogleSignupDetails {
  role: Exclude<RoleName, 'admin' | 'facility_staff'>;
  phone: string;
  full_name?: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface AuthSession {
  user: AuthUser;
  token: string;
}

export type RegisterableRole = Exclude<RoleName, 'admin'>;

export interface RegisterPayload {
  full_name: string;
  email: string;
  phone: string;
  password: string;
  role: RegisterableRole;
}
