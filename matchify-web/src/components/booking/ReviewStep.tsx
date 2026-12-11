import { useState } from 'react';
import { InjuryAdvisory } from '@/components/ai/InjuryRisk';
import { CalendarCheck, Clock, ShieldCheck, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { FacilityDetail } from '@/types';
import { FacilityMap } from '@/components/map/LazyMaps';

interface ReviewStepProps {
  facility: FacilityDetail;
  chosen: ChosenSlot;
  onBack: () => void;
  onContinue: () => void;
}

function Rule({ icon: Icon, title, body }: { icon: typeof Clock; title: string; body: string }) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-raised">
        <Icon size={15} className="text-brand" />
      </span>
      <div>
        <p className="text-sm text-text">{title}</p>
        <p className="text-xs text-text-muted">{body}</p>
      </div>
    </li>
  );
}

export function ReviewStep({ facility, chosen, onBack, onContinue }: ReviewStepProps) {
  const { rules } = facility;
  const [agreed, setAgreed] = useState(false);
  const [showError, setShowError] = useState(false);
  const [critical, setCritical] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [showAckError, setShowAckError] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Review your booking" description="Check the details before you pay." />
        <p className="font-display text-lg font-bold text-text">{chosen.court.sport.name} at {facility.name}</p>
        <p className="mt-1 text-sm text-text-muted">
          {chosen.court.name} · {formatDateLabel(chosen.date)}, {formatTimeRange(chosen.slot.startTime, chosen.slot.endTime)} · {formatPKR(chosen.slot.price)}
        </p>
        <p className="mt-1 text-xs text-text-faint">
          {facility.address}, {facility.area}, {facility.region}
        </p>
        {facility.latitude != null && facility.longitude != null && (
          <div className="mt-3">
            <FacilityMap point={{ lat: facility.latitude, lng: facility.longitude }} name={facility.name} />
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="How this facility handles bookings" />
        <ul className="flex flex-col gap-4">
          <Rule
            icon={CalendarCheck}
            title={rules.autoConfirm ? 'Confirmed instantly' : 'Confirmed by the facility'}
            body={rules.autoConfirm ? 'Your booking is confirmed as soon as it’s made.' : 'The facility reviews each booking. You’ll be notified as soon as they respond.'}
          />
          <Rule
            icon={Clock}
            title={rules.freeCancellationHours === 0 ? 'No free cancellation' : `Free cancellation up to ${rules.freeCancellationHours} hours before`}
            body={rules.freeCancellationHours === 0 ? 'Once booked, contact the facility if you can’t make it.' : 'Cancel before then and any payment is refunded to you.'}
          />
          <Rule
            icon={Wallet}
            title={rules.requireAdvancePayment ? 'Payment required now' : 'Pay now or at the venue'}
            body={rules.requireAdvancePayment ? 'This facility needs payment up front, from your wallet or by bank transfer.' : 'You can pay from your Matchify wallet, by bank transfer, or in cash when you arrive.'}
          />
          <Rule icon={ShieldCheck} title="Your slot is held" body="Once you complete the next step, nobody else can book this slot." />
        </ul>
      </Card>

      <InjuryAdvisory
        slotId={chosen.slot.id}
        acknowledged={acknowledged}
        onAcknowledge={(v) => {
          setAcknowledged(v);
          setShowAckError(false);
        }}
        onLevel={(level) => setCritical(level === 'Critical')}
      />
      {showAckError && (
        <p role="alert" className="-mt-4 text-xs text-danger">
          Please read the rest advice and tick the box to continue.
        </p>
      )}

      <div>
        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-text-muted">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked);
              setShowError(false);
            }}
            aria-invalid={showError}
            className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]"
          />
          I understand the cancellation policy above.
        </label>
        {showError && (
          <p role="alert" className="mt-1.5 text-xs text-danger">
            Please confirm you understand the cancellation policy to continue.
          </p>
        )}
      </div>

      <div className="flex gap-3">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <Button
          onClick={() => {
            if (!agreed) setShowError(true);
            else if (critical && !acknowledged) setShowAckError(true);
            else onContinue();
          }}
        >
          Continue to payment
        </Button>
      </div>
    </div>
  );
}
