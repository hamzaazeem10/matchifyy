import { useState } from 'react';
import type { FormEvent } from 'react';
import { BadgeCheck, Landmark, Loader2, ReceiptText, Send } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { AskAssistant } from '@/components/ai/AskAssistant';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { useAuth } from '@/hooks/useAuth';
import { ApiRequestError } from '@/services/api';
import { bookingService } from '@/services/bookingService';
import { formatPKR } from '@/utils/formatters';
import type { CreateBookingResult, FacilityDetail } from '@/types';

interface PaymentStepProps {
  facility: FacilityDetail;
  chosen: ChosenSlot;
  onBack: () => void;
  onBooked: (result: CreateBookingResult) => void;
  /** The slot was taken (or became unavailable) while the player was paying. */
  onSlotTaken: (message: string) => void;
}

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k_${Math.random().toString(36).slice(2)}${Date.now()}`);

/**
 * Matchify takes no online payments. There is one way to pay: the player sends the money to the venue owner from
 * their own bank or wallet app, then submits the payment details here; the owner checks their account and approves
 * or rejects it. The booking is confirmed only once the owner approves.
 */
export function PaymentStep({ facility, chosen, onBack, onBooked, onSlotTaken }: PaymentStepProps) {
  const { user } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  // One key for this whole payment step: a double-click or a retry can never create a second booking.
  const [idempotencyKey] = useState(newKey);
  const price = chosen.slot.price;

  const steps: { icon: LucideIcon; title: string; body: string }[] = [
    { icon: Landmark, title: 'Get the owner’s payment details', body: `Book the slot and you’ll see ${facility.name}’s bank account and QR code. The slot is held for you for up to 60 minutes.` },
    { icon: Send, title: 'Pay from your own bank app', body: 'Send the amount the venue asks for. Matchify never takes or holds your money.' },
    { icon: ReceiptText, title: 'Send the details to the owner', body: 'Enter the amount, your bank’s transaction reference and a screenshot of the receipt.' },
    { icon: BadgeCheck, title: 'The owner approves', body: 'Once they see the money, your booking is confirmed. If they can’t find it, they reject it and say why, and you can send the details again.' },
  ];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user || processing) return;
    setProcessing(true);
    setServerError(null);
    try {
      onBooked(await bookingService.createBooking(user, { slotId: chosen.slot.id, method: 'bank_transfer', idempotencyKey, expectedAmount: price }));
    } catch (err) {
      if (err instanceof ApiRequestError && (err.statusCode === 409 || err.statusCode === 404)) {
        onSlotTaken(err.message);
        return;
      }
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setProcessing(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="How you pay"
          description={`${formatPKR(price)}, paid directly to the venue owner.`}
          action={<AskAssistant question="How do I pay the venue, and how do refunds work?">Help with paying</AskAssistant>}
        />
        <ol className="flex flex-col gap-4">
          {steps.map((s, i) => (
            <li key={s.title} className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand/25 bg-brand-soft text-brand">
                <s.icon size={16} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-text">
                  {i + 1}. {s.title}
                </span>
                <span className="block text-sm text-text-muted">{s.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}

      <div className="flex gap-3">
        <Button type="button" variant="secondary" onClick={onBack} disabled={processing}>
          Back
        </Button>
        <Button type="submit" disabled={processing}>
          {processing ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Booking…
            </>
          ) : (
            'Book and get payment details'
          )}
        </Button>
      </div>
    </form>
  );
}
