import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Lock, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { useAuth } from '@/hooks/useAuth';
import { ApiRequestError, isLive } from '@/services/api';
import { bookingService } from '@/services/bookingService';
import { CARD_MIN_AMOUNT, WALLET_MIN_AMOUNT, walletService } from '@/services/walletService';
import { profileService } from '@/services/profileService';
import { LOW_RELIABILITY_THRESHOLD } from '@/utils/reliability';
import { formatCardNumber, formatExpiry, isValidCardNumber, isValidCvc, isValidExpiry } from '@/utils/card';
import { formatPKR } from '@/utils/formatters';
import { cardReturnPath } from '@/utils/cardReturn';
import type { CardDetails, CreateBookingResult, FacilityDetail, PaymentMethod } from '@/types';

interface PaymentStepProps {
  facility: FacilityDetail;
  chosen: ChosenSlot;
  onBack: () => void;
  onBooked: (result: CreateBookingResult) => void;
  /** The slot was taken (or became unavailable) while the player was paying. */
  onSlotTaken: (message: string) => void;
  /** Back from Stripe's card page: the checkout to confirm and the booking key chosen before leaving. */
  cardReturn?: { checkoutId: string; key: string };
}

const emptyCard: CardDetails = { number: '', name: '', expiry: '', cvc: '' };
type CardErrors = Partial<Record<keyof CardDetails, string>>;

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k_${Math.random().toString(36).slice(2)}${Date.now()}`);

export function PaymentStep({ facility, chosen, onBack, onBooked, onSlotTaken, cardReturn }: PaymentStepProps) {
  const { user } = useAuth();
  const { rules } = facility;
  const [method, setMethod] = useState<PaymentMethod>('wallet');
  const [card, setCard] = useState<CardDetails>(emptyCard);
  const [errors, setErrors] = useState<CardErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  // One key for this whole payment step: a double-click or a retry can never create a second booking.
  const [idempotencyKey] = useState(() => cardReturn?.key ?? newKey());
  const [balance, setBalance] = useState<number | null>(null);
  // false when the server has no payment provider and simulated top-ups are switched off.
  const [demoMoney, setDemoMoney] = useState(true);
  const [balanceError, setBalanceError] = useState(false);
  const [toppingUp, setToppingUp] = useState(false);
  // The live app takes cards through Stripe Checkout when the server has a Stripe key.
  const [cardPayments, setCardPayments] = useState(false);
  const stripeCard = isLive('bookings');
  const [cardStatus, setCardStatus] = useState<string | null>(null);

  const price = chosen.slot.price;
  const cardAmount = Math.max(CARD_MIN_AMOUNT, Math.ceil(price));
  const shortfall = balance === null ? 0 : Math.max(0, price - balance);
  // Top up at least the minimum, rounded up to the next hundred.
  const topUpAmount = Math.max(WALLET_MIN_AMOUNT, Math.ceil(shortfall / 100) * 100);

  const [balanceTick, setBalanceTick] = useState(0);
  // Penalty for repeated no-shows: below the threshold, "pay at the venue" isn't offered (the backend refuses it too).
  const [myScore, setMyScore] = useState<number | null>(null);
  useEffect(() => {
    if (!user) return;
    let active = true;
    profileService
      .getReliabilityScores([user.id])
      .then((scores) => active && setMyScore(scores[user.id]?.score ?? null))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user]);
  const cashBlocked = myScore !== null && myScore < LOW_RELIABILITY_THRESHOLD;
  const loadBalance = useCallback(() => {
    setBalanceError(false);
    setBalanceTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    walletService
      .get(user.id)
      .then((overview) => {
        if (!active) return;
        setBalance(overview.balance);
        setDemoMoney(overview.demoMoney !== false);
        setCardPayments(overview.cardPayments === true);
      })
      .catch(() => active && setBalanceError(true));
    return () => {
      active = false;
    };
  }, [user, balanceTick]);

  async function topUp() {
    if (!user || toppingUp) return;
    setToppingUp(true);
    setServerError(null);
    try {
      const result = await walletService.topUp(user.id, topUpAmount, newKey());
      setBalance(result.balance);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'The top-up didn’t go through. Please try again.');
    } finally {
      setToppingUp(false);
    }
  }

  // Back from Stripe: confirm the card payment (it lands in the wallet), then pay for this booking from the wallet.
  const cardHandled = useRef(false);
  useEffect(() => {
    if (!cardReturn || !user || cardHandled.current) return;
    cardHandled.current = true;
    if (cardReturn.checkoutId === 'cancelled') {
      setMethod('card');
      setServerError('Card payment cancelled. Nothing was charged. Pay by card again or choose another way to pay.');
      return;
    }
    setProcessing(true);
    setCardStatus('Confirming your card payment…');
    walletService
      .confirmCardCheckout(cardReturn.checkoutId)
      .then(async (r) => {
        setBalance(r.balance);
        if (r.status === 'paid') {
          setCardStatus(`Card payment of ${formatPKR(r.amount)} received. Booking your slot…`);
          setMethod('wallet');
          await placeBooking('wallet');
          return;
        }
        setProcessing(false);
        setCardStatus(null);
        setServerError(
          r.status === 'open'
            ? 'Stripe hasn’t confirmed the card payment yet. Wait a moment, then press Pay again, or choose another way to pay.'
            : 'The card payment didn’t go through, so nothing was charged. Please try again or choose another way to pay.',
        );
      })
      .catch((err) => {
        setProcessing(false);
        setCardStatus(null);
        setServerError(err instanceof Error ? err.message : 'We couldn’t confirm the card payment. Please check your wallet before trying again.');
      });
    // placeBooking is recreated each render; this runs once per return from Stripe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardReturn, user]);

  const methods: { key: PaymentMethod; title: string; body: string }[] = [
    {
      key: 'wallet',
      title: 'Matchify wallet',
      body: balance === null ? 'Pay now from your wallet balance.' : `Pay now. Balance: ${formatPKR(balance)}.`,
    },
    // Live: cards go through Stripe Checkout (when the server has a Stripe key). Demo: the built-in test cards.
    ...(!stripeCard
      ? [{ key: 'card' as const, title: 'Card', body: 'Pay now. Fast confirmation.' }]
      : cardPayments
        ? [{ key: 'card' as const, title: 'Debit or credit card', body: 'Pay on Stripe’s secure page, then the booking is paid straight away.' }]
        : []),
    { key: 'bank_transfer', title: 'Bank transfer', body: 'Your slot is held until the facility verifies your transfer.' },
    ...(rules.requireAdvancePayment || cashBlocked ? [] : [{ key: 'cash' as const, title: 'Pay at the venue', body: 'Pay in cash when you arrive.' }]),
  ];

  function change(patch: Partial<CardDetails>) {
    setCard((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) }));
    setServerError(null);
  }

  function validateCard(): CardErrors {
    const next: CardErrors = {};
    if (!card.name.trim()) next.name = 'Enter the name on the card.';
    if (!card.number.trim()) next.number = 'Enter your card number.';
    else if (!isValidCardNumber(card.number)) next.number = 'That card number doesn’t look right. Check it and try again.';
    if (!card.expiry.trim()) next.expiry = 'Enter the expiry date.';
    else if (!isValidExpiry(card.expiry)) next.expiry = 'Use a future date as MM/YY.';
    if (!card.cvc.trim()) next.cvc = 'Enter the security code.';
    else if (!isValidCvc(card.cvc)) next.cvc = 'The code is 3 or 4 digits.';
    return next;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user || processing) return;
    if (method === 'wallet' && balance !== null && shortfall > 0) {
      setServerError(`Your wallet is ${formatPKR(shortfall)} short. Top up below or choose another payment method.`);
      return;
    }
    if (method === 'card' && stripeCard) {
      // Off to Stripe's page; it sends the player back here (cardReturn) to finish the booking.
      setProcessing(true);
      setServerError(null);
      try {
        const { url } = await walletService.startCardCheckout(cardAmount, cardReturnPath(facility.id, chosen, idempotencyKey), newKey());
        window.location.assign(url);
      } catch (err) {
        setServerError(err instanceof Error ? err.message : 'The card payment couldn’t be started. Please try again.');
        setProcessing(false);
      }
      return;
    }
    if (method === 'card') {
      const next = validateCard();
      setErrors(next);
      if (Object.keys(next).length > 0) return;
    }
    await placeBooking(method);
  }

  async function placeBooking(payWith: PaymentMethod) {
    if (!user) return;
    setProcessing(true);
    setServerError(null);
    try {
      const result = await bookingService.createBooking(user, {
        slotId: chosen.slot.id,
        method: payWith,
        card: payWith === 'card' ? card : undefined,
        idempotencyKey,
      });
      setCard(emptyCard); // card details are never kept once the provider has them
      onBooked(result);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 402) {
        // The wallet was short after all (spent elsewhere meanwhile): refresh the balance and let the player top up.
        setServerError(err.message);
        setProcessing(false);
        loadBalance();
        return;
      }
      if (err instanceof ApiRequestError && (err.statusCode === 409 || err.statusCode === 404)) {
        // After a card payment the money is already in the wallet: say so, it's not lost.
        onSlotTaken(cardReturn && cardReturn.checkoutId !== 'cancelled' ? `${err.message} Your card payment is safe in your Matchify wallet for your next booking.` : err.message);
        return;
      }
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setProcessing(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Payment method" description="Choose how you’d like to pay." />
        <div role="radiogroup" aria-label="Payment method" className="flex flex-col gap-3">
          {methods.map((m) => (
            <label
              key={m.key}
              className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 transition-colors hover:border-brand/30 has-[:checked]:border-brand/50 has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand"
            >
              <input type="radio" name="method" value={m.key} checked={method === m.key} onChange={() => { setMethod(m.key); setServerError(null); }} className="mt-1 h-4 w-4 accent-[var(--color-brand)]" />
              <span>
                <span className="block text-sm text-text">{m.title}</span>
                <span className="block text-xs text-text-muted">{m.body}</span>
              </span>
            </label>
          ))}
        </div>
      </Card>

      {cardStatus && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-text">
          <Loader2 size={16} className="animate-spin text-brand" /> {cardStatus}
        </p>
      )}

      {method === 'card' && stripeCard && (
        <Card>
          <CardHeader title="Pay by card" />
          <div className="flex flex-col gap-3 text-sm text-text-muted">
            <p>
              You’ll pay {formatPKR(cardAmount)} on Stripe’s secure page. It’s added to your Matchify wallet and {formatPKR(price)} is taken for this
              booking straight away{cardAmount > price ? '; the rest stays in your wallet' : ''}.
            </p>
            <p className="flex items-start gap-2 text-xs text-text-faint">
              <Lock size={13} className="mt-0.5 shrink-0" />
              You type your card details on Stripe’s page. Matchify never sees or stores them.
            </p>
            <p className="rounded-lg border border-border bg-surface-raised px-3 py-2 text-xs">
              Test mode: use card 4242 4242 4242 4242 with any future date and any 3-digit code. No real money is charged.
            </p>
          </div>
        </Card>
      )}

      {method === 'card' && !stripeCard && (
        <Card>
          <CardHeader title="Card details" />
          <div className="flex flex-col gap-4">
            <Input label="Name on card" autoComplete="cc-name" value={card.name} onChange={(e) => change({ name: e.target.value })} error={errors.name} />
            <Input
              label="Card number"
              inputMode="numeric"
              autoComplete="cc-number"
              placeholder="1234 5678 9012 3456"
              value={card.number}
              onChange={(e) => change({ number: formatCardNumber(e.target.value) })}
              error={errors.number}
            />
            <div className="grid grid-cols-2 gap-4">
              <Input label="Expiry (MM/YY)" inputMode="numeric" autoComplete="cc-exp" placeholder="MM/YY" value={card.expiry} onChange={(e) => change({ expiry: formatExpiry(e.target.value) })} error={errors.expiry} />
              <Input label="Security code (CVC)" inputMode="numeric" autoComplete="cc-csc" maxLength={4} value={card.cvc} onChange={(e) => change({ cvc: e.target.value.replace(/\D/g, '') })} error={errors.cvc} />
            </div>
            <p className="flex items-start gap-2 text-xs text-text-faint">
              <Lock size={13} className="mt-0.5 shrink-0" />
              Your card details go straight to the payment provider. Matchify never stores them.
            </p>
            <p className="rounded-lg border border-border bg-surface-raised px-3 py-2 text-xs text-text-muted">
              Demo mode: use test card 4242 4242 4242 4242 with any future date and any 3-digit code. 4000 0000 0000 0002 is declined.
            </p>
          </div>
        </Card>
      )}

      {cashBlocked && !rules.requireAdvancePayment && (
        <p role="note" className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">
          Paying at the venue isn’t available because your reliability score is {myScore} after missed bookings. It comes back once your score is {LOW_RELIABILITY_THRESHOLD} or more.
        </p>
      )}

      {method === 'wallet' && (
        <Card>
          <CardHeader title="Wallet" />
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-text-muted">
                <Wallet size={16} aria-hidden="true" /> Balance
              </span>
              <span className="font-medium text-text" data-testid="wallet-balance">
                {balance === null ? (balanceError ? 'Couldn’t load' : 'Loading…') : formatPKR(balance)}
              </span>
            </div>
            {balanceError && (
              <Button type="button" variant="secondary" size="sm" onClick={loadBalance}>
                Try again
              </Button>
            )}
            {balance !== null && shortfall > 0 && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-raised px-3 py-3">
                <p className="text-text-muted">
                  You need {formatPKR(shortfall)} more to pay {formatPKR(price)}.
                </p>
                {demoMoney ? (
                  <>
                    <Button type="button" variant="secondary" onClick={() => void topUp()} disabled={toppingUp}>
                      {toppingUp ? (
                        <>
                          <Loader2 size={16} className="animate-spin" /> Adding…
                        </>
                      ) : (
                        `Add ${formatPKR(topUpAmount)} to wallet`
                      )}
                    </Button>
                    <p className="text-xs text-text-faint">
                      Simulated payment (demo top-up): no real money is charged. <Link to="/wallet" className="underline">Open wallet</Link>
                    </p>
                  </>
                ) : cardPayments ? (
                  <p className="text-xs text-text-faint">Choose “Debit or credit card” above to pay by card, or <Link to="/wallet" className="underline">add money in your wallet</Link>.</p>
                ) : (
                  <p className="text-xs text-text-faint">Adding money isn’t available yet. Choose bank transfer or pay at the venue.</p>
                )}
              </div>
            )}
            {balance !== null && shortfall === 0 && (
              <p className="text-text-muted">{formatPKR(price)} will be taken from your wallet. If the booking is cancelled, it goes straight back.</p>
            )}
          </div>
        </Card>
      )}

      {method === 'bank_transfer' && (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">
          We’ll hold your slot and give you a booking ID to use as the transfer reference. The facility confirms once your payment is verified.
        </p>
      )}
      {method === 'cash' && (
        <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">You’ll pay {formatPKR(chosen.slot.price)} in cash when you arrive. Your slot is held for you.</p>
      )}

      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}

      <div className="flex gap-3">
        <Button type="button" variant="secondary" onClick={onBack} disabled={processing}>
          Back
        </Button>
        <Button type="submit" disabled={processing || toppingUp}>
          {processing ? (
            <>
              <Loader2 size={16} className="animate-spin" /> {method === 'card' || method === 'wallet' ? 'Processing payment…' : 'Booking…'}
            </>
          ) : method === 'card' && stripeCard ? (
            `Continue to card payment`
          ) : method === 'card' || method === 'wallet' ? (
            `Pay ${formatPKR(chosen.slot.price)}`
          ) : (
            'Confirm booking'
          )}
        </Button>
      </div>
    </form>
  );
}
