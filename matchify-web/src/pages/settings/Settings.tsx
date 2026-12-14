import { useCallback, useEffect, useState } from 'react';
import { Navigate, useMatch, useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { AccountSection } from '@/components/settings/AccountSection';
import { BookingSection } from '@/components/settings/BookingSection';
import { PaymentDetailsSection } from '@/components/settings/PaymentDetailsSection';
import { NotificationsSection } from '@/components/settings/NotificationsSection';
import { ProfileSection } from '@/components/settings/ProfileSection';
import { SecuritySection } from '@/components/settings/SecuritySection';
import { SportsSection } from '@/components/settings/SportsSection';
import { useAuth } from '@/hooks/useAuth';
import { sectionLabels, sectionsForRole } from '@/utils/settings';
import type { SettingsSection } from '@/types';

export function Settings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const requested = useMatch('/settings/:section')?.params.section;

  // Unsaved-changes tracking is scoped to the section it came from, so it can never leak across sections.
  const [dirtyState, setDirtyState] = useState<{ section: string; dirty: boolean }>({ section: '', dirty: false });
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(null);

  const allowed = user ? sectionsForRole(user.role) : [];
  const section = allowed.find((s) => s === requested);
  const dirty = !!section && dirtyState.section === section && dirtyState.dirty;

  const sectionKey = requested ?? '';
  const onDirtyChange = useCallback((value: boolean) => setDirtyState({ section: sectionKey, dirty: value }), [sectionKey]);

  // Warn before a full page reload / tab close while something is unsaved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!user) return null;
  if (!section) return <Navigate to="/settings/profile" replace />;

  function go(next: SettingsSection) {
    setDirtyState({ section: '', dirty: false });
    navigate(`/settings/${next}`);
  }

  function requestSection(next: SettingsSection) {
    if (next === section) return;
    if (dirty) setPendingSection(next);
    else go(next);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="mt-1 text-sm text-text-muted">Manage your profile, security and preferences.</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="flex gap-1 relative overflow-x-auto lg:flex-col">
          {allowed.map((s) => (
            <button
              key={s}
              onClick={() => requestSection(s)}
              aria-current={s === section ? 'page' : undefined}
              className={[
                'shrink-0 rounded-lg px-3.5 py-2 text-left text-sm transition-colors',
                s === section ? 'bg-brand-soft font-medium text-brand' : 'text-text-muted hover:bg-surface-raised hover:text-text',
              ].join(' ')}
            >
              {sectionLabels[s]}
            </button>
          ))}
        </nav>

        <div className="min-w-0 max-w-2xl">
          {section === 'profile' && <ProfileSection onDirtyChange={onDirtyChange} />}
          {section === 'account' && <AccountSection />}
          {section === 'sports' && <SportsSection onDirtyChange={onDirtyChange} />}
          {section === 'security' && <SecuritySection onDirtyChange={onDirtyChange} />}
          {section === 'notifications' && <NotificationsSection onDirtyChange={onDirtyChange} />}
          {section === 'booking' && <BookingSection onDirtyChange={onDirtyChange} />}
          {section === 'payments' && <PaymentDetailsSection onDirtyChange={onDirtyChange} />}
        </div>
      </div>

      <ConfirmDialog
        open={!!pendingSection}
        title="Discard unsaved changes?"
        description="You’ve changed something in this section but haven’t saved it. If you leave now, those changes will be lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        danger
        onClose={() => setPendingSection(null)}
        onConfirm={() => {
          if (pendingSection) go(pendingSection);
        }}
      />
    </div>
  );
}
