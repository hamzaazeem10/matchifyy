import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, Landmark, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CopyButton } from '@/components/ui/CopyButton';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { MAX_RECEIPT_BYTES, readImage, transferEventLabels, transferService, transferStatusLabels, type TransferStatus, type TransferView } from '@/services/transferService';
import { formatPKR, formatRelativeTime } from '@/utils/formatters';

const tone: Record<TransferStatus, 'neutral' | 'brand' | 'warning' | 'danger' | 'info'> = {
  awaiting_submission: 'warning',
  awaiting_review: 'info',
  rejected: 'danger',
  approved: 'brand',
  closed: 'neutral',
};

/** An image the API serves to signed-in people only (the venue's QR code, the player's receipt). */
function ProtectedImage({ bookingId, which, alt }: { bookingId: string; which: 'qr' | 'receipt'; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let made: string | null = null;
    transferService
      .image(bookingId, which)
      .then((u) => {
        made = u;
        if (active) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [bookingId, which]);
  if (failed) return <p className="text-xs text-text-faint">The image couldn’t be loaded.</p>;
  if (!url) return <Loader2 size={16} className="animate-spin text-text-faint" aria-label="Loading image" />;
  return <img src={url} alt={alt} className="max-h-56 w-auto rounded-lg border border-border bg-white p-2" />;
}

function minutesLeft(iso: string) {
  return Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));
}

function PlayerForm({ view, onDone }: { view: TransferView; onDone: (v: TransferView) => void }) {
  const [amount, setAmount] = useState(String(view.advanceDue));
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState<string | undefined>();
  const [errors, setErrors] = useState<{ amount?: string; reference?: string; receipt?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function pick(file: File | undefined) {
    setErrors((e) => ({ ...e, receipt: undefined }));
    if (!file) return setReceipt(undefined);
    try {
      setReceipt(await readImage(file, MAX_RECEIPT_BYTES));
    } catch (err) {
      setReceipt(undefined);
      setErrors((e) => ({ ...e, receipt: (err as Error).message }));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    const next: typeof errors = {};
    if (!Number.isFinite(n) || n < view.advanceDue) next.amount = `Send at least ${formatPKR(view.advanceDue)}.`;
    else if (n > view.amount) next.amount = `That’s more than the booking costs (${formatPKR(view.amount)}).`;
    if (reference.trim().length < 4) next.reference = 'Enter the transaction reference from your bank app (at least 4 characters).';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSending(true);
    setServerError(null);
    try {
      onDone(await transferService.submit(view.bookingId, { amount: n, reference: reference.trim(), ...(receipt ? { receiptImage: receipt } : {}) }));
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'That didn’t go through. Please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Send your payment details">
      <p className="text-sm text-text-muted">After you’ve sent the money from your bank app, tell the venue what you sent. Your booking is confirmed once they see it in their account.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="Amount sent (PKR)" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} error={errors.amount} />
        <Input label="Transaction reference" value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} error={errors.reference} hint="The ID or reference your bank app shows." />
      </div>
      <Input label="Receipt screenshot (optional)" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void pick(e.target.files?.[0])} error={errors.receipt} hint="PNG, JPEG or WebP, up to 1 MB. The venue still checks its account." />
      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <Button type="submit" disabled={sending}>
        {sending ? 'Sending…' : 'Send payment details'}
      </Button>
    </form>
  );
}

