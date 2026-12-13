import { MessageSquareOff } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { useAdminReviews, useRemoveReview, type AdminReview, type ReviewKind } from '@/api/admin';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';

const KINDS: { key: ReviewKind | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'facility', label: 'Venues' },
  { key: 'player', label: 'Players' },
];

function Review({ review: r }: { review: AdminReview }) {
  const toast = useToast();
  const remove = useRemoveReview();
  const recalculated = r.kind === 'facility' ? 'The venue’s rating is recalculated.' : 'The player’s rating and reliability score are recalculated.';
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="strong" style={{ flexShrink: 1 }}>
          {r.subjectName}
        </Text>
        <Badge label={`${r.rating} ★`} tone={r.rating <= 2 ? 'danger' : 'neutral'} />
      </View>
      <Text variant="small" color="textFaint">
        {r.kind === 'facility' ? 'Venue' : 'Player'} review by {r.reviewerName} · {formatAgo(r.createdAt)}
      </Text>
      {r.comment ? <Text variant="small">{r.comment}</Text> : null}
      <Button
        testID={`remove-${r.kind}-${r.id}`}
        label="Remove review"
        variant="secondary"
        size="md"
        loading={remove.isPending}
        onPress={() =>
          Alert.alert('Remove this review?', `It can’t be brought back. ${recalculated}`, [
            { text: 'Keep it', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(r, { onSuccess: () => toast(`Review removed. ${recalculated}`, 'info'), onError: (e) => toast(messageOf(e), 'error') }) },
          ])
        }
      />
    </Card>
  );
}

/** Admins: every venue and player review, newest first, with the low ratings one tap away (12.6). */
export default function Moderation() {
  const [kind, setKind] = useState<ReviewKind | 'all'>('all');
  const [lowOnly, setLowOnly] = useState(false);
  const query = useAdminReviews(kind, lowOnly);
  return (
    <PagedList
      query={query}
      renderItem={(r) => <Review review={r} />}
      header={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {KINDS.map((k) => (
            <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
          ))}
          <Chip label="1 or 2 stars" selected={lowOnly} onPress={() => setLowOnly(!lowOnly)} />
        </View>
      }
      empty={<EmptyState icon={MessageSquareOff} title="No reviews here" message="Reviews matching these filters show up here." />}
    />
  );
}
