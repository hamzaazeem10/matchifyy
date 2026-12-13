import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { MAX_QR_BYTES, readImage, transferService, type PaymentAccount } from '@/services/transferService';

const ADVANCE = [10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];

interface Values {
  accountTitle: string;
  bankName: string;
  accountNumber: string;
  instructions: string;
  advancePercent: number;
}

const blank: Values = { accountTitle: '', bankName: '', accountNumber: '', instructions: '', advancePercent: 100 };
const valuesOf = (a: PaymentAccount | null): Values => (a ? { accountTitle: a.accountTitle, bankName: a.bankName, accountNumber: a.accountNumber, instructions: a.instructions, advancePercent: a.advancePercent } : blank);

/** The same checks the server makes, so mistakes show next to the field. */
function problems(v: Values) {
  const e: Partial<Record<keyof Values, string>> = {};
  if (v.accountTitle.trim().length < 2) e.accountTitle = 'Enter the account title.';
  if (v.bankName.trim().length < 2) e.bankName = 'Enter the bank name.';
  const n = v.accountNumber.replace(/[\s-]/g, '').toUpperCase();
  if (!/^(?:[0-9]{6,24}|PK[0-9]{2}[A-Z]{4}[0-9A-Z]{16}|[A-Z]{2}[0-9]{2}[0-9A-Z]{10,30})$/.test(n)) e.accountNumber = 'Enter an account number (6 to 24 digits) or an IBAN.';
  return e;
}

function QrPreview({ hasQr, pending }: { hasQr: boolean; pending: string | null | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (pending !== undefined || !hasQr) return;
    let made: string | null = null;
    let active = true;
    transferService
      .accountQr()
      .then((u) => {
        made = u;
        if (active) setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [hasQr, pending]);
  const src = pending ?? (pending === null ? null : url);
  if (!src) return null;
  return <img src={src} alt="Your payment QR code" className="h-32 w-32 rounded-lg border border-border bg-white object-contain p-1" />;
}

function PaymentForm({ initial, onDirtyChange, onSaved }: { initial: PaymentAccount | null; onDirtyChange: (dirty: boolean) => void; onSaved: (a: PaymentAccount | null) => void }) {
  const toast = useToast();
  const form = useSettingsForm<Values>(valuesOf(initial), onDirtyChange);
  // undefined: keep the current QR; null: remove it; a data URL: replace it.
  const [qr, setQr] = useState<string | null | undefined>(undefined);
  const [qrError, setQrError] = useState<string | undefined>();
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const dirty = form.dirty || qr !== undefined;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const change = (patch: Partial<Values>) => {
    form.update(patch);
    setServerError(null);
  };

  async function pickQr(file: File | undefined) {
    setQrError(undefined);
    if (!file) return;
    try {
      setQr(await readImage(file, MAX_QR_BYTES));
    } catch (err) {
      setQrError((err as Error).message);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = problems(form.values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setServerError(null);
    try {
      const saved = await transferService.saveAccount({ ...form.values, ...(qr !== undefined ? { qrImage: qr } : {}) });
      form.markSaved(valuesOf(saved));
      setQr(undefined);
      onSaved(saved);
      toast({ title: 'Payment details saved', description: 'Players booking by bank transfer now see them.', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="Account title" value={form.values.accountTitle} maxLength={100} onChange={(e) => change({ accountTitle: e.target.value })} error={errors.accountTitle} />
        <Input label="Bank name" value={form.values.bankName} maxLength={100} onChange={(e) => change({ bankName: e.target.value })} error={errors.bankName} />
        <Input label="Account number or IBAN" value={form.values.accountNumber} maxLength={40} onChange={(e) => change({ accountNumber: e.target.value })} error={errors.accountNumber} />
        <Select label="Due up front" value={String(form.values.advancePercent)} onChange={(e) => change({ advancePercent: Number(e.target.value) })}>
          {ADVANCE.map((p) => (
            <option key={p} value={p}>
              {p === 100 ? 'The full amount' : `${p}% (the rest at the venue)`}
            </option>
          ))}
        </Select>
      </div>
      <Textarea label="Instructions for players (optional)" value={form.values.instructions} maxLength={500} onChange={(e) => change({ instructions: e.target.value })} hint="For example: put the booking reference in the transfer note." />
      <div className="flex flex-wrap items-end gap-4">
        <QrPreview hasQr={!!initial?.hasQr} pending={qr} />
        <div className="flex flex-col gap-2">
          <Input label="QR code (optional)" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void pickQr(e.target.files?.[0])} error={qrError} hint="PNG, JPEG or WebP, up to 512 KB." />
          {(initial?.hasQr || qr) && qr !== null && (
            <Button variant="ghost" size="sm" onClick={() => setQr(null)}>
              Remove QR code
            </Button>
          )}
        </div>
      </div>
      <p className="flex items-start gap-2 text-xs text-text-faint">
        <Info size={14} className="mt-0.5 shrink-0" />
        Players pay you directly; Matchify never handles the money. Only players booking your courts by bank transfer see these details. Bookings
        already made keep the details they were shown.
      </p>
      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <SaveBar dirty={dirty} saving={saving} onDiscard={() => { form.discard(); setQr(undefined); setErrors({}); setServerError(null); }} />
      {initial && (
        <Button variant="ghost" size="sm" disabled={removing} onClick={() => setConfirmRemove(true)}>
          Remove payment details
        </Button>
      )}
      <ConfirmDialog
        open={confirmRemove}
        title="Remove your payment details?"
        description="Players won’t be able to book your courts by bank transfer until you add them again."
        confirmLabel="Remove"
        cancelLabel="Keep them"
        danger
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false);
          setRemoving(true);
          transferService
            .removeAccount()
            .then(() => {
              onSaved(null);
              toast({ title: 'Payment details removed', tone: 'success' });
            })
            .catch((err: unknown) => setServerError(err instanceof Error ? err.message : 'That didn’t go through.'))
            .finally(() => setRemoving(false));
        }}
      />
    </form>
  );
}

/** Owners: the bank account (and QR code) players pay into, and how much is due up front. */
export function PaymentDetailsSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { state, reload } = useLoad(() => transferService.getAccount(), 'payment-account');
  const [version, setVersion] = useState(0);
  return (
    <Card>
      <CardHeader title="Payment details" description="Where players send money when they book by bank transfer." />
      {!transferService.available() ? (
        <p className="text-sm text-text-muted">Payment details need the live Matchify server.</p>
      ) : (
        <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your payment details">
          {(account) => (
            <PaymentForm
              key={version}
              initial={account}
              onDirtyChange={onDirtyChange}
              onSaved={() => {
                reload();
                setVersion((v) => v + 1);
              }}
            />
          )}
        </SectionLoader>
      )}
    </Card>
  );
}
