import type { RoleName } from '@/types';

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

export const demoRoleOrder: RoleName[] = ['player', 'team_captain', 'ground_owner', 'facility_staff', 'admin'];

/** Owners and their front-desk staff both work a facility's schedule and bookings. */
export const worksFacility = (role?: RoleName) => role === 'ground_owner' || role === 'facility_staff';
