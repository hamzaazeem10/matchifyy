import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { IdCard, Mail, Pencil, Plus, UserMinus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/hooks/useToast';
import { groundService } from '@/services/groundService';
import { staffService, validateStaff } from '@/services/staffService';
import { formatRelativeTime } from '@/utils/formatters';
import type { FacilityWithDetails, StaffInput, StaffMember } from '@/types';

const statusBadge = (s: StaffMember['status']) =>
  s === 'active' ? (
    <Badge tone="brand" dot>
      Active
    </Badge>
  ) : s === 'invited' ? (
    <Badge tone="warning" dot>
      Invitation sent
    </Badge>
  ) : (
    <Badge tone="danger" dot>
      Suspended
    </Badge>
  );

function StaffModal({
  member,
  facilities,
  onClose,
  onSaved,
}: {
  member?: StaffMember;
  facilities: FacilityWithDetails[];
  onClose: () => void;
  onSaved: (m: StaffMember, created: boolean) => void;
}) {
  const [values, setValues] = useState<StaffInput>({
    fullName: member?.fullName ?? '',
    email: member?.email ?? '',
    phone: member?.phone ?? '',
    facilityIds: member?.facilities.map((f) => f.id) ?? (facilities.length === 1 ? [facilities[0].id] : []),
  });
  const [errors, setErrors] = useState<Partial<Record<keyof StaffInput, string>>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const patch = (p: Partial<StaffInput>) => {
    setValues((v) => ({ ...v, ...p }));
    setErrors((e) => {
      const next = { ...e };
      (Object.keys(p) as (keyof StaffInput)[]).forEach((k) => delete next[k]);
      return next;
    });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = member ? (values.facilityIds.length ? {} : { facilityIds: 'Choose at least one facility.' }) : validateStaff(values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setFormError(null);
    try {
      const saved = member ? await staffService.setFacilities(member.id, values.facilityIds) : await staffService.add(values);
      onSaved(saved, !member);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={member ? `Where ${member.fullName} works` : 'Add staff'}
      description={
        member
          ? 'Staff see and manage the schedule and bookings of these facilities only.'
          : 'They’ll get an email with a link to choose their password. Staff can confirm bookings, take payment at the desk, cancel and record attendance — they don’t see your revenue, payouts, pricing or settings.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="staff-form" disabled={saving}>
            {saving ? 'Saving…' : member ? 'Save' : 'Add and send invitation'}
          </Button>
        </>
      }
    >
      <form id="staff-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {!member && (
          <>
            <Input label="Full name" value={values.fullName} onChange={(e) => patch({ fullName: e.target.value })} error={errors.fullName} required autoComplete="off" />
            <Input
              label="Work email"
              type="email"
              value={values.email}
              onChange={(e) => patch({ email: e.target.value })}
              error={errors.email}
              hint="Use an email that isn’t already a player or owner account on Matchify."
              required
              autoComplete="off"
            />
            <Input label="Mobile number" type="tel" value={values.phone} onChange={(e) => patch({ phone: e.target.value })} error={errors.phone} placeholder="0300 1234567" required />
          </>
        )}
        <MultiSelect
          label="Facilities"
          required
          options={facilities.map((f) => ({ id: f.id, label: f.name }))}
          selectedIds={values.facilityIds}
          onChange={(facilityIds) => patch({ facilityIds })}
          error={errors.facilityIds}
        />
        {formError && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}
      </form>
    </Modal>
  );
}

export function Staff() {
  const toast = useToast();
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<StaffMember | 'new' | null>(null);
  const [removing, setRemoving] = useState<StaffMember | null>(null);

  const [attempt, setAttempt] = useState(0);
  const load = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([staffService.list(), groundService.getAll()])
      .then(([s, f]) => {
        if (!active) return;
        setStaff(s);
        setFacilities(f);
      })
      .catch((err: unknown) => active && setError(err instanceof Error ? err.message : 'Something went wrong.'));
    return () => {
      active = false;
    };
  }, [attempt]);

  function saved(m: StaffMember, created: boolean) {
    setStaff((prev) => {
      const list = prev ?? [];
      return list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m].sort((a, b) => a.fullName.localeCompare(b.fullName));
    });
    setEditing(null);
    toast(
      created
        ? { title: `${m.fullName} added`, description: m.status === 'invited' ? `We’ve emailed ${m.email} a link to choose a password.` : 'They can sign in and see the bookings now.', tone: 'success' }
        : { title: 'Facilities updated', tone: 'success' }
    );
  }

  async function remove(m: StaffMember) {
    setRemoving(null);
    try {
      await staffService.remove(m.id);
      setStaff((prev) => (prev ?? []).filter((x) => x.id !== m.id));
      toast({ title: `${m.fullName} removed`, description: 'They no longer have access to your facilities.', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t remove them', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function resend(m: StaffMember) {
    try {
      await staffService.resendInvite(m.id);
      toast({ title: 'Invitation sent again', description: `To ${m.email}.`, tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t resend the invitation', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl text-text">Staff</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            Give your front desk their own sign-in. They manage the schedule and bookings of the facilities you choose, and never see your money or settings.
          </p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setEditing('new')} disabled={facilities.length === 0}>
          Add staff
        </Button>
      </div>

      {error ? (
        <ErrorState title="We couldn't load your staff" description={error} onRetry={load} />
      ) : !staff ? (
        <Skeleton className="h-48 w-full rounded-2xl" aria-label="Loading staff" />
      ) : staff.length === 0 ? (
        <EmptyState
          icon={IdCard}
          title="No staff yet"
          description={facilities.length === 0 ? 'Add a facility first, then give your front desk access to it.' : 'Add the people who run your front desk so they can confirm bookings and check players in.'}
          action={facilities.length > 0 ? <Button onClick={() => setEditing('new')}>Add staff</Button> : undefined}
        />
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-border">
            {staff.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="min-w-[14rem] flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-text">
                    {m.fullName} {statusBadge(m.status)}
                  </p>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {m.email}
                    {m.phone ? ` · ${m.phone}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs text-text-faint">
                    {m.facilities.map((f) => f.name).join(', ')}
                    {m.lastActiveAt ? ` · active ${formatRelativeTime(m.lastActiveAt)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {m.status === 'invited' && (
                    <Button size="sm" variant="ghost" icon={<Mail size={14} />} onClick={() => resend(m)} aria-label={`Resend invitation to ${m.fullName}`}>
                      Resend invitation
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => setEditing(m)} aria-label={`Change facilities for ${m.fullName}`}>
                    Facilities
                  </Button>
                  <Button size="sm" variant="ghost" icon={<UserMinus size={14} />} onClick={() => setRemoving(m)} aria-label={`Remove ${m.fullName}`}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editing && <StaffModal member={editing === 'new' ? undefined : editing} facilities={facilities} onClose={() => setEditing(null)} onSaved={saved} />}
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.fullName ?? ''}?`}
        description="They lose access to your facilities straight away. Bookings they handled stay as they are."
        confirmLabel="Remove"
        danger
        onConfirm={() => removing && remove(removing)}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
