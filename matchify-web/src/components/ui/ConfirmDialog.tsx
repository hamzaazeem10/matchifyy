import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Shown on the confirm button while `onConfirm` runs, e.g. "Logging out…". */
  busyLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /**
   * Runs the action. When it returns a promise the dialog stays open with a spinner until it settles, ignores further
   * clicks (no double submit) and can't be dismissed mid-request. If the promise rejects, the error is shown in the
   * dialog and it stays open so the person can retry or cancel; on success it closes.
   */
  onConfirm: () => unknown;
  onClose: () => void;
  /** Extra content between the description and the buttons (e.g. a reason field). */
  children?: ReactNode;
  /** Disables the confirm button (e.g. until a required field is filled in). */
  confirmDisabled?: boolean;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busyLabel,
  cancelLabel = 'Cancel',
  danger,
  onConfirm,
  onClose,
  children,
  confirmDisabled,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A fresh dialog starts without the last attempt's error (adjusting state during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setError(null);
  }

  if (!open) return null;

  const close = () => {
    if (!running.current) onClose();
  };

  async function confirm() {
    if (running.current) return;
    setError(null);
    let result: unknown;
    try {
      result = onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Please try again.');
      return;
    }
    if (!(result instanceof Promise)) {
      onClose();
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      await result;
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        onClose();
      }
    } catch (err) {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'That didn’t work. Please try again.');
      }
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={confirm}
            disabled={busy || confirmDisabled}
            aria-busy={busy || undefined}
          >
            {busy ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden="true" /> {busyLabel ?? 'Please wait…'}
              </>
            ) : (
              confirmLabel
            )}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        {danger && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-danger-soft" aria-hidden="true">
            <AlertTriangle size={17} className="text-danger" />
          </span>
        )}
        <div className="min-w-0 flex-1 text-sm leading-relaxed text-text-muted">{description}</div>
      </div>
      {children && <div className="mt-4">{children}</div>}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}
