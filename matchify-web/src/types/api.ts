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
  avatar_url?: string;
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
