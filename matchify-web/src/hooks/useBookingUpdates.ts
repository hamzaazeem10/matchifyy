import { useContext } from 'react';
import { NotificationsContext } from '@/context/notificationsContext';

/**
 * Changes whenever a new notification arrives for this user. Every booking status change (confirmed, rejected,
 * cancelled, checked in, completed) notifies the other side, and notifications arrive over a live stream, so pages
 * that show bookings reload on it and both the player and the venue see the change without refreshing.
 * Outside the notifications provider (some tests) it never changes.
 */
export function useBookingUpdates(): string {
  const ctx = useContext(NotificationsContext);
  return ctx?.notifications[0]?.id ?? '';
}
