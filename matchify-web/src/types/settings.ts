import type { NotificationCategory } from './notification';
import type { RoleName } from './entities';

export type SettingsSection = 'profile' | 'account' | 'security' | 'notifications' | 'booking' | 'payments' | 'sports';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: RoleName;
  /** YYYY-MM-DD, optional. Only the player sees it; it tunes the injury-risk advice (over 35s need more recovery). */
  dateOfBirth?: string | null;
  /** A short "about me", shown on the public profile. */
  bio?: string;
  photoUrl?: string | null;
}

export interface ProfileFormValues {
  fullName: string;
  phone: string;
  /** YYYY-MM-DD or '' (not given). Players only. */
  dateOfBirth?: string;
  /** Players only. */
  bio?: string;
}

export interface PasswordFormValues {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface LoginSession {
  id: string;
  device: string;
  location: string;
  lastActiveAt: string; // ISO timestamp
  current: boolean;
}

export type PreferenceCategory = NotificationCategory;

export interface NotificationPreferences {
  categories: Record<PreferenceCategory, { email: boolean; inApp: boolean }>;
  promotionsEmail: boolean;
}

export interface BookingSettings {
  autoConfirm: boolean; // confirm new bookings automatically instead of waiting for the owner
  requireAdvancePayment: boolean;
  freeCancellationHours: number; // players can cancel for free up to this many hours before the slot
  advanceBookingDays: number; // how far ahead players may book
  defaultSlotMinutes: number;
}

/** The subset of an owner's booking rules that players need to see and that the booking service enforces. */
export type BookingRules = Pick<BookingSettings, 'autoConfirm' | 'requireAdvancePayment' | 'freeCancellationHours' | 'advanceBookingDays'>;