function VenueReview({ view, onDone }: { view: TransferView; onDone: (v: TransferView) => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingApprove, setConfirmingApprove] = useState(false);
  async function decide(decision: 'approve' | 'reject') {
    if (decision === 'reject' && note.trim().length < 5) return setError('Tell the player what’s wrong (at least 5 characters).');
    setBusy(decision);
    setError(null);
    try {
      onDone(await transferService.review(view.bookingId, decision === 'approve' ? { decision } : { decision, note: note.trim() }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t go through. Please try again.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        Check that the money is in your bank account before approving. A screenshot alone isn’t proof of payment.
      </p>
      {rejecting ? (
        <>
          <Textarea label="Why couldn’t you verify it? The player sees this." value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRejecting(false)}>
              Back
            </Button>
            <Button variant="danger" size="sm" disabled={busy !== null} onClick={() => void decide('reject')}>
              {busy === 'reject' ? 'Sending…' : 'Reject payment'}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy !== null} onClick={() => setConfirmingApprove(true)}>
            {busy === 'approve' ? 'Approving…' : 'Money received: approve'}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setRejecting(true)}>
            Not received
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirmingApprove}
        title="Approve this payment?"
        description="Only approve once the money is in your bank account. The booking is marked as paid and the player is told. This can’t be undone from Matchify."
        confirmLabel="Yes, money received"
        cancelLabel="Not yet"
        busyLabel="Approving…"
        onClose={() => setConfirmingApprove(false)}
        onConfirm={() => decide('approve')}
      />
    </div>
  );
}

/**
 * A bank-transfer booking's payment: the venue's details and the player's form for the player; what the player sent
 * and the approve or reject decision for the venue. Both see the status and the history.
 */
export function TransferPanel({ bookingId, viewer, onChanged }: { bookingId: string; viewer: 'player' | 'venue'; onChanged?: () => void }) {
  const [view, setView] = useState<TransferView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const load = useCallback(() => {
    transferService
      .get(bookingId)
      .then((v) => {
        setError(null);
        setView(v);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'The payment couldn’t be loaded.'));
  }, [bookingId]);
  useEffect(load, [load]);
  const changed = (v: TransferView) => {
    setView(v);
    onChanged?.();
  };

  if (error)
    return (
      <div className="flex items-center gap-3 text-sm text-danger" role="alert">
        {error}
        <Button variant="ghost" size="sm" onClick={load}>
          Try again
        </Button>
      </div>
    );
  if (!view) return <Loader2 size={16} className="animate-spin text-text-faint" aria-label="Loading payment" />;

  return (
    <section aria-label="Bank transfer" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <Landmark size={16} /> Bank transfer
        </h3>
        <Badge tone={tone[view.status]}>{viewer === 'venue' && view.status === 'awaiting_review' ? 'Waiting for you to verify' : transferStatusLabels[view.status]}</Badge>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-text-faint">Booking total</dt>
        <dd className="text-right text-text">{formatPKR(view.amount)}</dd>
        <dt className="text-text-faint">Due up front</dt>
        <dd className="text-right text-text">{formatPKR(view.advanceDue)}</dd>
        {view.balanceDue !== undefined && (
          <>
            <dt className="text-text-faint">Balance at the venue</dt>
            <dd className="text-right text-text">{view.balanceDue ? formatPKR(view.balanceDue) : 'Paid'}</dd>
          </>
        )}
      </dl>

      {viewer === 'player' && view.payee && view.status !== 'approved' && view.status !== 'closed' && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
          <p className="font-medium text-text">Send it to</p>
          <p className="text-text-muted">
            {view.payee.accountTitle} · {view.payee.bankName}
          </p>
          <div className="flex items-center gap-2">
            <code className="text-text">{view.payee.accountNumber}</code>
            <CopyButton value={view.payee.accountNumber} label="Copy account number" />
          </div>
          {view.payee.instructions && <p className="text-xs text-text-muted">{view.payee.instructions}</p>}
          <p className="text-xs text-text-muted">Put {view.reference} in the transfer note.</p>
          {view.hasQr && <ProtectedImage bookingId={bookingId} which="qr" alt={`QR code to pay ${view.payee.accountTitle}`} />}
          {view.payeeChanged && <p className="text-xs text-warning">The venue has changed its payment details since you booked. Check with the venue before sending money.</p>}
        </div>
      )}

      {view.holdExpiresAt && view.status !== 'closed' && (
        <p className="text-xs text-warning">
          {viewer === 'player' ? 'Send your payment details' : 'The player must send their payment details'} within {minutesLeft(view.holdExpiresAt)} minutes, or the slot is released.
        </p>
      )}
      {view.reviewNote && view.status === 'rejected' && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">The venue couldn’t verify the last transfer: {view.reviewNote}</p>}

      {view.submission && (
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-text-muted">
            {viewer === 'player' ? 'You sent' : 'The player says they sent'} <strong className="text-text">{formatPKR(view.submission.amount)}</strong>, reference{' '}
            <code className="text-text">{view.submission.reference}</code>, {formatRelativeTime(view.submission.at)}.
          </p>
          {view.submission.hasReceipt && view.status !== 'rejected' && <ProtectedImage bookingId={bookingId} which="receipt" alt="Transfer receipt uploaded by the player" />}
        </div>
      )}

      {view.canSubmit && <PlayerForm view={view} onDone={changed} />}
      {viewer === 'venue' && view.canReview && <VenueReview view={view} onDone={changed} />}
      {viewer === 'venue' && view.status === 'approved' && !!view.balanceDue && (
        <Button
          variant="secondary"
          size="sm"
          disabled={recording}
          onClick={() => {
            setRecording(true);
            transferService
              .recordBalance(bookingId)
              .then(() => {
                load();
                onChanged?.();
              })
              .catch((err: unknown) => setError(err instanceof Error ? err.message : 'That didn’t go through.'))
              .finally(() => setRecording(false));
          }}
        >
          Balance of {formatPKR(view.balanceDue)} received
        </Button>
      )}

      {view.history.length > 0 && (
        <ol className="flex flex-col gap-1 border-t border-border pt-3 text-xs text-text-faint" aria-label="Payment history">
          {view.history.map((h, i) => (
            <li key={i}>
              {transferEventLabels[h.event] ?? h.event}
              {h.amount !== undefined ? ` · ${formatPKR(h.amount)}` : ''}
              {h.note ? ` · ${h.note}` : ''} · {formatRelativeTime(h.at)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
