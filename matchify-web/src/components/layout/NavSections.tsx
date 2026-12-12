import { NavLink } from 'react-router-dom';
import type { NavSection } from '@/utils/navigation';

interface NavSectionsProps {
  sections: NavSection[];
  collapsed?: boolean;
  onNavigate?: () => void;
}

export function NavSections({ sections, collapsed = false, onNavigate }: NavSectionsProps) {
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section, index) => (
        <div key={section.title ?? `section-${index}`} className="flex flex-col gap-0.5">
          {section.title &&
            (collapsed ? (
              <div className="mx-3 my-1 h-px bg-sidebar-border" aria-hidden="true" />
            ) : (
              <p className="px-3 pb-1 font-display text-[11.5px] font-semibold uppercase tracking-[0.16em] text-sidebar-muted">
                {section.title}
              </p>
            ))}
          {section.items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                aria-label={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  [
                    'group flex h-10 items-center rounded-full text-sm transition-colors',
                    collapsed ? 'justify-center px-0' : 'gap-3 px-3',
                    isActive
                      ? 'bg-sidebar-active font-semibold text-sidebar-active-text shadow-[inset_0_0_0_1px_var(--color-sidebar-border)] dark:shadow-none'
                      : 'font-medium text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-logo dark:font-normal',
                  ].join(' ')
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={isActive ? 'text-sidebar-active-icon' : 'text-sidebar-icon group-hover:text-sidebar-text'}
                      size={17}
                      strokeWidth={1.9}
                    />
                    {!collapsed && item.label}
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      ))}
    </div>
  );
}
