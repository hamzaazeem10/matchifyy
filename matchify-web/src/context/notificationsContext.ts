import { createContext } from 'react';
import type { UserNotification } from '@/types';

export interface NotificationsContextValue {
  notifications: UserNotification[];
  loading: boolean;
  unreadCount: number;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

export const NotificationsContext = createContext<NotificationsContextValue | null>(null);
