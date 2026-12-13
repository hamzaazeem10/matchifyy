import type { RoleName } from '@/api/types';
import { isAdmin, isPlayer, ownsVenues, seesAnalytics, worksFacility } from './roles';

/**
 * Where a link in a notification leads in the app. Notifications carry the website's paths; pages the app doesn't have
 * yet open the notification list. Only these exact shapes are followed, whatever a push message contains.
 */
export function appPath(webPath: unknown, role: RoleName): string {
  const path = typeof webPath === 'string' ? webPath.split(/[?#]/)[0]! : '';
  const id = (prefix: string) => new RegExp(`^/${prefix}/(\\d+)$`).exec(path)?.[1];

  if (path === '/my-bookings' && isPlayer(role)) return '/bookings';
  if (path === '/bookings' && (worksFacility(role) || isAdmin(role))) return '/bookings';
  const booking = id('bookings');
  if (booking && (worksFacility(role) || isAdmin(role))) return `/booking/${booking}`;
  const match = id('matches');
  if (match && isPlayer(role)) return `/match/${match}`;
  if (path === '/matches' && isPlayer(role)) return '/matches';
  const facility = id('discover');
  if (facility) return `/facility/${facility}`;
  if (path === '/discover' && isPlayer(role)) return '/discover';
  if (path === '/wallet' && (isPlayer(role) || role === 'ground_owner')) return '/wallet';
  if ((path === '/facilities' || path === '/courts') && ownsVenues(role)) return '/venues';
  const venue = id('facilities');
  if (venue && ownsVenues(role)) return `/venue/${venue}`;
  if (path === '/payments' && ownsVenues(role)) return '/payments';
  if (path === '/schedule' && worksFacility(role)) return '/schedule';
  const tournament = id('tournaments');
  if (tournament && (isPlayer(role) || ownsVenues(role))) return `/tournament/${tournament}`;
  if (path === '/tournaments' && (isPlayer(role) || ownsVenues(role))) return '/tournaments';
  const team = id('teams');
  if (team && isPlayer(role)) return `/team/${team}`;
  if (path === '/teams' && isPlayer(role)) return '/teams';
  const playerProfile = id('players');
  if (playerProfile && isPlayer(role)) return `/player/${playerProfile}`;
  if (path === '/analytics' && seesAnalytics(role)) return '/insights';
  if (path === '/admin/facilities' && isAdmin(role)) return '/approvals';
  if (path === '/admin/users' && isAdmin(role)) return '/people';
  if (path === '/admin/reviews' && isAdmin(role)) return '/moderation';
  if (path === '/dashboard') return '/';
  return '/notifications';
}
