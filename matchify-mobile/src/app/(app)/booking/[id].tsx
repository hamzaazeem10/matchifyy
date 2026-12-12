import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useBooking } from '@/api/queries';
import type { PaymentStatus } from '@/api/types';
import { useUser } from '@/auth/session';
import { BookingBadge } from '@/components/cards/cards';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { worksFacility } from '@/lib/roles';

const PAYMENT: Record<PaymentStatus, string> = { pending: 'Not paid yet', paid: 'Paid', failed: 'Payment failed', refunded: 'Refunded', void: 'Nothing to pay' };

export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const { data: b, error, refetch } = useBooking(id);
  if (!b) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <View style={{ gap: 8 }}>
        <Text variant="overline" color="textFaint">
          {b.reference}
        </Text>
        <Text variant="title">{b.facilityName}</Text>
        <BookingBadge status={b.status} />
      </View>
      {b.cancellationReason && <Notice tone="warning">{b.cancellationReason}</Notice>}
      <Group title="Session">
        <Row label={formatDay(b.booking_date)} detail={formatTimeRange(b.start_time, b.end_time)} />
        <Row label={b.courtName} detail={b.sportName} last />
      </Group>
      {worksFacility(role) && (
        <Group title="Player">
          <Row label={b.player_name} detail={b.playerPhone || undefined} last />
        </Group>
      )}
      <Group title="Payment">
        <Row label={formatPKR(b.total_amount)} detail={`${PAYMENT[b.payment.status] ?? b.payment.status} · ${b.payment.method.replace(/_/g, ' ')}`} last />
      </Group>
    </Screen>
  );
}
