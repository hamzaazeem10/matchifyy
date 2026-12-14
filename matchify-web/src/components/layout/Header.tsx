import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Menu, Search } from 'lucide-react';
import { ProfileMenu } from '@/components/layout/ProfileMenu';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { SearchOverlay } from '@/components/layout/SearchOverlay';
import { useNotifications } from '@/hooks/useNotifications';

interface HeaderProps {
  onMenuClick: () => void;
}

export function Header({ onMenuClick }: HeaderProps) {
  const { unreadCount } = useNotifications();
  const [searching, setSearching] = useState(false);

  // Ctrl/Cmd+K opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((open) => !open);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header className="relative z-40 flex h-16 shrink-0 items-center gap-3 border-b border-border/70 header-skin px-4 lg:px-6">
      <button
        onClick={onMenuClick}
        className="flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:bg-surface-raised hover:text-text lg:hidden"
        aria-label="Open menu"
      >
        <Menu size={19} />
      </button>

      <button
        onClick={() => setSearching(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="flex h-10 items-center gap-2 rounded-full border border-border bg-surface px-3 text-sm text-text-faint shadow-[var(--card-shadow)] transition-colors hover:border-brand/50 hover:text-text md:w-full md:max-w-sm md:px-4"
      >
        <Search size={16} aria-hidden="true" />
        <span className="sr-only md:not-sr-only md:flex-1 md:text-left">Search…</span>
        <kbd aria-hidden="true" className="hidden rounded-full border border-border bg-surface-raised px-2 py-0.5 text-[10px] not-dark:border-brand/25 not-dark:bg-brand-soft not-dark:font-semibold not-dark:text-brand md:inline">Ctrl K</kbd>
      </button>

      <div className="ml-auto flex items-center gap-2">
        <ThemeToggle />
        <Link
          to="/notifications"
          className="relative flex h-9 w-9 items-center justify-center rounded-full text-text-muted hover:bg-surface-raised hover:text-text"
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        >
          <Bell size={18} />
          {unreadCount > 0 && (
            <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-on-brand">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </Link>
        <ProfileMenu />
      </div>
      {searching && <SearchOverlay onClose={() => setSearching(false)} />}
    </header>
  );
}
