import { router } from 'expo-router';
import { Receipt } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { messageOf } from '@/api/http';
import { canRefund, usePaymentSummary, usePayments, useRefund, type OwnerPayment, type PaymentFilter } from '@/api/ownerBusiness';
import { Stats } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip, type Tone } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';

const FILTERS: { key: PaymentFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'paid', label: 'Paid' },
  { key: 'pending', label: 'To collect' },
  { key: 'refunded', label: 'Refunded' },
];
const statusTone: Record<string, Tone> = { paid: 'success', pending: 'warning', refunded: 'info', failed: 'danger', void: 'neutral' };
const statusLabel: Record<string, string> = { paid: 'Paid', pending: 'To collect', refunded: 'Refunded', failed: 'Failed', void: 'Void' };
const methodLabel: Record<string, string> = { wallet: 'Wallet', cash: 'Cash', bank_transfer: 'Bank transfer', card: 'Card' };

function PaymentCard({ payment: p }: { payment: OwnerPayment }) {
  const toast = useToast();
  const refund = useRefund();
  const confirm = () =>
    Alert.alert(
      `Refund ${formatPKR(p.amount)}?`,
      p.method === 'wallet'
        ? `${p.playerName} gets it back in their wallet${p.bookingStatus === 'completed' ? ', and what you earned from it is taken back from your wallet' : ''}.`
        : `This records the payment as refunded. Give the ${methodLabel[p.method]?.toLowerCase() ?? 'money'} back to ${p.playerName} yourself.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Refund', style: 'destructive', onPress: () => refund.mutate(p.id, { onSuccess: () => toast(`Refunded ${formatPKR(p.amount)} to ${p.playerName}.`), onError: (e) => toast(messageOf(e), 'error') }) },
      ],
    );
  return (
    <Card onPress={() => router.push(`/booking/${p.bookingId}`)} label={`${p.playerName}, ${formatPKR(p.amount)}, ${statusLabel[p.status]}`} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {p.playerName}
        </Text>
        <Text variant="strong">{formatPKR(p.amount)}</Text>
      </View>
      <Text variant="small" color="textMuted">
        {formatDay(p.bookingDate)}, {formatTimeRange(p.startTime, p.endTime)} · {p.facilityName}, {p.courtName}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge label={statusLabel[p.status] ?? p.status} tone={statusTone[p.status] ?? 'neutral'} />
        <Badge label={methodLabel[p.method] ?? p.method} />
        <Badge label={p.bookingReference} />
      </View>
      {canRefund(p) && <Button label="Refund" variant="secondary" size="md" loading={refund.isPending} onPress={confirm} testID={`refund-${p.id}`} />}
    </Card>
  );
}

/** Owners: money from their venues only (the API scopes it): revenue, what is still to collect, refunds. */
export default function Payments() {
  const [status, setStatus] = useState<PaymentFilter>('all');
  const summary = usePaymentSummary();
  const query = usePayments(status);
  const counts = query.data?.pages[0]?.counts;
  const s = summary.data;
  return (
    <PagedList
      query={query}
      renderItem={(p) => <PaymentCard payment={p} />}
      header={
        <View style={{ gap: 14 }}>
          {s && (
            <Stats
              items={[
                { label: 'Today', value: formatPKR(s.revenueToday) },
                { label: 'This week', value: formatPKR(s.revenueWeek) },
                { label: 'This month', value: formatPKR(s.revenueMonth) },
                { label: `To collect (${s.pendingCount})`, value: formatPKR(s.pendingAmount) },
              ]}
            />
          )}
          {s && s.refundedCount > 0 && (
            <Text variant="small" color="textFaint">
              Refunded so far: {formatPKR(s.refundedAmount)} ({s.refundedCount})
            </Text>
          )}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={counts ? `${f.label} (${counts[f.key] ?? 0})` : f.label} selected={status === f.key} onPress={() => setStatus(f.key)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={<EmptyState icon={Receipt} title="No payments here" message="Payments for bookings at your venues show up here." />}
    />
  );
}
