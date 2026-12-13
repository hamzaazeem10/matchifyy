import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { usePlayerProfile, useReviewPlayer } from '@/api/people';
import { Rating } from '@/components/cards/cards';
import { ReviewForm } from '@/components/people/ReviewForm';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo, formatDay } from '@/lib/format';

const attendanceLabel = { present: 'Turned up', absent: 'No-show', not_marked: 'Not marked' } as const;

/** A player's public profile: skills, reliability tier, recent matches and reviews. Teammates can review them once. */
export default function PlayerScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { data: p, error, refetch } = usePlayerProfile(id);
  const review = useReviewPlayer();
  const [writing, setWriting] = useState(false);
  if (!p) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: p.name }} />
      <Card style={{ gap: 8 }}>
        <Text variant="heading">{p.name}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Badge label={p.reliability.isNew ? 'New player' : `${p.reliability.tier} reliability`} tone={p.reliability.tier === 'Low' ? 'danger' : 'success'} />
          {p.skills.map((s) => (
            <Badge key={s.sportId} label={`${s.sportName}: ${s.level}`} tone="brand" />
          ))}
        </View>
        <Text variant="small" color="textMuted">
          {p.stats.matchesPlayed} matches played
          {p.stats.attendanceRate !== null ? ` · turns up ${Math.round(p.stats.attendanceRate)}% of the time` : ''} · {p.stats.teamsCount} {p.stats.teamsCount === 1 ? 'team' : 'teams'}
        </Text>
        {p.reviewSummary.count > 0 && <Rating rating={p.reviewSummary.average ?? 0} count={p.reviewSummary.count} />}
      </Card>

      {!p.isSelf &&
        (writing ? (
          <ReviewForm
            title={`Review ${p.name}`}
            onSubmit={(rating, comment) => review.mutateAsync({ playerId: p.id, rating, comment }).then(() => toast('Thanks, your review is posted.'))}
            onDone={() => setWriting(false)}
          />
        ) : p.canReview.allowed ? (
          <Button label={`Review ${p.name}`} variant="secondary" onPress={() => setWriting(true)} testID="write-review" />
        ) : (
          p.canReview.reason && (
            <Text variant="small" color="textFaint">
              {p.canReview.reason}
            </Text>
          )
        ))}

      {p.recentMatches.length > 0 && (
        <Group title="Recent matches">
          {p.recentMatches.map((r, i) => (
            <Row
              key={r.match.id}
              label={r.match.title}
              detail={`${formatDay(r.match.date)} · ${attendanceLabel[r.attendance]}`}
              onPress={() => router.push(`/match/${r.match.id}`)}
              last={i === p.recentMatches.length - 1}
            />
          ))}
        </Group>
      )}
      <Group title="Player reviews">
        {p.reviews.length ? (
          p.reviews.map((r, i) => (
            <View key={r.id} style={{ padding: 14, gap: 4, borderBottomWidth: i === p.reviews.length - 1 ? 0 : 1 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text variant="strong">{r.reviewerName}</Text>
                <Text variant="small" color="textFaint">
                  {'★'.repeat(r.rating)} · {formatAgo(r.createdAt)}
                </Text>
              </View>
              {!!r.comment && <Text color="textMuted">{r.comment}</Text>}
            </View>
          ))
        ) : (
          <Text color="textFaint" style={{ padding: 14 }}>
            No reviews yet.
          </Text>
        )}
      </Group>
    </Screen>
  );
}
