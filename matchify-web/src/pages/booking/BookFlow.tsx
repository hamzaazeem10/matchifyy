import { useEffect, useState } from 'react';
import { AskAssistant } from '@/components/ai/AskAssistant';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert } from 'lucide-react';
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
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { useAuth } from '@/hooks/useAuth';
import { formatPKR } from '@/utils/formatters';
import type { BookingCheck, CreateBookingResult, FacilityDetail } from '@/types';

type Load = { id: string; status: 'ready'; facility: FacilityDetail } | { id: string; status: 'notfound' | 'error' };

/** Each venue gets its own booking: moving from one venue's page straight to another's starts again. */
export function BookFlow() {
  const { id = '' } = useParams();
  return <Flow key={id} id={id} />;
}

function Flow({ id }: { id: string }) {
  const [searchParams] = useSearchParams();
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [step, setStep] = useState<BookingStep>('select');
  const [chosen, setChosen] = useState<ChosenSlot | null>(null);
  const [result, setResult] = useState<CreateBookingResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [takenSlotId, setTakenSlotId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  // As soon as a time is picked, ask whether this player can book it (a clashing booking, a pause after no-shows, the
  // owner's rules), so nobody finds out at the payment step. Booking checks everything again.
  const { user } = useAuth();
  const [check, setCheck] = useState<{ slotId: string; result: BookingCheck } | null>(null);
  const [priceNote, setPriceNote] = useState<{ slotId: string; text: string } | null>(null);
  const chosenId = chosen?.slot.id;
  useEffect(() => {
    if (!user || !chosenId) return;
    let active = true;
    bookingService
      .check(user, chosenId)
      .then((result) => {
        if (!active) return;
        setCheck({ slotId: chosenId, result });
        const now = result.price;
        if (now === null) return;
        // The venue may have changed the price since the list was loaded: show the new one, and say so.
        setChosen((c) => {
          if (!c || c.slot.id !== chosenId || c.slot.price === now) return c;
          setPriceNote({ slotId: chosenId, text: `The price of this time changed from ${formatPKR(c.slot.price)} to ${formatPKR(now)}.` });
          return { ...c, slot: { ...c.slot, price: now } };
        });
      })
      .catch(() => undefined); // the check is a courtesy; if it can't be made, booking still decides
    return () => {
      active = false;
    };
  }, [user, chosenId]);
  const problems = check && check.slotId === chosenId ? check.result.problems : [];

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


  const current = load?.id === id ? load : null;
  const back = (
    <Link to={`/discover/${id}`} className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
      <ArrowLeft size={15} /> Back to facility
    </Link>
  );

  if (!current) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading booking">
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
        {step !== 'done' && (
          <div className="mt-2">
            <AskAssistant question="How does booking and cancelling work on Matchify?">Questions about booking? Ask the assistant</AskAssistant>
          </div>
        )}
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
                onBooked={(r) => {
                  setResult(r);
                  setStep('done');
                }}
                onSlotTaken={(message) => {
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
              <>
                {problems.length > 0 && (
                  <div role="alert" className="animate-fade-up rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-3 text-sm text-danger">
                    <p className="flex items-center gap-2 font-semibold">
                      <CircleAlert size={16} aria-hidden="true" className="shrink-0" /> You can’t book this time
                    </p>
                    <ul className="mt-1.5 flex flex-col gap-1">
                      {problems.map((p) => (
                        <li key={p.code}>{p.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {priceNote && priceNote.slotId === chosenId && (
                  <p role="status" className="rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm text-warning">
                    {priceNote.text}
                  </p>
                )}
                <Button fullWidth disabled={!chosen || problems.length > 0} onClick={() => setStep('review')}>
                  {!chosen ? 'Choose a time to continue' : problems.length > 0 ? 'Choose another time' : 'Continue to review'}
                </Button>
              </>
            )}
          </BookingSummary>
        </div>
      )}
    </div>
  );
}
