import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { NotificationsContext } from '@/context/notificationsContext';
import type { NotificationsContextValue } from '@/context/notificationsContext';
import { notificationService } from '@/services/notificationService';
import type { UserNotification, RoleName } from '@/types';

export function NotificationsProvider({ role, children }: { role: RoleName; children: ReactNode }) {
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [loadedRole, setLoadedRole] = useState<RoleName | null>(null);
  // Re-fetch on every page change so events raised elsewhere (a new booking, an owner's reply) appear without a reload.
  const { pathname } = useLocation();
  // With the backend connected, a live stream says when something changed, so new notifications appear at once.
  const [tick, setTick] = useState(0);
  useEffect(() => notificationService.subscribe(() => setTick((t) => t + 1)), [role]);

  useEffect(() => {
    let active = true;
    notificationService
      .getAll(role)
      .then((data) => {
        if (active) {
          setNotifications(data);
          setLoadedRole(role);
        }
      })
      .catch(() => undefined); // keep what is shown; the next page change or live event tries again
    return () => {
      active = false;
    };
  }, [role, pathname, tick]);

  const markAsRead = useCallback<NotificationsContextValue['markAsRead']>(
    async (id) => {
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      await notificationService.markAsRead(role, id);
    },
    [role]
  );

  const markAllAsRead = useCallback<NotificationsContextValue['markAllAsRead']>(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await notificationService.markAllAsRead(role);
  }, [role]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      // Derived: loading until the data for the *current* role has arrived.
      loading: loadedRole !== role,
      unreadCount: notifications.filter((n) => !n.read).length,
      markAsRead,
      markAllAsRead,
    }),
    [notifications, loadedRole, role, markAsRead, markAllAsRead]
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
