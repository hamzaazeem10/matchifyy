import { Megaphone } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { MIN_ADVERT_REASON, useAdminAdverts, useReviewAdvert, type Advert } from '@/api/more';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip } from '@/components/ui/Surface';
import { useToast } from '@/components/ui/Toast';

function Review({ a }: { a: Advert }) {
  const toast = useToast();
  const review = useReviewAdvert();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const onError = (e: unknown) => toast(messageOf(e), 'error');
  const canReject = a.status === 'pending' || (a.status === 'approved' && !a.ended);
  const reject = () => {
    if (reason.trim().length < MIN_ADVERT_REASON) return setError(`Tell the owner why (at least ${MIN_ADVERT_REASON} characters).`);
    review.mutate({ advertId: a.id, decision: 'rejected', reason: reason.trim() }, { onSuccess: () => toast(a.status === 'approved' ? 'Advert taken down; the owner is told' : 'Advert rejected; the owner is told'), onError });
  };
  return (
    <AdvertCard a={a} showAuthor>
      {rejecting ? (
        <View style={{ gap: 8 }}>
          <Input label="Why? (the owner sees this)" value={reason} onChangeText={setReason} error={error} multiline maxLength={300} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Cancel" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setRejecting(false)} />
            <Button label={a.status === 'approved' ? 'Take down' : 'Reject'} variant="danger" size="md" style={{ flex: 1 }} loading={review.isPending} onPress={reject} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {a.status === 'pending' && (
            <Button label="Approve" size="md" style={{ flex: 1 }} loading={review.isPending} onPress={() => review.mutate({ advertId: a.id, decision: 'approved' }, { onSuccess: () => toast('Advert approved; the owner is told'), onError })} />
          )}
          {canReject && <Button label={a.status === 'approved' ? 'Take down' : 'Reject'} variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setRejecting(true)} />}
        </View>
      )}
    </AdvertCard>
  );
}

/** Approve owners' adverts before players see them, or take a running one down (website: Admin → Adverts). */
export default function AdminAdverts() {
  const [status, setStatus] = useState<'pending' | 'running' | 'all'>('pending');
  const { data, error, refetch } = useAdminAdverts(status);
  return (
    <Screen onRefresh={refetch}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Chip label={`Waiting${data ? ` (${data.pendingCount})` : ''}`} selected={status === 'pending'} onPress={() => setStatus('pending')} />
        <Chip label="Showing now" selected={status === 'running'} onPress={() => setStatus('running')} />
        <Chip label="All" selected={status === 'all'} onPress={() => setStatus('all')} />
      </View>
      {data ? (
        data.data.length ? (
          data.data.map((a) => <Review key={a.id} a={a} />)
        ) : (
          <EmptyState icon={Megaphone} title="Nothing here" message={status === 'pending' ? 'No adverts are waiting for approval.' : 'No adverts in this list.'} />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
