import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { LogoutDialog } from '@/components/auth/LogoutDialog';
import { settingsService } from '@/services/settingsService';
import { roleLabels } from '@/utils/roles';
import type { AuthUser } from '@/types';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-right text-sm font-medium text-text">{value}</dd>
    </div>
  );
}

function DeactivateDialog({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const { logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const matches = typed.trim().toLowerCase() === user.email.toLowerCase();

  async function deactivate() {
    setBusy(true);
    setError(null);
    try {
      await settingsService.deactivateAccount(user, typed);
      toast({ title: 'Account deactivated', description: 'You have been signed out.', tone: 'info' });
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Deactivate your account?"
      description="You’ll be signed out everywhere and won’t be able to sign in again."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep my account
          </Button>
          <Button variant="danger" disabled={!matches || busy} onClick={deactivate}>
            {busy ? 'Deactivating…' : 'Deactivate account'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">
          {user.role === 'ground_owner'
            ? 'Your facilities will be hidden from players. You must have no upcoming bookings first.'
            : 'Your bookings history and teams will no longer be accessible to you.'}
        </p>
        <Input label={`Type ${user.email} to confirm`} value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} autoComplete="off" />
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function AccountSection() {
  const { user } = useAuth();
  const [deactivating, setDeactivating] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  if (!user) return null;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Account" description="Your sign-in details and regional settings." />
        <dl className="divide-y divide-border">
          <Row label="Email" value={user.email} />
          <Row label="Account type" value={roleLabels[user.role]} />
          <Row label="Language" value="English" />
          <Row label="Currency" value="Pakistani Rupee (PKR)" />
          <Row label="Time zone" value="Pakistan Standard Time (PKT)" />
        </dl>
        <p className="mt-3 text-xs text-text-faint">Language, currency and time zone are fixed for the Pakistan launch. More options will arrive as Matchify expands.</p>
        <div className="mt-5 border-t border-border pt-5">
          <Button
            variant="secondary"
            icon={<LogOut size={15} />}
            onClick={() => setConfirmingLogout(true)}
          >
            Log out
          </Button>
        </div>
      </Card>

      <Card className="border-danger/30">
        <CardHeader title="Deactivate account" description="Permanently close your Matchify account." />
        <p className="mb-4 text-sm text-text-muted">This signs you out everywhere. Deactivation can’t be undone from the app.</p>
        <Button variant="danger" onClick={() => setDeactivating(true)}>
          Deactivate account
        </Button>
      </Card>

      {deactivating && <DeactivateDialog user={user} onClose={() => setDeactivating(false)} />}
      <LogoutDialog open={confirmingLogout} onClose={() => setConfirmingLogout(false)} />
    </div>
  );
}
