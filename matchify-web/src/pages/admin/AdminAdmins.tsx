import { useState } from 'react';
import type { FormEvent } from 'react';
import { Crown, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { adminService, isMainAdmin } from '@/services/adminService';
import { formatRelativeTime } from '@/utils/formatters';
import { isValidEmail } from '@/utils/validation';
import type { AdminAccount } from '@/types';

type Form = { fullName: string; email: string; password: string; confirm: string };
const EMPTY: Form = { fullName: '', email: '', password: '', confirm: '' };

/** The same rules as the API for a junior admin's first password. */
function passwordProblem(p: string): string | null {
  if (p.length < 8) return 'Use at least 8 characters.';
  const kinds = Number(/[a-z]/.test(p) && /[A-Z]/.test(p)) + Number(/\d/.test(p)) + Number(/[^A-Za-z0-9]/.test(p));
  return kinds < 2 ? 'Mix upper and lower case, numbers or symbols.' : null;
}

/**
 * Admins: the main admin adds junior admins (who can do everything else an admin does) and removes them.
 * Junior admins see who the admins are, read-only.
 */
export function AdminAdmins() {
  const { user } = useAuth();
  const toast = useToast();
  const main = isMainAdmin(user);
  const { state, reload } = useLoad(() => adminService.listAdmins(user!), 'admins');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Form>>({});
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<AdminAccount | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    const found: Partial<Form> = {};
    if (form.fullName.trim().length < 2) found.fullName = 'Enter their full name.';
    if (!isValidEmail(form.email)) found.email = 'Enter a valid email address.';
    const weak = passwordProblem(form.password);
    if (weak) found.password = weak;
    if (!form.confirm) found.confirm = 'Type the password again.';
    else if (form.confirm !== form.password) found.confirm = 'The passwords don’t match.';
    setErrors(found);
    if (Object.keys(found).length || !user) return;
    setSaving(true);
    try {
      const added = await adminService.addAdmin(user, { fullName: form.fullName, email: form.email, password: form.password });
      toast({ title: `${added.fullName} is now a junior admin`, description: 'Share the password with them privately; they can change it in Settings.', tone: 'success' });
      setAdding(false);
      setForm(EMPTY);
      reload();
    } catch (err) {
      toast({ title: 'Couldn’t add the admin', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function remove(a: AdminAccount) {
    if (!user) return;
    try {
      await adminService.removeAdmin(user, a.id);
      toast({ title: `${a.fullName} is no longer an admin`, tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'Couldn’t remove the admin', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="page-title">Admins</h1>
          <p className="mt-1 text-sm text-text-muted">
            {main ? 'Add junior admins to help run Matchify, and remove them when they no longer need access.' : 'Who runs Matchify. Only the main admin can add or remove admins.'}
          </p>
        </div>
        {main && (
          <Button icon={<UserPlus size={16} />} onClick={() => setAdding(true)}>
            Add junior admin
          </Button>
        )}
      </div>

      <Card>
        <CardHeader title="Admin accounts" description="Junior admins can do everything in the admin area except manage admins." />
        {state.status === 'loading' ? (
          <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading admins">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : state.status === 'error' ? (
          <ErrorState title="We couldn’t load the admins" onRetry={reload} />
        ) : (
          <ul className="-mx-2 flex flex-col">
            {state.data.map((a) => (
              <li key={a.id} className="flex items-center gap-3 rounded-2xl px-2 py-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                  {a.level === 'main' ? <Crown size={17} aria-hidden="true" /> : <ShieldCheck size={17} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text">
                    {a.fullName}
                    {a.id === user?.id && <span className="text-xs font-normal text-text-faint">(you)</span>}
                  </span>
                  <span className="block truncate text-xs text-text-faint">
                    {a.email} · added {formatRelativeTime(a.joinedAt)}
                  </span>
                </span>
                <Badge tone={a.level === 'main' ? 'brand' : 'neutral'}>{a.level === 'main' ? 'Main admin' : 'Junior admin'}</Badge>
                {a.status === 'suspended' && <Badge tone="danger">Suspended</Badge>}
                {main && a.level === 'junior' && (
                  <Button variant="secondary" size="sm" icon={<Trash2 size={14} />} onClick={() => setRemoving(a)} aria-label={`Remove ${a.fullName} as admin`}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add junior admin"
        description="They sign in with this email and password, and get the admin area without the Admins page."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="add-admin" disabled={saving}>
              {saving ? 'Adding…' : 'Add admin'}
            </Button>
          </>
        }
      >
        <form id="add-admin" onSubmit={add} noValidate className="flex flex-col gap-4">
          <Input label="Full name" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} error={errors.fullName} autoComplete="off" />
          <Input label="Email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} error={errors.email} autoComplete="off" />
          <PasswordInput label="First password" value={form.password} onChange={(v) => setForm((f) => ({ ...f, password: v }))} error={errors.password} autoComplete="new-password" />
          <PasswordInput label="Confirm password" value={form.confirm} onChange={(v) => setForm((f) => ({ ...f, confirm: v }))} error={errors.confirm} autoComplete="new-password" />
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        title="Remove admin"
        description={removing ? `${removing.fullName} loses admin access and is signed out everywhere. Their account stays.` : ''}
        confirmLabel="Remove"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </div>
  );
}
