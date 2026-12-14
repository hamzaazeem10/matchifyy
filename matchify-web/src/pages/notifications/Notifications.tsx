import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CalendarCheck, CheckCheck, Info, Sparkles, Trophy, UserPlus, Users, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { useNotifications } from '@/hooks/useNotifications';
import { useToast } from '@/hooks/useToast';
import { formatRelativeTime } from '@/utils/formatters';
import type { NotificationCategory } from '@/types';

type Filter = 'all' | 'unread' | NotificationCategory;

const categoryConfig: Record<NotificationCategory, { label: string; icon: LucideIcon; tone: string }> = {
  booking: { label: 'Bookings', icon: CalendarCheck, tone: 'bg-info-soft text-info' },
  payment: { label: 'Payments', icon: Wallet, tone: 'bg-brand-soft text-brand' },
  match: { label: 'Matches', icon: Users, tone: 'bg-warning-soft text-warning' },
  tournament: { label: 'Tournaments', icon: Trophy, tone: 'bg-warning-soft text-warning' },
  join_request: { label: 'Join requests', icon: UserPlus, tone: 'bg-info-soft text-info' },
  suggestion: { label: 'Suggestions', icon: Sparkles, tone: 'bg-brand-soft text-brand' },
  system: { label: 'System', icon: Info, tone: 'bg-surface-raised text-text-muted' },
};

export function Notifications() {
  const navigate = useNavigate();
  const toast = useToast();
  const { notifications, loading, unreadCount, markAsRead, markAllAsRead } = useNotifications();
  const [filter, setFilter] = useState<Filter>('all');

  const presentCategories = (Object.keys(categoryConfig) as NotificationCategory[]).filter((c) =>
    notifications.some((n) => n.category === c)
  );

  const visible = notifications.filter((n) => {
    if (filter === 'all') return true;
    if (filter === 'unread') return !n.read;
    return n.category === filter;
  });

  async function handleMarkAll() {
    try {
      await markAllAsRead();
      toast({ title: 'All notifications marked as read', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t mark them as read', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function handleOpen(id: string, actionPath?: string) {
    // Opening the linked page matters more than the read mark: go there even if marking fails.
    await markAsRead(id).catch(() => undefined);
    if (actionPath) navigate(actionPath);
  }

  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'unread', label: `Unread${unreadCount ? ` (${unreadCount})` : ''}` },
    ...presentCategories.map((c) => ({ key: c as Filter, label: categoryConfig[c].label })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="mt-1 text-sm text-text-muted">
            {loading ? 'Loading your updates…' : unreadCount > 0 ? `${unreadCount} unread` : 'You\u2019re all caught up.'}
          </p>
        </div>
        <Button
          variant="secondary"
          icon={<CheckCheck size={16} />}
          onClick={handleMarkAll}
          disabled={loading || unreadCount === 0}
        >
          Mark all as read
        </Button>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter notifications">
        {filters.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={[
              'rounded-full border px-3.5 py-1.5 text-sm transition-colors',
              filter === f.key
                ? 'border-brand/30 bg-brand-soft font-medium text-brand'
                : 'border-border bg-surface text-text-muted hover:text-text',
            ].join(' ')}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading notifications">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications here'}
          description={
            filter === 'all'
              ? 'Booking, payment and match updates will appear here.'
              : 'Try a different filter to see other notifications.'
          }
          action={
            filter !== 'all' ? (
              <Button variant="secondary" onClick={() => setFilter('all')}>
                Show all
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col gap-2.5">
          {visible.map((n) => {
            const { icon: Icon, tone, label } = categoryConfig[n.category];
            return (
              <li key={n.id}>
                <button
                  onClick={() => handleOpen(n.id, n.actionPath)}
                  className={[
                    'flex w-full items-start gap-4 rounded-2xl border p-4 text-left transition-colors hover:bg-surface-hover',
                    n.read ? 'border-border bg-surface' : 'border-brand/20 bg-surface-raised',
                  ].join(' ')}
                >
                  <span className={['flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tone].join(' ')}>
                    <Icon size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={['text-sm', n.read ? 'text-text-muted' : 'font-semibold text-text'].join(' ')}>
                        {n.title}
                      </span>
                      {!n.read && (
                        <>
                          <span className="h-2 w-2 rounded-full bg-brand" aria-hidden="true" />
                          <span className="sr-only">Unread</span>
                        </>
                      )}
                    </span>
                    <span className="mt-0.5 block text-sm text-text-muted">{n.message}</span>
                    <span className="mt-1.5 block text-xs text-text-faint">
                      {label} · {formatRelativeTime(n.createdAt)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
