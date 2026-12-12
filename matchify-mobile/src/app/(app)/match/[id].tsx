import { useLocalSearchParams } from 'expo-router';
import { CalendarDays, MapPin, Users } from 'lucide-react-native';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { useJoinMatch, useMatch, useWithdrawRequest } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatTimeRange } from '@/lib/format';
import { isPlayer } from '@/lib/roles';

export default function MatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const toast = useToast();
  const { data: m, error, refetch } = useMatch(id);
  const join = useJoinMatch();
  const withdraw = useWithdrawRequest();

  if (!m) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const open = m.lifecycle === 'scheduled' && isPlayer(role);
  return (
    <Screen onRefresh={refetch}>
      <View style={{ gap: 9 }}>
        <Text variant="overline" color="brand">
          {m.sportName} · {m.skillLevel}
        </Text>
        <Text variant="title">{m.title}</Text>
        {m.lifecycle !== 'scheduled' && <Badge label={m.lifecycle === 'cancelled' ? 'Cancelled' : 'Played'} tone={m.lifecycle === 'cancelled' ? 'danger' : 'neutral'} />}
        <Meta icon={CalendarDays}>
          {formatDay(m.date)} · {formatTimeRange(m.startTime, m.endTime)}
        </Meta>
        <Meta icon={MapPin}>{[m.facilityName, m.courtName, m.area].filter(Boolean).join(' · ')}</Meta>
        <Meta icon={Users}>
          {m.playersCount} of {m.maxPlayers} players{m.lifecycle === 'scheduled' ? `, ${m.spotsLeft} ${m.spotsLeft === 1 ? 'spot' : 'spots'} left` : ''}
        </Meta>
        {!!m.description && <Text color="textMuted">{m.description}</Text>}
      </View>
      {m.statusNote && <Notice tone="warning">{m.statusNote}</Notice>}

      {open && m.relation === 'none' && (
        <Button
          label={m.spotsLeft > 0 ? 'Ask to join' : 'This match is full'}
          disabled={m.spotsLeft <= 0}
          loading={join.isPending}
          onPress={() =>
            join.mutate(m.id, {
              onSuccess: () => toast(`Request sent. ${m.organizerName} will answer it.`),
              onError: (e) => toast(messageOf(e), 'error'),
            })
          }
        />
      )}
      {open && m.relation === 'requested' && (
        <Notice
          tone="info"
          action={
            m.myRequestId ? (
              <Button
                label="Withdraw request"
                variant="secondary"
                size="md"
                loading={withdraw.isPending}
                style={{ alignSelf: 'flex-start' }}
                onPress={() => withdraw.mutate(m.myRequestId!, { onSuccess: () => toast('Request withdrawn.', 'info'), onError: (e) => toast(messageOf(e), 'error') })}
              />
            ) : undefined
          }
        >
          You asked to join. {m.organizerName} will answer your request.
        </Notice>
      )}
      <Group title="Players">
        {m.players.map((p, i) => (
          <Row key={p.playerId} label={p.name} detail={p.isOrganizer ? 'Organizer' : undefined} last={i === m.players.length - 1} />
        ))}
      </Group>
    </Screen>
  );
}
