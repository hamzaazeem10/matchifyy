import { router, useLocalSearchParams } from 'expo-router';
import { CalendarDays, MapPin } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useAlternatives, useInjuryRisk } from '@/api/ai';
import { ApiError, messageOf } from '@/api/http';
import { newBookingKey, useCreateBooking, useWallet } from '@/api/queries';
import type { PaymentMethod } from '@/api/types';
import { useUser } from '@/auth/session';
import { AskAssistant } from '@/components/ai/AskAssistant';
import { InjuryAdvice } from '@/components/ai/InjuryAdvice';
import { SuggestionCard } from '@/components/ai/SuggestionCard';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Chip, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { isPlayer } from '@/lib/roles';

const METHODS: { key: PaymentMethod; label: string; detail: string }[] = [
  { key: 'wallet', label: 'Wallet', detail: 'Paid now from your Matchify wallet.' },
  { key: 'cash', label: 'At the venue', detail: 'Pay in cash when you arrive.' },
  { key: 'bank_transfer', label: 'Bank transfer or QR', detail: 'Pay the venue from your bank app. The slot is held for up to 60 minutes while you send the details.' },
];

/** A player confirms a free slot they tapped on a venue's page, and chooses how to pay. */
export default function BookScreen() {
  const p = useLocalSearchParams<{
    slotId: string; facilityName: string; courtName: string; sportName: string; date: string; start: string; end: string;
    price: string; autoConfirm: string; prepay: string; freeHours: string;
  }>();
  const { role, email_verified } = useUser();
  const toast = useToast();
  const wallet = useWallet();
  const book = useCreateBooking();
  const price = Number(p.price) || 0;
  const prepay = p.prepay === '1';
  const [method, setMethod] = useState<PaymentMethod>('wallet');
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

  const methods = METHODS.filter((m) => !(prepay && m.key === 'cash'));
  const balance = wallet.data?.balance;
  const short = method === 'wallet' && balance !== undefined && balance < price;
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
      { slotId: p.slotId, method, key },
      {
        onSuccess: ({ booking, outcome }) => {
          toast(outcome === 'confirmed' ? 'Booked. See you on the court!' : outcome === 'awaiting_payment' ? 'Held for you. Send the transfer, then tell the venue what you sent.' : 'Requested. The venue will confirm it.');
          router.replace(`/booking/${booking.id}`);
        },
        onError: (e) => {
          if (e instanceof ApiError && (e.status === 409 || e.status === 404)) setTaken(true);
          setProblem(e instanceof ApiError && e.status === 402 ? `${messageOf(e)} Top up your wallet, or choose another way to pay.` : messageOf(e));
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

      <Group title="How do you want to pay?">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 14 }}>
          {methods.map((m) => (
            <Chip key={m.key} label={m.label} selected={method === m.key} onPress={() => setMethod(m.key)} />
          ))}
        </View>
        <Row label={methods.find((m) => m.key === method)?.detail ?? ''} detail={method === 'wallet' && balance !== undefined ? `Wallet balance: ${formatPKR(balance)}` : undefined} last />
      </Group>
      {prepay && <Notice tone="info">This venue needs payment up front, so paying at the venue isn’t offered.</Notice>}
      <AskAssistant question="Which payment method should I use, and how do refunds work?" label="Questions about paying? Ask the assistant" />
      {short && (
        <Notice tone="warning" action={<Button label="Open wallet" variant="secondary" size="md" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/wallet')} />}>
          Your wallet has {formatPKR(balance ?? 0)}, which isn’t enough for this booking.
        </Notice>
      )}

      <Group title="Summary">
        <Row label="Total" detail={formatPKR(price)} />
        <Row label="Confirmation" detail={method === 'bank_transfer' ? 'When the venue verifies your transfer' : p.autoConfirm === '1' ? 'Instant' : 'The venue confirms it'} />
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
      <Button label={`Book for ${formatPKR(price)}`} loading={book.isPending} disabled={short || email_verified === false || mustAccept} onPress={confirm} testID="confirm-booking" />
    </Screen>
  );
}
