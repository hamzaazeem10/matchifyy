import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { MIN_REASON_LENGTH } from '@/services/adminService';

interface ReasonModalProps {
  title: string;
  description: string;
  label: string;
  placeholder?: string;
  confirmLabel: string;
  /** The shortest reason the server accepts for this action. */
  minLength?: number;
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}

/** Asks an admin for a reason before a consequential action. Mounted only while open, so it always starts empty. */
export function ReasonModal({ title, description, label, placeholder, confirmLabel, minLength = MIN_REASON_LENGTH, onSubmit, onClose }: ReasonModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < minLength) return setError(`Give a reason (at least ${minLength} characters).`);
    setSaving(true);
    setError(null);
    try {
      await onSubmit(reason);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="reason-form" variant="danger" disabled={saving}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Saving…
              </>
            ) : (
              confirmLabel
            )}
          </Button>
        </>
      }
    >
      <form id="reason-form" onSubmit={submit} noValidate>
        <Textarea label={label} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} placeholder={placeholder} error={error ?? undefined} />
      </form>
    </Modal>
  );
}
