import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { bookingService } from '@/services/bookingService';
import type { BookingWithDetails } from '@/types';
import { checkInOf, normaliseCheckInCode, pkTime, trackerTime } from '@/utils/bookingLifecycle';
import { formatPKR } from '@/utils/formatters';

interface CheckInFormProps {
  booking: BookingWithDetails;
  /** Called with the updated booking after a successful check-in. */
  onCheckedIn: (booking: BookingWithDetails) => void;
}

/** What still has to be collected from the player, if anything: shown with the check-in so the venue remembers. */
function paymentReminder(b: BookingWithDetails): string | null {
  if (b.payment.status === 'pending') return `Payment not received yet: collect ${formatPKR(b.payment.amount)} (${b.payment.method === 'cash' ? 'cash' : 'check the transfer under Payment'}).`;
  return null;
}

/**
 * The venue checks a player in: the player shows their code, the owner or staff types it here, and the backend
 * checks it belongs to this booking (POST /bookings/:id/check-in). Its messages say exactly what went wrong.
 */
export function CheckInForm({ booking, onCheckedIn }: CheckInFormProps) {
  const checkIn = checkInOf(booking);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reminder = paymentReminder(booking);

  if (checkIn.state === 'verified') {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-start gap-2 rounded-xl border border-brand/30 bg-brand-soft px-3 py-2.5 text-sm text-text" role="status">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
          <span>
            Checked in{checkIn.verifiedAt ? ` ${trackerTime(checkIn.verifiedAt)}` : ''}
            {checkIn.verifiedBy ? ` by ${checkIn.verifiedBy}` : ''}. The code has been used.
          </span>
        </p>
        {reminder && <p className="text-xs text-warning">{reminder}</p>}
      </div>
    );
  }

  if (checkIn.state === 'awaiting_confirmation') {
    return <p className="text-xs text-text-muted">Confirm this booking first. The player gets their check-in code once it is confirmed.</p>;
  }
  if (checkIn.state === 'closed') {
    return <p className="text-xs text-text-muted">Check-in is closed for this booking.</p>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const typed = normaliseCheckInCode(code);
    if (typed.length !== 8) {
      setError('A check-in code has 8 characters, like ABCD-2345.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await bookingService.checkIn(booking.id, code);
      setCode('');
      onCheckedIn(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const locked = checkIn.lockedUntil ? `Too many wrong codes. Try again after ${pkTime(checkIn.lockedUntil)}.` : null;
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" aria-label={`Check in ${booking.reference}`} noValidate>
      {checkIn.state === 'not_open' && (
        <p className="text-xs text-text-muted">Check-in opens at {pkTime(checkIn.opensAt)}, an hour before the session.</p>
      )}
      <Input
            label="Player’s check-in code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError(null);
            }}
            placeholder="ABCD-2345"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
            inputMode="text"
            className="font-mono tracking-widest"
            error={error ?? locked ?? undefined}
            hint={checkIn.attemptsLeft !== undefined && checkIn.attemptsLeft < 5 ? `${checkIn.attemptsLeft} tries left before a short lock.` : 'Ask the player to show the code on their booking.'}
            disabled={busy || !!locked}
          />
      <div>
        <Button type="submit" disabled={busy || !!locked || code.trim() === ''}>
          {busy ? 'Checking…' : 'Verify & check in'}
        </Button>
      </div>
      {reminder && <p className="text-xs text-warning">{reminder}</p>}
    </form>
  );
}
