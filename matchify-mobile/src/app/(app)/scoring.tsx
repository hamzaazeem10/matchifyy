import { ClipboardList } from 'lucide-react-native';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { useAnswerScoring, useRecordScore, useScoringRequests, type ScoringItem } from '@/api/more';
import { ScoreForm, Scoreboard } from '@/components/bookings/ScorePanel';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatTimeRange } from '@/lib/format';

function Request({ item: s }: { item: ScoringItem }) {
  const toast = useToast();
  const answer = useAnswerScoring();
  const record = useRecordScore();
  const onError = (e: unknown) => toast(messageOf(e), 'error');
  const status = s.scorecard.result ? { label: 'Score recorded', tone: 'success' as const } : s.scorecard.scorerStatus === 'accepted' ? { label: 'You’re the scorer', tone: 'info' as const } : { label: 'Asked you', tone: 'warning' as const };
  return (
    <Card style={{ gap: 10 }}>
      <Badge label={status.label} tone={status.tone} />
      <View style={{ gap: 2 }}>
        <Text variant="strong">
          {s.facilityName} · {s.courtName}
        </Text>
        <Text variant="small" color="textMuted">
          {s.sportName} · {formatDay(s.date)} · {formatTimeRange(s.startTime, s.endTime)} · booked by {s.bookedBy}
        </Text>
      </View>
      {s.scorecard.result && <Scoreboard result={s.scorecard.result} />}
      {s.scorecard.scorerStatus === 'requested' && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Accept" size="md" style={{ flex: 1 }} loading={answer.isPending} onPress={() => answer.mutate({ bookingId: s.bookingId, accept: true }, { onSuccess: () => toast('You’ll keep the score'), onError })} />
          <Button label="Decline" size="md" variant="secondary" style={{ flex: 1 }} disabled={answer.isPending} onPress={() => answer.mutate({ bookingId: s.bookingId, accept: false }, { onSuccess: () => toast('Request declined'), onError })} />
        </View>
      )}
      {s.scorecard.scorerStatus === 'accepted' &&
        (!s.confirmed ? (
          <Notice tone="info">The venue hasn’t confirmed this booking yet.</Notice>
        ) : !s.started ? (
          <Notice tone="info">You can record the score once the game has started.</Notice>
        ) : (
          <ScoreForm initial={s.scorecard.result} busy={record.isPending} onSubmit={(input) => record.mutate({ bookingId: s.bookingId, input }, { onSuccess: () => toast('Score saved'), onError })} />
        ))}
    </Card>
  );
}

/** Games the player was asked to keep the score of (website: Scoring). */
export default function Scoring() {
  const { data, error, refetch } = useScoringRequests();
  return (
    <Screen onRefresh={refetch}>
      <Text variant="small" color="textMuted">
        When someone books a court they can ask you to keep the score. Accept, then record the result once the game has started.
      </Text>
      {data ? (
        data.length ? (
          data.map((s) => <Request key={s.bookingId} item={s} />)
        ) : (
          <EmptyState icon={ClipboardList} title="No scoring requests" message="When a player asks you to keep the score of their game, it shows up here." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
