import { useEffect, useRef } from 'react';
import { Logo } from '@/components/ui/Logo';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { X } from 'lucide-react';
import { NavSections } from '@/components/layout/NavSections';
import { useAuth } from '@/hooks/useAuth';
import { getNavSections } from '@/utils/navigation';
import { roleLabels } from '@/utils/roles';

interface MobileSidebarProps {
  open: boolean;
  onClose: () => void;
}

export function MobileSidebar({ open, onClose }: MobileSidebarProps) {
  const { user } = useAuth();
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, open && !!user);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !user) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <aside
        ref={panelRef}
        className="animate-fade-up absolute left-0 top-0 sidebar-skin flex h-full w-72 flex-col border-r border-sidebar-border"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
      >
        <div className="flex h-16 items-center justify-between px-5">
          <div className="flex items-center gap-2.5">
            <Logo size={28} onSidebar />
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-logo"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
          <NavSections sections={getNavSections(user.role)} onNavigate={onClose} />
        </nav>

        <div className="border-t border-sidebar-border px-5 py-4">
          <p className="text-xs font-medium text-sidebar-muted dark:font-normal">{roleLabels[user.role]} workspace</p>
        </div>
      </aside>
    </div>
  );
}
