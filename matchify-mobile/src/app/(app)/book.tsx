import { router, useLocalSearchParams } from 'expo-router';
import { CalendarDays, MapPin } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useAlternatives, useInjuryRisk } from '@/api/ai';
import { ApiError, messageOf } from '@/api/http';
import { newBookingKey, useCreateBooking } from '@/api/queries';
import { useUser } from '@/auth/session';
import { AskAssistant } from '@/components/ai/AskAssistant';
import { InjuryAdvice } from '@/components/ai/InjuryAdvice';
import { SuggestionCard } from '@/components/ai/SuggestionCard';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { isPlayer } from '@/lib/roles';

/**
 * Matchify takes no online payments. There is one way to pay: the player sends the money to the venue owner from their
 * own bank app, then sends the payment details from the booking; the owner approves or rejects them.
 */
const STEPS = [
  ['1. Book', 'You’ll see the owner’s bank account and QR code. The slot is held for up to 60 minutes.'],
  ['2. Pay from your bank app', 'Send the amount the venue asks for. Matchify never takes your money.'],
  ['3. Send the details', 'Enter the amount, the transaction reference and a receipt screenshot.'],
  ['4. The owner approves', 'Your booking is confirmed. If they can’t find the money they reject it, and you can send it again.'],
] as const;

/** A player confirms a free slot they tapped on a venue's page. */
export default function BookScreen() {
  const p = useLocalSearchParams<{
    slotId: string; facilityName: string; courtName: string; sportName: string; date: string; start: string; end: string;
    price: string; autoConfirm: string; prepay: string; freeHours: string;
  }>();
  const { role, email_verified } = useUser();
  const toast = useToast();
  const book = useCreateBooking();
  const price = Number(p.price) || 0;
  const [problem, setProblem] = useState<string | null>(null);
  // Someone else took the slot: offer similar free times (14.2).
  const [taken, setTaken] = useState(false);
  const alternatives = useAlternatives(p.slotId, taken);
  // The player's own training load with this session added; shown only when it's worth a word (14.5).
  const injury = useInjuryRisk(p.slotId, isPlayer(role) && !!p.slotId);
  const [accepted, setAccepted] = useState(false);
  const mustAccept = injury.data?.level === 'Critical' && !accepted;
  // One key per screen: tapping again after a lost answer is the same booking, never a second one.
  const key = useMemo(() => newBookingKey(), []);

  const freeHours = Number(p.freeHours) || 0;

  if (!isPlayer(role)) {
    return (
      <Screen>
        <Notice tone="info">Only players can book courts.</Notice>
      </Screen>
    );
  }

  const confirm = () => {
    setProblem(null);
    book.mutate(
      { slotId: p.slotId, method: 'bank_transfer', key },
      {
        onSuccess: ({ booking, outcome }) => {
          toast(outcome === 'confirmed' ? 'Booked. See you on the court!' : outcome === 'awaiting_payment' ? 'Held for you. Send the transfer, then tell the venue what you sent.' : 'Requested. The venue will confirm it.');
          router.replace(`/booking/${booking.id}`);
        },
        onError: (e) => {
          if (e instanceof ApiError && (e.status === 409 || e.status === 404)) setTaken(true);
          setProblem(messageOf(e));
        },
      },
    );
  };

  return (
    <Screen>
      <View style={{ gap: 8 }}>
        <Text variant="overline" color="brand">
          {p.sportName || 'Court'}
        </Text>
        <Text variant="title">{p.facilityName}</Text>
        <Meta icon={CalendarDays}>
          {formatDay(p.date)} · {formatTimeRange(p.start, p.end)}
        </Meta>
        <Meta icon={MapPin}>{p.courtName}</Meta>
      </View>

      <Group title="How you pay: directly to the venue owner">
        {STEPS.map(([label, detail], i) => (
          <Row key={label} label={label} detail={detail} last={i === STEPS.length - 1} />
        ))}
      </Group>
      <AskAssistant question="How do I pay the venue, and how do refunds work?" label="Questions about paying? Ask the assistant" />

      <Group title="Summary">
        <Row label="Total" detail={formatPKR(price)} />
        <Row label="Confirmation" detail="When the owner approves your payment" />
        <Row label="Cancellation" detail={freeHours > 0 ? `Free up to ${freeHours} hours before` : 'Ask the venue'} last />
      </Group>

      {email_verified === false && <Notice tone="warning">Confirm your email address first: we sent you a link when you signed up.</Notice>}
      {injury.data && <InjuryAdvice risk={injury.data} accepted={accepted} onAccept={setAccepted} />}
      {problem && <Notice>{problem}</Notice>}
      {taken && alternatives.data && alternatives.data.length > 0 && (
        <View style={{ gap: 10 }} testID="alternatives">
          <Text variant="heading">Similar free times</Text>
          {alternatives.data.map((s) => (
            <SuggestionCard key={s.slotId} s={s} />
          ))}
        </View>
      )}
      <Button label="Book and get payment details" loading={book.isPending} disabled={email_verified === false || mustAccept} onPress={confirm} testID="confirm-booking" />
    </Screen>
  );
}
