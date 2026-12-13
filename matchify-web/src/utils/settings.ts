import type { NotificationCategory, RoleName, SettingsSection } from '@/types';

export const sectionLabels: Record<SettingsSection, string> = {
  profile: 'Profile',
  account: 'Account',
  security: 'Security',
  notifications: 'Notifications',
  booking: 'Booking rules',
  payments: 'Payment details',
  sports: 'Sports',
};

/** Which settings sections a role can see. Booking rules only make sense for people who run facilities. */
export function sectionsForRole(role: RoleName): SettingsSection[] {
  const common: SettingsSection[] = ['profile', 'account', 'security', 'notifications'];
  if (role === 'ground_owner') return [...common, 'booking', 'payments'];
  if (role === 'player' || role === 'team_captain') return [...common, 'sports'];
  return common;
}

export const categoryInfo: Record<NotificationCategory, { label: string; description: string }> = {
  booking: { label: 'Bookings', description: 'New, confirmed and cancelled bookings' },
  payment: { label: 'Payments', description: 'Payments received, failed or refunded' },
  match: { label: 'Matches', description: 'Match reminders and squad changes' },
  tournament: { label: 'Tournaments', description: 'Registration and schedule updates' },
  join_request: { label: 'Join requests', description: 'Requests to join your team or match' },
  suggestion: { label: 'Smart suggestions', description: 'Your usual time is open, a slot filling fast, a match that needs players like you' },
  system: { label: 'System', description: 'Account and platform announcements' },
};

/** Notification categories that apply to a role, in display order. */
export function categoriesForRole(role: RoleName): NotificationCategory[] {
  switch (role) {
    case 'ground_owner':
      return ['booking', 'payment', 'system'];
    case 'facility_staff':
      return ['booking', 'system'];
    case 'admin':
      return ['system'];
    default:
      return ['booking', 'payment', 'match', 'tournament', 'join_request', 'suggestion', 'system'];
  }
}

/** Best-effort, human-readable description of the current device, from the browser's user agent. */
export function describeThisDevice(userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Firefox\//.test(userAgent) ? 'Firefox' : /Chrome\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : 'Browser';
  const os = /Windows/.test(userAgent) ? 'Windows' : /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : /Mac OS X/.test(userAgent) ? 'macOS' : /Linux/.test(userAgent) ? 'Linux' : 'this device';
  return `${browser} on ${os}`;
}
