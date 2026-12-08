import { Link } from 'react-router-dom';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { NavSections } from '@/components/layout/NavSections';
import { useAuth } from '@/hooks/useAuth';
import { getNavSections } from '@/utils/navigation';
import { roleLabels } from '@/utils/roles';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <aside
      aria-label="Sidebar"
      className={[
        'hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 lg:flex',
        collapsed ? 'lg:w-[72px]' : 'lg:w-64',
      ].join(' ')}
    >
      <Link
        to="/dashboard"
        className={['flex h-16 items-center gap-2.5', collapsed ? 'justify-center' : 'px-5'].join(' ')}
        aria-label={collapsed ? 'Matchify dashboard' : undefined}
      >
        <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-[13px] font-bold text-ink">
          M
        </span>
        {!collapsed && (
          <span className="font-display text-[15px] font-bold tracking-tight text-text">
            Matchify<span className="sr-only"> dashboard</span>
          </span>
        )}
      </Link>

      <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
        <NavSections sections={getNavSections(user.role)} collapsed={collapsed} />
      </nav>

      <div className="flex items-center justify-between border-t border-border px-3 py-3">
        {!collapsed && (
          <p className="pl-2 text-xs text-text-faint">{roleLabels[user.role]} workspace</p>
        )}
        <button
          onClick={onToggle}
          className={[
            'flex h-8 w-8 items-center justify-center rounded-lg text-text-faint hover:bg-surface-raised hover:text-text',
            collapsed ? 'mx-auto' : '',
          ].join(' ')}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
      </div>
    </aside>
  );
}
