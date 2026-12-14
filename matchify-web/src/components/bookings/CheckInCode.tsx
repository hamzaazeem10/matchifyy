import { QrCode, ShieldCheck } from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import type { BookingCheckIn } from '@/types';
import { pkTime, trackerTime } from '@/utils/bookingLifecycle';

/**
 * The player's check-in code. They show it at the venue; the venue types it into the booking to check them in.
 * Only the player who made the booking ever receives the code (the backend leaves it out for everyone else).
 */
export function CheckInCode({ checkIn, reference }: { checkIn: BookingCheckIn; reference: string }) {
  if (checkIn.state === 'awaiting_confirmation') {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 text-xs text-text-muted">
        <QrCode size={16} className="mt-px shrink-0" aria-hidden="true" />
        Your check-in code appears here once the venue confirms the booking.
      </p>
    );
  }
  if (!checkIn.code) return null;

  const used = checkIn.state === 'verified';
  const closed = checkIn.state === 'closed';
  return (
    <section
      aria-label={`Check-in code for ${reference}`}
      className={['rounded-2xl border px-4 py-3', used ? 'border-brand/30 bg-brand-soft' : closed ? 'border-border bg-surface-raised' : 'border-brand/40 bg-surface-raised'].join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-faint">Check-in code</p>
          <p
            className={['mt-1 font-mono text-2xl font-bold tracking-[0.2em] tabular-nums sm:text-3xl', used || closed ? 'text-text-muted line-through decoration-2' : 'text-text'].join(' ')}
            aria-label={`Check-in code ${checkIn.code.split('').join(' ')}`}
          >
            {checkIn.code}
          </p>
        </div>
        {!used && !closed && <CopyButton value={checkIn.code} label="check-in code" />}
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-text-muted">
        {used ? (
          <>
            <ShieldCheck size={14} className="mt-px shrink-0 text-brand" aria-hidden="true" />
            Used: checked in{checkIn.verifiedAt ? ` ${trackerTime(checkIn.verifiedAt)}` : ''}
            {checkIn.verifiedBy ? ` by ${checkIn.verifiedBy}` : ''}. A code works only once.
          </>
        ) : closed ? (
          'This code can no longer be used.'
        ) : checkIn.state === 'open' ? (
          'Check-in is open. Show this code to the venue staff; they enter it to check you in.'
        ) : (
          `Show this code at the venue. Check-in opens at ${pkTime(checkIn.opensAt)}, an hour before your session. Don’t share it with anyone else.`
        )}
      </p>
    </section>
  );
}
