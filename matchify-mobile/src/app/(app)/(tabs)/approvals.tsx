import { BadgeCheck } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { usePendingFacilities, useReviewFacility } from '@/api/queries';
import type { AdminFacility } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';

const MIN_REASON = 10;

/** One application: approve it, or reject it with a reason the owner is sent. */
function Application({ facility: f }: { facility: AdminFacility }) {
  const toast = useToast();
  const review = useReviewFacility();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const short = reason.trim().length < MIN_REASON;
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text variant="strong">{f.name}</Text>
        <Text variant="small" color="textMuted">
          {f.ownerName} · {f.city}
        </Text>
        <Text variant="small" color="textFaint">
          {f.courtsCount} {f.courtsCount === 1 ? 'court' : 'courts'} · sent {formatAgo(f.submittedAt)}
        </Text>
      </View>
      {rejecting ? (
        <View style={{ gap: 10 }}>
          <Input label="Why not? The owner is sent this." value={reason} onChangeText={setReason} multiline hint={`At least ${MIN_REASON} characters.`} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="Back" variant="secondary" size="md" onPress={() => setRejecting(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Reject"
                size="md"
                disabled={short}
                loading={review.isPending}
                onPress={() => review.mutate({ id: f.id, decision: 'rejected', reason: reason.trim() }, { onSuccess: () => toast(`${f.name} was not approved. The owner has been told.`, 'info'), onError: (e) => toast(messageOf(e), 'error') })}
              />
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label="Approve"
              size="md"
              loading={review.isPending}
              onPress={() => review.mutate({ id: f.id, decision: 'approved' }, { onSuccess: () => toast(`${f.name} is approved and visible to players.`), onError: (e) => toast(messageOf(e), 'error') })}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Reject" variant="secondary" size="md" onPress={() => setRejecting(true)} />
          </View>
        </View>
      )}
    </Card>
  );
}

/** Admins: facilities waiting for approval, oldest first. */
export default function Approvals() {
  const { data, error, refetch } = usePendingFacilities();
  return (
    <Screen top onRefresh={refetch}>
      <PageTitle title="Approvals" subtitle="New facilities wait here until you approve them" />
      {data ? (
        data.data.length ? (
          data.data.map((f) => <Application key={f.id} facility={f} />)
        ) : (
          <EmptyState icon={BadgeCheck} title="Nothing waiting" message="New facilities show up here for approval." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
