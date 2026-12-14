import { router, useLocalSearchParams } from 'expo-router';
import { CalendarDays, MapPin, Users } from 'lucide-react-native';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import {
  useAnswerJoinRequest,
  useAnswerMatchInvitation,
  useCancelMatch,
  useInvitePlayer,
  useLeaveMatch,
  useMarkAllPresent,
  useMarkPlayer,
  useSuggestedPlayers,
} from '@/api/people';
import { useJoinMatch, useMatch, useWithdrawRequest } from '@/api/queries';
import type { MatchDetail } from '@/api/types';
import { useUser } from '@/auth/session';
import { BalancedTeams, SavedTeams } from '@/components/ai/BalancedTeams';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatTimeRange } from '@/lib/format';
import { isPlayer } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';

/** Organizer: answer who asked to join. A full match takes no more (the server refuses too). */
function Requests({ m }: { m: MatchDetail }) {
  const { colors } = useTheme();
  const toast = useToast();
  const answer = useAnswerJoinRequest();
  const pending = (m.requests ?? []).filter((r) => r.status === 'pending');
  if (!pending.length) return null;
  return (
    <Group title={`Want to join (${pending.length})`}>
      {pending.map((r, i) => (
        <View key={r.id} style={{ padding: 14, gap: 8, borderBottomWidth: i === pending.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
          <Text variant="strong" onPress={() => router.push(`/player/${r.playerId}`)}>
            {r.playerName}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                label="Accept"
                size="md"
                disabled={m.spotsLeft <= 0}
                loading={answer.isPending}
                onPress={() => answer.mutate({ requestId: r.id, status: 'accepted' }, { onSuccess: () => toast(`${r.playerName} is in.`), onError: (e) => toast(messageOf(e), 'error') })}
                testID={`accept-${r.id}`}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Decline" variant="secondary" size="md" onPress={() => answer.mutate({ requestId: r.id, status: 'rejected' }, { onError: (e) => toast(messageOf(e), 'error') })} testID={`decline-${r.id}`} />
            </View>
          </View>
        </View>
      ))}
      {m.spotsLeft <= 0 && (
        <Text variant="small" color="textFaint" style={{ padding: 14 }}>
          The match is full, so no more players can be accepted.
        </Text>
      )}
    </Group>
  );
}

/** Organizer: players who fit this match, best first (skill, availability, distance and reliability), to invite. */
function Suggestions({ m }: { m: MatchDetail }) {
  const { colors } = useTheme();
  const toast = useToast();
  const { data } = useSuggestedPlayers(m.id, m.spotsLeft > 0);
  const invite = useInvitePlayer();
  const invited = new Set((m.invitations ?? []).filter((i) => i.status === 'pending').map((i) => i.playerId));
  const players = data?.players.slice(0, 5);
  if (!players?.length) return null;
  return (
    <Group title="Suggested players">
      {players.map((p, i) => (
        <View key={p.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderBottomWidth: i === players.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="strong">{p.name}</Text>
            <Text variant="small" color="textFaint">
              {[p.skillLevel, `${p.reliabilityTier} reliability`, p.distanceKm !== null ? `${p.distanceKm} km away` : null].filter(Boolean).join(' · ')}
            </Text>
            {p.reasons[0] && (
              <Text variant="small" color="textMuted">
                {p.reasons[0]}
              </Text>
            )}
          </View>
          {invited.has(p.userId) ? (
            <Badge label="Invited" />
          ) : (
            <Button
              label="Invite"
              variant="secondary"
              size="md"
              loading={invite.isPending}
              onPress={() => invite.mutate({ matchId: m.id, userId: p.userId }, { onSuccess: () => toast(`${p.name} was invited.`), onError: (e) => toast(messageOf(e), 'error') })}
              testID={`invite-${p.userId}`}
            />
          )}
        </View>
      ))}
    </Group>
  );
}

const attendanceLabel = { present: 'Turned up', absent: 'No-show', not_marked: 'Not marked' } as const;

/** Organizer, after the game: who turned up. It feeds each player's reliability score. */
function Attendance({ m }: { m: MatchDetail }) {
  const { colors } = useTheme();
  const toast = useToast();
  const mark = useMarkPlayer();
  const all = useMarkAllPresent();
  const others = m.players.filter((p) => !p.isOrganizer);
  const left = others.filter((p) => (p.attendance ?? 'not_marked') === 'not_marked').length;
  return (
    <Group title={left ? `Attendance · ${left} still to mark` : 'Attendance · everyone is marked'}>
      {others.map((p, i) => (
        <View key={p.playerId} accessibilityRole="none" accessibilityLabel={`Attendance for ${p.name}`} style={{ padding: 14, gap: 8, borderBottomWidth: i === others.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
            <Text variant="strong">{p.name}</Text>
            <Badge label={attendanceLabel[p.attendance ?? 'not_marked']} tone={p.attendance === 'present' ? 'success' : p.attendance === 'absent' ? 'danger' : 'neutral'} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="Turned up" variant="secondary" size="md" disabled={p.attendance === 'present'} onPress={() => mark.mutate({ matchId: m.id, playerId: p.playerId, attended: true }, { onError: (e) => toast(messageOf(e), 'error') })} testID={`present-${p.playerId}`} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="No-show" variant="secondary" size="md" disabled={p.attendance === 'absent'} onPress={() => mark.mutate({ matchId: m.id, playerId: p.playerId, attended: false }, { onError: (e) => toast(messageOf(e), 'error') })} testID={`absent-${p.playerId}`} />
            </View>
          </View>
        </View>
      ))}
      {left > 0 && (
        <View style={{ padding: 14 }}>
          <Button label="Mark all present" size="md" loading={all.isPending} onPress={() => all.mutate(m.id, { onSuccess: () => toast('Everyone marked present.'), onError: (e) => toast(messageOf(e), 'error') })} testID="mark-all" />
        </View>
      )}
      <Text variant="small" color="textFaint" style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
        You can mark attendance within 7 days of the match.
      </Text>
    </Group>
  );
}

export default function MatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const toast = useToast();
  const { data: m, error, refetch } = useMatch(id);
  const join = useJoinMatch();
  const withdraw = useWithdrawRequest();
  const answerInvite = useAnswerMatchInvitation();
  const leave = useLeaveMatch();
  const cancel = useCancelMatch();

  if (!m) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const open = m.lifecycle === 'scheduled' && isPlayer(role);
  const organizer = m.relation === 'organizer';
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

      {open && m.myInvitationId && m.relation === 'none' && (
        <Notice
          tone="info"
          action={
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button label="Join" size="md" loading={answerInvite.isPending} onPress={() => answerInvite.mutate({ invitationId: m.myInvitationId!, status: 'accepted' }, { onSuccess: () => toast('You’re in.'), onError: (e) => toast(messageOf(e), 'error') })} testID="accept-invitation" />
              <Button label="No thanks" variant="secondary" size="md" onPress={() => answerInvite.mutate({ invitationId: m.myInvitationId!, status: 'declined' }, { onError: (e) => toast(messageOf(e), 'error') })} />
            </View>
          }
        >
          {`${m.organizerName} invited you to this match.`}
        </Notice>
      )}
      {open && m.relation === 'none' && !m.myInvitationId && (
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
      {open && m.relation === 'player' && (
        <Button
          label="Leave match"
          variant="secondary"
          loading={leave.isPending}
          onPress={() =>
            Alert.alert('Leave this match?', `${m.organizerName} is told and your spot opens up.`, [
              { text: 'Stay', style: 'cancel' },
              { text: 'Leave', style: 'destructive', onPress: () => leave.mutate(m.id, { onSuccess: () => toast('You left the match.', 'info'), onError: (e) => toast(messageOf(e), 'error') }) },
            ])
          }
        />
      )}

      {organizer && m.lifecycle === 'scheduled' && (
        <>
          <Requests m={m} />
          <Suggestions m={m} />
        </>
      )}
      {organizer && m.canMarkAttendance && <Attendance m={m} />}
      {organizer && m.lifecycle === 'scheduled' && m.players.length >= 2 && <BalancedTeams matchId={m.id} />}

      {(organizer || m.relation === 'player') && <SavedTeams matchId={m.id} />}

      <Group title="Players">
        {m.players.map((p, i) => (
          <Row key={p.playerId} label={p.name} detail={p.isOrganizer ? 'Organizer' : undefined} onPress={isPlayer(role) ? () => router.push(`/player/${p.playerId}`) : undefined} last={i === m.players.length - 1} />
        ))}
      </Group>
      {organizer && m.lifecycle === 'scheduled' && (
        <Button
          label="Cancel match"
          variant="danger"
          size="md"
          loading={cancel.isPending}
          onPress={() =>
            Alert.alert('Cancel this match?', 'Players are told. You keep the court booking.', [
              { text: 'Keep it', style: 'cancel' },
              { text: 'Cancel match', style: 'destructive', onPress: () => cancel.mutate(m.id, { onSuccess: () => toast('Match cancelled. Players have been told.', 'info'), onError: (e) => toast(messageOf(e), 'error') }) },
            ])
          }
        />
      )}
    </Screen>
  );
}
