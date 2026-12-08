/** Role names used by the web app. The database stores display names like "Ground Owner". */
export type RoleName = 'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin';

/** "Ground Owner", "ground_owner" and "groundowner" all map to ground_owner. */
export function toRoleName(dbName: string): RoleName | null {
  const key = dbName.toLowerCase().replace(/[\s_-]+/g, '');
  switch (key) {
    case 'player':
      return 'player';
    case 'teamcaptain':
    case 'captain':
      return 'team_captain';
    case 'groundowner':
    case 'owner':
      return 'ground_owner';
    case 'facilitystaff':
    case 'staff':
      return 'facility_staff';
    case 'admin':
    case 'administrator':
      return 'admin';
    default:
      return null;
  }
}

/** Key used to find the database row for a role, matching toRoleName's normalisation. */
export function roleKey(role: RoleName): string {
  return role.replace(/_/g, '');
}

const PRIORITY: RoleName[] = ['admin', 'ground_owner', 'facility_staff', 'team_captain', 'player'];

/**
 * A user can hold several roles in user_roles; the web app works with one.
 * The most privileged one decides which area of the app they see.
 */
export function primaryRole(names: string[]): RoleName {
  const roles = new Set(names.map(toRoleName).filter((r): r is RoleName => r !== null));
  return PRIORITY.find((r) => roles.has(r)) ?? 'player';
}

/** Database roles granted when someone registers as `role`. A captain is also a player. */
export function rolesForRegistration(role: Exclude<RoleName, 'admin' | 'facility_staff'>): RoleName[] {
  return role === 'team_captain' ? ['team_captain', 'player'] : [role];
}
