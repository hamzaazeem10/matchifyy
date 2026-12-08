import type { AuthUser, RoleName } from '@/types';

// DEMO MODE ONLY. These accounts exist so every role can be explored without
// a backend. Real authentication (Sibtain's API) replaces authService's mock
// branch; nothing here ships to production.
export const DEMO_PASSWORD = 'demo1234';

export const DEMO_ACCOUNTS: Record<RoleName, AuthUser> = {
  player: {
    id: 'usr_player_01',
    full_name: 'Ahmed Khan',
    email: 'player@matchify.app',
    role: 'player',
  },
  team_captain: {
    id: 'usr_captain_01',
    full_name: 'Usman Malik',
    email: 'captain@matchify.app',
    role: 'team_captain',
  },
  ground_owner: {
    id: 'usr_owner_01',
    full_name: 'Hamza Azeem',
    email: 'owner@matchify.app',
    role: 'ground_owner',
  },
  facility_staff: {
    id: 'usr_staff_01',
    full_name: 'Bilal Raza',
    email: 'staff@matchify.app',
    role: 'facility_staff',
  },
  admin: {
    id: 'usr_admin_01',
    full_name: 'Sibtain Khan',
    email: 'admin@matchify.app',
    role: 'admin',
  },
};
