import { Swords } from 'lucide-react-native';
import { View } from 'react-native';
import { useRivals, type Challenge } from '@/api/ai';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/format';

const STATUS: Record<Challenge['status'], string> = { pending: 'Waiting for an answer', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired', played: 'Played' };

/** Players: the teams their teams keep meeting, and challenges between them (14.6). Sending challenges is on the website. */
export default function Rivals() {
  const { data, error, refetch } = useRivals();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      {!data.optedIn && <Notice tone="info">Your teams aren’t taking part in rivalries. A captain can switch this on for the team on the website.</Notice>}
      <View style={{ gap: 10 }}>
        <Text variant="heading">Rivals</Text>
        {data.rivals.length ? (
          data.rivals.map((r) => (
            <Card key={`${r.myTeam.id}-${r.rival.id}`} style={{ gap: 6 }} label={`${r.myTeam.name} against ${r.rival.name}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text variant="strong" style={{ flex: 1 }}>
                  {r.myTeam.name} vs {r.rival.name}
                </Text>
                <Badge label={r.tier} tone="brand" />
              </View>
              <Text variant="small" color="textMuted">
                {r.sport.name} · {r.record.wins} won, {r.record.losses} lost, {r.record.draws} drawn of {r.record.played} · last played {formatAgo(r.lastPlayed)}
              </Text>
            </Card>
          ))
        ) : (
          <Card>
            <EmptyState icon={Swords} title="No rivals yet" message="Play the same team a few times and they show up here." />
          </Card>
        )}
      </View>
      {data.challenges.length > 0 && (
        <View style={{ gap: 10 }}>
          <Text variant="heading">Challenges</Text>
          {data.challenges.map((c) => (
            <Card key={c.id} style={{ gap: 4 }}>
              <Text variant="strong">
                {c.direction === 'incoming' ? `${c.rival.name} challenged ${c.myTeam.name}` : `${c.myTeam.name} challenged ${c.rival.name}`}
              </Text>
              <Text variant="small" color="textMuted">
                {STATUS[c.status]}
                {c.sport ? ` · ${c.sport.name}` : ''} · {formatAgo(c.createdAt)}
              </Text>
              {c.message && <Text variant="small">“{c.message}”</Text>}
            </Card>
          ))}
          <Text variant="small" color="textFaint">
            Answer or send challenges on the website.
          </Text>
        </View>
      )}
    </Screen>
  );
}
