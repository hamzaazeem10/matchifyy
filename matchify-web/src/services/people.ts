import { notificationService } from './notificationService';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { mockCredentials } from '@/data/mockCredentials';
import type { AuthUser, NotificationCategory } from '@/types';

/** Display name for a user id: someone signed up in this session, or one of the seeded background players. */
export function nameFor(playerId: string): string {
  return mockCredentials.findById(playerId)?.user.full_name ?? PLAYER_POOL.find((n) => playerIdFor(n) === playerId) ?? 'Player';
}

/** Tells a person, but only if they're someone using the app in this session (not a seeded background player). */
export function notifyUser(userId: string, category: NotificationCategory, title: string, message: string, actionPath: string): void {
  const entry = mockCredentials.findById(userId);
  if (entry) notificationService.push(entry.user.role, { category, title, message, actionPath });
}

export interface DirectoryEntry {
  playerId: string;
  name: string;
}

/** Everyone who can be on a team: the seeded players plus anyone who has signed up as a player or captain. */
export function playerDirectory(): DirectoryEntry[] {
  const known = new Map<string, DirectoryEntry>();
  PLAYER_POOL.forEach((name) => known.set(playerIdFor(name), { playerId: playerIdFor(name), name }));
  mockCredentials.all().forEach((u: AuthUser) => {
    if (u.role === 'player' || u.role === 'team_captain') known.set(u.id, { playerId: u.id, name: u.full_name });
  });
  return [...known.values()];
}
