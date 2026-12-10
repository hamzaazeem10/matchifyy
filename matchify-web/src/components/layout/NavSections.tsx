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
              <div className="mx-3 my-1 h-px bg-border" aria-hidden="true" />
            ) : (
              <p className="px-3 pb-1 font-display text-[11.5px] font-semibold uppercase tracking-[0.16em] text-text-faint">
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
                      ? 'bg-text font-semibold text-surface'
                      : 'text-text-muted hover:bg-surface-raised hover:text-text',
                  ].join(' ')
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={isActive ? 'text-brand' : 'text-text-faint group-hover:text-text-muted'}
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
