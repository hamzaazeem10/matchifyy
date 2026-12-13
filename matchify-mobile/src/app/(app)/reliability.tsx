import { View } from 'react-native';
import { useMyReliability } from '@/api/people';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Group, Notice } from '@/components/ui/Surface';
import { Stats } from '@/components/cards/cards';
import { Text } from '@/components/ui/Text';
import { formatAgo, formatDay } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

const reasons: Record<string, string> = {
  no_show: 'No-show',
  attended: 'Turned up',
  late_cancellation: 'Late cancellation',
  review: 'Player review',
  penalty_revoked: 'Penalty removed by an admin',
};

/** Players: their reliability score, what makes it up, its history and how to raise it. */
export default function ReliabilityScreen() {
  const { colors } = useTheme();
  const { data: r, error, refetch } = useMyReliability();
  if (!r) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const tone = r.score >= 70 ? colors.pitch : r.score >= 40 ? colors.warning : colors.danger;
  return (
    <Screen onRefresh={refetch}>
      {r.suspendedUntil && <Notice tone="danger">{`Booking is paused until ${formatDay(r.suspendedUntil.slice(0, 10))} because of repeated no-shows.`}</Notice>}
      <Card style={{ gap: 10 }}>
        <Text variant="overline" color="textMuted">
          Reliability score
        </Text>
        <Text variant="display" accessibilityLabel={`Reliability score ${Math.round(r.score)} out of 100`}>
          {Math.round(r.score)}
          <Text variant="heading" color="textFaint">
            {' '}
            / 100 · {r.isNew ? 'New' : r.tier}
          </Text>
        </Text>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(r.score) }} style={{ height: 8, borderRadius: radius.xl, backgroundColor: colors.surfaceHover }}>
          <View style={{ width: `${Math.max(0, Math.min(100, r.score))}%`, height: 8, borderRadius: radius.xl, backgroundColor: tone }} />
        </View>
        <Text variant="small" color="textFaint">
          {r.formula}
        </Text>
        {r.score < 40 && <Text variant="small" color="danger">Below 40 you must pay up front: paying at the venue isn’t offered.</Text>}
      </Card>
      <Stats
        items={[
          { label: 'Turned up', value: r.attended },
          { label: 'No-shows', value: r.noShows },
          { label: 'Late cancellations', value: r.lateCancellations },
          { label: 'Tier', value: r.isNew ? 'New' : r.tier },
        ]}
      />
      {r.tips.length > 0 && (
        <Group title="How to raise it">
          {r.tips.map((t) => (
            <Text key={t} color="textMuted" style={{ padding: 14 }}>
              {t}
            </Text>
          ))}
        </Group>
      )}
      {r.history.length > 0 && (
        <Group title="History">
          {r.history.map((h, i) => (
            <View key={h.id} style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 14, borderBottomWidth: i === r.history.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
              <View>
                <Text variant="strong">{reasons[h.reason] ?? h.reason.replace(/_/g, ' ')}</Text>
                <Text variant="small" color="textFaint">
                  {formatAgo(h.at)}
                </Text>
              </View>
              <Text variant="strong" color={h.delta < 0 ? 'danger' : 'pitch'}>
                {h.delta > 0 ? '+' : ''}
                {h.delta} → {Math.round(h.scoreAfter)}
              </Text>
            </View>
          ))}
        </Group>
      )}
    </Screen>
  );
}
