import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, LogOut, Settings, User } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { authService } from '@/services/authService';
import { LogoutDialog } from '@/components/auth/LogoutDialog';
import { Avatar } from '@/components/ui/Avatar';
import { demoRoleOrder, roleLabels } from '@/utils/roles';
import type { RoleName } from '@/types';

const ITEM = '[role^="menuitem"]';
const itemBase =
  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 sm:py-2';
const itemClass = `${itemBase} text-text hover:bg-surface-hover focus-visible:bg-surface-hover`;

/**
 * The account menu in the app header. Follows the WAI-ARIA menu button pattern: Enter, Space or Arrow Down opens it on
 * the first item (Arrow Up on the last), arrows/Home/End move between items, Escape closes it and returns focus to the
 * button, Tab or a click anywhere else closes it, and it closes on navigation.
 */
export function ProfileMenu() {
  const { user, loginAsDemo } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Which item gets focus when the menu opens: 'first', 'last', or none (a mouse click leaves focus on the button).
  const focusOnOpen = useRef<'first' | 'last' | null>(null);

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Close on a click or tap outside, and on Escape from anywhere on the page.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(containerRef.current?.contains(document.activeElement) ?? false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  // Move focus into the menu when it was opened from the keyboard.
  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    const list = items();
    (focusOnOpen.current === 'last' ? list[list.length - 1] : list[0])?.focus();
    focusOnOpen.current = null;
  }, [open]);

  // A new page closes the menu (e.g. browser back while it's open).
  const [path, setPath] = useState(location.pathname);
  if (path !== location.pathname) {
    setPath(location.pathname);
    setOpen(false);
  }

  if (!user) return null;

  async function switchRole(role: RoleName) {
    close();
    if (role === user?.role) return;
    await loginAsDemo(role);
    toast({ title: `Switched to ${roleLabels[role]} demo`, tone: 'info' });
    navigate('/dashboard');
  }

  function handleLogout() {
    close();
    setConfirmingLogout(true);
  }

  function onTriggerKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusOnOpen.current = e.key === 'ArrowUp' ? 'last' : 'first';
      if (open) {
        const list = items();
        (e.key === 'ArrowUp' ? list[list.length - 1] : list[0])?.focus();
        focusOnOpen.current = null;
      } else setOpen(true);
    }
  }

  function onMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = list[(index + 1) % list.length];
    else if (e.key === 'ArrowUp') next = list[(index - 1 + list.length) % list.length];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list[list.length - 1];
    else if (e.key === 'Tab') {
      close();
      return;
    }
    if (next) {
      e.preventDefault();
      next.focus();
    }
  }

  const roleLabel = roleLabels[user.role];

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          // Enter/Space fire a click with detail 0: open on the first item, like a native menu.
          if (!open && e.detail === 0) focusOnOpen.current = 'first';
          setOpen((o) => !o);
        }}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account menu: ${user.full_name}, ${roleLabel}`}
        className={[
          'flex max-w-[15rem] items-center gap-2.5 rounded-full py-1 pl-1 pr-1 outline-none transition-colors hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-brand/50 sm:rounded-xl sm:pr-2.5',
          open ? 'bg-surface-raised' : '',
        ].join(' ')}
      >
        <Avatar name={user.full_name} src={user.avatar_url} size="xs" />
        <span aria-hidden="true" className="hidden min-w-0 text-left leading-tight sm:block">
          <span className="block truncate text-sm text-text">{user.full_name}</span>
          <span className="block truncate text-xs text-text-faint">{roleLabel}</span>
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={['hidden shrink-0 text-text-faint transition-transform sm:block', open ? 'rotate-180' : ''].join(' ')}
        />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKeyDown}
          className="animate-menu-in absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-5rem)] w-[min(17rem,calc(100vw-1.5rem))] origin-top-right overflow-y-auto overscroll-contain rounded-2xl border border-border bg-surface p-1.5 shadow-2xl"
        >
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <Avatar name={user.full_name} src={user.avatar_url} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text">{user.full_name}</p>
              <p className="truncate text-xs text-text-faint">{user.email}</p>
              <span className="mt-1 inline-block rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                {roleLabel}
              </span>
            </div>
          </div>
          <div role="separator" className="my-1 h-px bg-border" />

          {(user.role === 'player' || user.role === 'team_captain') && (
            <Link to={`/players/${user.id}`} role="menuitem" tabIndex={-1} onClick={() => close()} className={itemClass}>
              <User size={15} aria-hidden="true" className="text-text-muted" /> My profile
            </Link>
          )}
          <Link to="/settings" role="menuitem" tabIndex={-1} onClick={() => close()} className={itemClass}>
            <Settings size={15} aria-hidden="true" className="text-text-muted" /> Settings
          </Link>

          {/* Demo accounts only: with real sign-in, a role comes from the account and can't be switched here. */}
          {authService.isDemoMode() && (
            <div role="group" aria-labelledby={`${menuId}-demo`}>
              <div role="separator" className="my-1 h-px bg-border" />
              <p id={`${menuId}-demo`} className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-faint">
                Demo mode · switch role
              </p>
              {demoRoleOrder.map((role) => (
                <button
                  key={role}
                  type="button"
                  role="menuitemradio"
                  tabIndex={-1}
                  aria-checked={role === user.role}
                  onClick={() => switchRole(role)}
                  className={[itemClass, 'justify-between', role === user.role ? 'font-medium' : ''].join(' ')}
                >
                  {roleLabels[role]}
                  {role === user.role && <Check size={15} aria-hidden="true" className="text-brand" />}
                </button>
              ))}
            </div>
          )}
          <div role="separator" className="my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={handleLogout}
            className={`${itemBase} text-danger hover:bg-danger-soft focus-visible:bg-danger-soft`}
          >
            <LogOut size={15} aria-hidden="true" /> Log out
          </button>
        </div>
      )}
      <LogoutDialog
        open={confirmingLogout}
        onClose={() => {
          setConfirmingLogout(false);
          triggerRef.current?.focus();
        }}
      />
    </div>
  );
}
