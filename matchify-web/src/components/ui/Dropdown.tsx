import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { MoreVertical } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface DropdownMenuItem {
  id: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  danger?: boolean;
  divider?: boolean; // renders a separator above this item
}

interface DropdownProps {
  items: DropdownMenuItem[];
  align?: 'left' | 'right';
  /** Accessible name of the "⋮" button, e.g. "Actions for Court 1". */
  label?: string;
  /** 'image': a light button for sitting on a photo (facility cards and banners). */
  tone?: 'default' | 'image';
}

/**
 * The "⋮" actions menu on cards and rows. Menu button pattern: Enter/Space/Arrow Down open it on the first item, arrows,
 * Home and End move, Escape closes it and returns focus to the button, Tab or a click elsewhere closes it.
 */
export function Dropdown({ items, align = 'right', label = 'Open actions menu', tone = 'default' }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const menuId = useId();

  const menuItems = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      const hadFocus = containerRef.current?.contains(document.activeElement);
      setOpen(false);
      if (hadFocus) triggerRef.current?.focus();
    }

    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    if (focusFirst.current) {
      menuItems()[0]?.focus();
      focusFirst.current = false;
    }
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  function onMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const list = menuItems();
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = list[(index + 1) % list.length];
    else if (e.key === 'ArrowUp') next = list[(index - 1 + list.length) % list.length];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list[list.length - 1];
    else if (e.key === 'Tab') setOpen(false);
    if (next) {
      e.preventDefault();
      next.focus();
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          if (!open && e.detail === 0) focusFirst.current = true;
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            focusFirst.current = true;
            setOpen(true);
          }
        }}
        className={[
          'flex items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-brand/50',
          tone === 'image'
            ? ['h-9 w-9 bg-black/45 text-white ring-1 ring-white/35 backdrop-blur-sm hover:bg-white hover:text-[#0b0d07]', open ? 'bg-white text-[#0b0d07]' : ''].join(' ')
            : ['h-8 w-8 text-text-muted hover:bg-surface-hover hover:text-text', open ? 'bg-surface-hover text-text' : ''].join(' '),
        ].join(' ')}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <MoreVertical size={16} aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className={[
            'animate-menu-in absolute top-full z-30 mt-1.5 w-52 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-surface p-1.5 shadow-2xl',
            align === 'right' ? 'right-0 origin-top-right' : 'left-0 origin-top-left',
          ].join(' ')}
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.id} role="none">
                {item.divider && <div role="separator" className="my-1.5 h-px bg-border" />}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                  className={[
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40',
                    item.danger
                      ? 'text-danger hover:bg-danger-soft focus-visible:bg-danger-soft'
                      : 'text-text hover:bg-surface-hover focus-visible:bg-surface-hover',
                  ].join(' ')}
                >
                  <Icon size={15} strokeWidth={1.9} aria-hidden="true" />
                  {item.label}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
