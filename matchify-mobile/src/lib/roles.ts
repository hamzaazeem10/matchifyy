import type { RoleName } from '@/api/types';

export const roleLabels: Record<RoleName, string> = {
  player: 'Player',
  team_captain: 'Team Captain',
  ground_owner: 'Ground Owner',
  facility_staff: 'Facility Staff',
  admin: 'Admin',
};

export const roleDescriptions: Record<RoleName, string> = {
  player: 'Book courts, join matches, track your games',
  team_captain: 'Manage your team and organise matches',
  ground_owner: 'Run your facilities, slots and bookings',
  facility_staff: 'Front desk: today’s schedule, bookings and check-ins',
  admin: 'Platform-wide management and reports',
};

export const isPlayer = (role: RoleName) => role === 'player' || role === 'team_captain';
/** Only owners add and edit facilities, courts, slots and prices. */
export const ownsVenues = (role: RoleName) => role === 'ground_owner';
export const worksFacility = (role: RoleName) => role === 'ground_owner' || role === 'facility_staff';
export const isAdmin = (role: RoleName) => role === 'admin';
/** Analytics: owners for their own venues, admins for the whole platform. */
export const seesAnalytics = (role: RoleName) => role === 'ground_owner' || role === 'admin';

/** The bottom tabs each role sees, matching the website's navigation. */
export type TabName = 'index' | 'discover' | 'matches' | 'venues' | 'schedule' | 'bookings' | 'approvals' | 'people' | 'profile';
export function tabsFor(role: RoleName): TabName[] {
  if (isPlayer(role)) return ['index', 'discover', 'matches', 'bookings', 'profile'];
  // Staff work the front desk only: no venue editing, no money (6.11.6).
  if (role === 'ground_owner') return ['index', 'venues', 'schedule', 'bookings', 'profile'];
  if (role === 'facility_staff') return ['index', 'schedule', 'bookings', 'profile'];
  if (role === 'admin') return ['index', 'approvals', 'bookings', 'people', 'profile'];
  return ['index', 'profile'];
}
