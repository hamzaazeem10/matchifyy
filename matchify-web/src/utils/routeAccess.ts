import type { RoleName } from '@/types';

/*
 * Who can open which page, by the first part of its path, as routes/AppRoutes.tsx sets it up (a test reads that file
 * and fails if a page is added there without a rule here). Used by the assistant's buttons: a link the person can't
 * open is not shown (it would only lead to "Unauthorized"), and a visitor's link to a page that needs an account says
 * so. The pages themselves stay protected by AppRoutes, and the API checks every request.
 */
const PUBLIC = 'public' as const;
const SIGNED_IN = 'signed-in' as const;
type Rule = typeof PUBLIC | typeof SIGNED_IN | RoleName[];

const PLAYERS: RoleName[] = ['player', 'team_captain'];
export const ROUTE_RULES: Record<string, Rule> = {
  '': PUBLIC,
  login: PUBLIC,
  register: PUBLIC,
  'forgot-password': PUBLIC,
  'reset-password': PUBLIC,
  'verify-email': PUBLIC,
  dashboard: SIGNED_IN,
  notifications: SIGNED_IN,
  settings: SIGNED_IN,
  players: SIGNED_IN,
  support: SIGNED_IN,
  'how-ai-works': SIGNED_IN,
  tournaments: [...PLAYERS, 'ground_owner'],
  wallet: [...PLAYERS, 'ground_owner'],
  // Venues are public and read-only (booking is /book, players only).
  discover: PUBLIC,
  // Places found on public map data: read-only, nothing to book.
  explore: PUBLIC,
  book: PLAYERS,
  matches: PLAYERS,
  teams: PLAYERS,
  'my-bookings': PLAYERS,
  rivals: PLAYERS,
  events: PLAYERS,
  history: PLAYERS,
  recommendations: PLAYERS,
  admin: ['admin'],
  facilities: ['ground_owner'],
  courts: ['ground_owner'],
  slots: ['ground_owner'],
  payments: ['ground_owner'],
  pricing: ['ground_owner'],
  staff: ['ground_owner'],
  adverts: ['ground_owner'],
  schedule: ['ground_owner', 'facility_staff'],
  bookings: ['ground_owner', 'facility_staff'],
  analytics: ['ground_owner', 'admin'],
  reports: ['ground_owner', 'admin'],
};

export type RouteAccess = 'open' | 'sign-in' | 'no-access';

/** Whether someone with this role (null: a visitor) can open an in-app path such as "/discover/12?date=2026-12-12". */
export function routeAccess(path: string, role: RoleName | null): RouteAccess {
  // Only paths inside this app: never "//other.site" or "https://…".
  if (!path.startsWith('/') || path.startsWith('//')) return 'no-access';
  const segment = path.split(/[?#]/)[0]!.split('/')[1] ?? '';
  const rule = ROUTE_RULES[segment] ?? SIGNED_IN; // anything else in the app needs an account
  if (rule === PUBLIC) return 'open';
  if (!role) return 'sign-in';
  if (rule === SIGNED_IN) return 'open';
  return rule.includes(role) ? 'open' : 'no-access';
}
