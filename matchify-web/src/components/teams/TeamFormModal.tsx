import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { sportsCatalog } from '@/data/sportsData';
import type { TeamInput } from '@/types';

interface TeamFormModalProps {
  mode: 'create' | 'edit';
  initial?: TeamInput;
  onSubmit: (input: TeamInput) => Promise<void>;
  onClose: () => void;
}

/** Mounted only while open, so it always starts fresh from `initial`. */
export function TeamFormModal({ mode, initial, onSubmit, onClose }: TeamFormModalProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [sportId, setSportId] = useState(initial?.sportId ?? '');
  const [errors, setErrors] = useState<{ name?: string; sportId?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    const trimmed = name.trim();
    if (trimmed.length < 3) next.name = 'Give your team a name (at least 3 characters).';
    else if (trimmed.length > 40) next.name = 'Keep the name to 40 characters or fewer.';
    if (!sportId) next.sportId = 'Choose the sport your team plays.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      await onSubmit({ name: trimmed, sportId });
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title={mode === 'edit' ? 'Edit team' : 'Create a team'}
      description={mode === 'edit' ? 'Change your team’s name or sport.' : 'You’ll be the captain. Invite players once it’s created.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="team-form" disabled={saving}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Saving…
              </>
            ) : mode === 'edit' ? (
              'Save changes'
            ) : (
              'Create team'
            )}
          </Button>
        </>
      }
    >
      <form id="team-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Input label="Team name" required value={name} onChange={(e) => { setName(e.target.value); setErrors((p) => ({ ...p, name: undefined })); setServerError(null); }} placeholder="e.g. F-8 Falcons" error={errors.name} />
        <Select label="Sport" required value={sportId} onChange={(e) => { setSportId(e.target.value); setErrors((p) => ({ ...p, sportId: undefined })); }} error={errors.sportId}>
          <option value="">Select a sport</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}
