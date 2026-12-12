import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { BookingStepper } from '@/components/booking/BookingStepper';
import type { BookingStep } from '@/components/booking/BookingStepper';
import { BookingSummary } from '@/components/booking/BookingSummary';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { ConfirmationStep } from '@/components/booking/ConfirmationStep';
import { PaymentStep } from '@/components/booking/PaymentStep';
import { ReviewStep } from '@/components/booking/ReviewStep';
import { SelectStep } from '@/components/booking/SelectStep';
import { SlotAlternatives } from '@/components/ai/SlotAlternatives';
import { ApiRequestError } from '@/services/api';
import { discoveryService } from '@/services/discoveryService';
import { walletService } from '@/services/walletService';
import { formatPKR } from '@/utils/formatters';
import type { CreateBookingResult, FacilityDetail } from '@/types';

type Load = { id: string; status: 'ready'; facility: FacilityDetail } | { id: string; status: 'notfound' | 'error' };

export function BookFlow() {
  const { id = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  // Back from Stripe's card page (see PaymentStep's cardReturnPath): finish this booking at the payment step.
  const [cardReturn] = useState(() => {
    const checkoutId = searchParams.get('card_checkout');
    const key = searchParams.get('key');
    return searchParams.get('pay') === 'card' && checkoutId && key ? { checkoutId, key } : undefined;
  });
  const [cardReturnDone, setCardReturnDone] = useState(false);
  const cardAdvanced = useRef(false);
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [step, setStep] = useState<BookingStep>('select');
  const [chosen, setChosen] = useState<ChosenSlot | null>(null);
  const [result, setResult] = useState<CreateBookingResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [takenSlotId, setTakenSlotId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    discoveryService
      .getFacility(id)
      .then((facility) => active && setLoad({ id, status: 'ready', facility }))
      .catch((err) => active && setLoad({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, attempt]);

  // Credit the card payment straight away, even if the slot can't be picked again (taken meanwhile): the money must
  // land in the wallet either way. Confirming is safe to repeat; PaymentStep confirms again before it books.
  useEffect(() => {
    if (!cardReturn || cardReturn.checkoutId === 'cancelled') return;
    walletService
      .confirmCardCheckout(cardReturn.checkoutId)
      .then((r) => {
        if (r.status === 'paid') setNotice(`Your card payment of ${formatPKR(r.amount)} is in your Matchify wallet. Choose a time and pay from your wallet.`);
      })
      .catch(() => undefined);
  }, [cardReturn]);

  const current = load?.id === id ? load : null;
  const back = (
    <Link to={`/discover/${id}`} className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
      <ArrowLeft size={15} /> Back to facility
    </Link>
  );

  if (!current) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading booking">
        {back}
        <Skeleton className="h-10" />
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (current.status !== 'ready') {
    return (
      <div className="flex flex-col gap-6">
        <Link to="/discover" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
          <ArrowLeft size={15} /> All facilities
        </Link>
        {current.status === 'notfound' ? (
          <ErrorState title="Facility not found" description="This facility may no longer be available for booking, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this facility" onRetry={() => { setLoad(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const facility = current.facility;

  return (
    <div className="flex flex-col gap-6">
      {step !== 'done' && back}
      <div>
        <h1 className="page-title">Book {facility.name}</h1>
        <p className="mt-1 text-sm text-text-muted">
          {facility.area}, {facility.region}
        </p>
      </div>

      <BookingStepper current={step} />

      {step === 'done' && result ? (
        <ConfirmationStep
          result={result}
          onBookAnother={() => {
            setResult(null);
            setChosen(null);
            setNotice(null);
            setRefreshKey((k) => k + 1);
            setStep('select');
          }}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0">
            {step === 'select' && (
              <SelectStep
                key={searchParams.toString()}
                facility={facility}
                chosen={chosen}
                initial={{ courtId: searchParams.get('court') ?? undefined, date: searchParams.get('date') ?? undefined, slotId: searchParams.get('slot') ?? undefined }}
                onChoose={(c) => {
                  setChosen(c);
                  if (c) {
                    setNotice(null);
                    setTakenSlotId(null);
                    // The slot from before the card payment is selected again: carry on at the payment step.
                    if (cardReturn && !cardAdvanced.current && c.slot.id === searchParams.get('slot')) {
                      cardAdvanced.current = true;
                      setStep('payment');
                    }
                  }
                }}
                refreshKey={refreshKey}
                notice={notice}
              />
            )}
            {step === 'select' && takenSlotId && (
              <div className="mt-6">
                <SlotAlternatives slotId={takenSlotId} />
              </div>
            )}
            {step === 'review' && chosen && <ReviewStep facility={facility} chosen={chosen} onBack={() => setStep('select')} onContinue={() => setStep('payment')} />}
            {step === 'payment' && chosen && (
              <PaymentStep
                facility={facility}
                chosen={chosen}
                onBack={() => setStep('review')}
                cardReturn={cardReturn && !cardReturnDone ? cardReturn : undefined}
                onBooked={(r) => {
                  setResult(r);
                  setStep('done');
                  if (cardReturn) {
                    setCardReturnDone(true);
                    setSearchParams({}, { replace: true }); // a refresh shouldn't replay the card return
                  }
                }}
                onSlotTaken={(message) => {
                  setCardReturnDone(true);
                  // Someone else got there first: send the player back to pick another time, with fresh availability.
                  setNotice(message);
                  setTakenSlotId(chosen.slot.id);
                  setChosen(null);
                  setRefreshKey((k) => k + 1);
                  setStep('select');
                }}
              />
            )}
          </div>

          <BookingSummary facility={facility} chosen={chosen}>
            {step === 'select' && (
              <Button fullWidth disabled={!chosen} onClick={() => setStep('review')}>
                {chosen ? 'Continue to review' : 'Choose a time to continue'}
              </Button>
            )}
          </BookingSummary>
        </div>
      )}
    </div>
  );
}
