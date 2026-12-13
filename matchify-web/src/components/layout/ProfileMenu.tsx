import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, LogOut, Settings, User } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { authService } from '@/services/authService';
import { LogoutDialog } from '@/components/auth/LogoutDialog';
import { getInitials } from '@/utils/formatters';
import { demoRoleOrder, roleLabels } from '@/utils/roles';
import type { RoleName } from '@/types';

export function ProfileMenu() {
  const { user, loginAsDemo } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  async function switchRole(role: RoleName) {
    setOpen(false);
    if (role === user?.role) return;
    await loginAsDemo(role);
    toast({ title: `Switched to ${roleLabels[role]} demo`, tone: 'info' });
    navigate('/dashboard');
  }

  function handleLogout() {
    setOpen(false);
    setConfirmingLogout(true);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2.5 rounded-lg py-1.5 pl-1.5 pr-2.5 transition-colors hover:bg-surface-raised"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface-raised text-xs font-semibold text-text">
          {getInitials(user.full_name)}
        </span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block text-sm text-text">{user.full_name}</span>
          <span className="block text-xs text-text-faint">{roleLabels[user.role]}</span>
        </span>
        <ChevronDown size={15} className="hidden text-text-faint sm:block" />
      </button>

      {open && (
        <div
          role="menu"
          className="animate-fade-up absolute right-0 z-30 mt-1.5 w-64 overflow-hidden rounded-xl border border-border bg-surface-raised p-1.5 shadow-2xl"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium text-text">{user.full_name}</p>
            <p className="truncate text-xs text-text-faint">{user.email}</p>
          </div>
          <div className="my-1 h-px bg-border" />

          {(user.role === 'player' || user.role === 'team_captain') && (
            <Link to={`/players/${user.id}`} role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-text hover:bg-surface-hover">
              <User size={15} /> My profile
            </Link>
          )}
          <Link
            to="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-text hover:bg-surface-hover"
          >
            <Settings size={15} /> Settings
          </Link>

          {/* Demo accounts only: with real sign-in, a role comes from the account and can't be switched here. */}
          {authService.isDemoMode() && (
            <>
          <div className="my-1 h-px bg-border" />
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-faint">
            Demo mode · switch role
          </p>
          {demoRoleOrder.map((role) => (
            <button
              key={role}
              role="menuitemradio"
              aria-checked={role === user.role}
              onClick={() => switchRole(role)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm text-text hover:bg-surface-hover"
            >
              {roleLabels[role]}
              {role === user.role && <Check size={15} className="text-brand" />}
            </button>
          ))}

            </>
          )}
          <div className="my-1 h-px bg-border" />
          <button
            role="menuitem"
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-danger hover:bg-danger-soft"
          >
            <LogOut size={15} /> Log out
          </button>
        </div>
      )}
      <LogoutDialog open={confirmingLogout} onClose={() => setConfirmingLogout(false)} />
    </div>
  );
}
