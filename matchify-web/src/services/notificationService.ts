import { api, isLive, mockDelay, readEventStream } from './api';
import { notificationsByRole } from '@/data/notificationsData';
import type { UserNotification, RoleName } from '@/types';

// Per-role in-memory store so read-state survives navigation within a session.
const store: Partial<Record<RoleName, UserNotification[]>> = {};

function listFor(role: RoleName): UserNotification[] {
  if (!store[role]) store[role] = notificationsByRole[role].map((n) => ({ ...n }));
  return store[role] as UserNotification[];
}

/** Live when VITE_LIVE_MODULES includes 'people' (or 'all'). */
const notificationsMock = () => !isLive('people');

export const notificationService = {
  /**
   * Calls onChange whenever this user's notifications change on the server (a new one arrives, or one is read
   * in another tab), over a live stream that reconnects by itself. Returns a function that stops it.
   * Demo mode has nothing to listen to, so it returns a no-op.
   */
  subscribe(onChange: () => void): () => void {
    if (notificationsMock()) return () => undefined;
    const controller = new AbortController();
    let delay = 5_000;
    const loop = async () => {
      while (!controller.signal.aborted) {
        try {
          await readEventStream('/notifications/stream', (event) => {
            delay = 5_000;
            if (event === 'notification') onChange();
          }, controller.signal);
        } catch {
          // offline, server restarting, or signed out: try again later
        }
        if (controller.signal.aborted) return;
        onChange(); // catch up on anything missed while disconnected
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 60_000);
      }
    };
    void loop();
    return () => controller.abort();
  },

  /** Mock-only: raises a notification, as the backend does when a booking event happens (see `create_notification`). */
  push(role: RoleName, input: Omit<UserNotification, 'id' | 'createdAt' | 'read'>): void {
    listFor(role).unshift({ ...input, id: `ntf_${Math.random().toString(36).slice(2, 9)}`, createdAt: new Date().toISOString(), read: false });
  },

  async getAll(role: RoleName): Promise<UserNotification[]> {
    if (notificationsMock()) {
      return mockDelay(
        [...listFor(role)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        450
      );
    }
    return api.get<UserNotification[]>('/notifications');
  },

  async markAsRead(role: RoleName, id: string): Promise<{ success: true }> {
    if (notificationsMock()) {
      listFor(role).forEach((n) => {
        if (n.id === id) n.read = true;
      });
      return mockDelay({ success: true }, 150);
    }
    return api.patch(`/notifications/${id}/read`, {});
  },

  async markAllAsRead(role: RoleName): Promise<{ success: true }> {
    if (notificationsMock()) {
      listFor(role).forEach((n) => {
        n.read = true;
      });
      return mockDelay({ success: true }, 250);
    }
    return api.patch('/notifications/read-all', {});
  },
};
