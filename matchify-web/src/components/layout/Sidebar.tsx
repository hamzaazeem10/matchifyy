import { Link } from 'react-router-dom';
import { Logo } from '@/components/ui/Logo';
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
        'sidebar-skin hidden shrink-0 flex-col border-r border-sidebar-border transition-[width] duration-200 lg:flex',
        collapsed ? 'lg:w-[72px]' : 'lg:w-64',
      ].join(' ')}
    >
      <Link
        to="/dashboard"
        className={['flex h-16 items-center gap-2.5', collapsed ? 'justify-center' : 'px-5'].join(' ')}
        aria-label={collapsed ? 'Matchify dashboard' : undefined}
      >
        <Logo compact={collapsed} size={collapsed ? 32 : 30} onSidebar />
        {!collapsed && <span className="sr-only"> dashboard</span>}
      </Link>

      <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
        <NavSections sections={getNavSections(user.role)} collapsed={collapsed} />
      </nav>

      <div className="flex items-center justify-between border-t border-sidebar-border px-3 py-3">
        {!collapsed && (
          <p className="pl-2 text-xs font-medium text-sidebar-muted dark:font-normal">{roleLabels[user.role]} workspace</p>
        )}
        <button
          onClick={onToggle}
          className={[
            'flex h-8 w-8 items-center justify-center rounded-lg text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-logo',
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
