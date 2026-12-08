export type NotificationCategory =
  | 'booking'
  | 'payment'
  | 'match'
  | 'tournament'
  | 'join_request'
  | 'suggestion'
  | 'system';

export interface UserNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  createdAt: string; // ISO timestamp
  read: boolean;
  /** Where clicking the notification should take the user, if anywhere. */
  actionPath?: string;
}
