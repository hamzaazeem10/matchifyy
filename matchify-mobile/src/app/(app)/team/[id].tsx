import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import {
  useAnswerInvitation,
  useAnswerRequest,
  useAskToJoin,
  useCancelInvitation,
  useInvite,
  useLeaveTeam,
  usePlayerSearch,
  useRemoveMember,
  useTeam,
  useWithdrawJoin,
  type TeamDetail,
} from '@/api/community';
import { messageOf } from '@/api/http';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useDebounced } from '@/lib/useDebounced';
import { isPlayer } from '@/lib/roles';

/** Not a member: ask to join, withdraw the request, or answer an invitation. Members: leave. */
function MyPlace({ team: t }: { team: TeamDetail }) {
  const toast = useToast();
  const ask = useAskToJoin();
  const withdraw = useWithdrawJoin();
  const answer = useAnswerInvitation();
  const leave = useLeaveTeam();
  const full = t.membersCount >= t.maxMembers;
  const done = (message: string) => ({ onSuccess: () => toast(message), onError: (e: unknown) => toast(messageOf(e), 'error') });
  switch (t.relation) {
    case 'none':
      return full ? (
        <Text color="textMuted">This team is full.</Text>
      ) : (
        <Button label="Ask to join" loading={ask.isPending} onPress={() => ask.mutate(t.id, done(`Asked to join ${t.name}. The captain will answer.`))} testID="ask-to-join" />
      );
    case 'requested':
      return (
        <Button label="Withdraw request" variant="secondary" loading={withdraw.isPending} onPress={() => t.myRequestId && withdraw.mutate(t.myRequestId, done('Request withdrawn.'))} />
      );
    case 'invited':
      return (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label="Join team" loading={answer.isPending} onPress={() => t.myInvitationId && answer.mutate({ invitationId: t.myInvitationId, status: 'accepted' }, done(`You joined ${t.name}.`))} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="No thanks" variant="secondary" onPress={() => t.myInvitationId && answer.mutate({ invitationId: t.myInvitationId, status: 'declined' }, done('Invitation declined.'))} />
          </View>
        </View>
      );
    case 'member':
      return (
        <Button
          label="Leave team"
          variant="danger"
          loading={leave.isPending}
          onPress={() =>
            Alert.alert(`Leave ${t.name}?`, 'You can ask to join again later.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Leave', style: 'destructive', onPress: () => leave.mutate(t.id, { onSuccess: () => { toast(`You left ${t.name}.`); router.back(); }, onError: (e) => toast(messageOf(e), 'error') }) },
            ])
          }
        />
      );
    default:
      return null;
  }
}

/** Captain: find players by name and invite them. */
function InvitePlayers({ team: t }: { team: TeamDetail }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const search = usePlayerSearch(t.id, useDebounced(q.trim()));
  const invite = useInvite();
  return (
    <Group title="Invite players">
      <View style={{ padding: 14, gap: 10 }}>
        <Input label="Search by name" value={q} onChangeText={setQ} autoCapitalize="words" maxLength={60} hint="At least 2 letters." />
        {search.data?.map((p) => (
          <View key={p.playerId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text variant="strong">{p.name}</Text>
              {p.hint && (
                <Text variant="small" color="textFaint">
                  {p.hint}
                </Text>
              )}
            </View>
            {p.status === 'available' ? (
              <Button
                label="Invite"
                size="md"
                variant="secondary"
                loading={invite.isPending}
                onPress={() => invite.mutate({ teamId: t.id, playerId: p.playerId }, { onSuccess: () => toast(`${p.name} was invited.`), onError: (e) => toast(messageOf(e), 'error') })}
                testID={`invite-${p.playerId}`}
              />
            ) : (
              <Badge label={p.status === 'member' ? 'In the team' : p.status === 'invited' ? 'Invited' : 'Asked to join'} />
            )}
          </View>
        ))}
        {search.data && !search.data.length && <Text color="textFaint">No players found.</Text>}
      </View>
    </Group>
  );
}

function CaptainTools({ team: t }: { team: TeamDetail }) {
  const toast = useToast();
  const answer = useAnswerRequest();
  const cancel = useCancelInvitation();
  return (
    <>
      {t.requests.length > 0 && (
        <Group title="Want to join">
          {t.requests.map((r, i) => (
            <View key={r.id} style={{ padding: 14, gap: 8, borderBottomWidth: i === t.requests.length - 1 ? 0 : 1 }}>
              <Text variant="strong">{r.playerName}</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button label="Accept" size="md" loading={answer.isPending} onPress={() => answer.mutate({ requestId: r.id, status: 'accepted' }, { onSuccess: () => toast(`${r.playerName} joined.`), onError: (e) => toast(messageOf(e), 'error') })} testID={`accept-${r.id}`} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Decline" size="md" variant="secondary" onPress={() => answer.mutate({ requestId: r.id, status: 'rejected' }, { onError: (e) => toast(messageOf(e), 'error') })} />
                </View>
              </View>
            </View>
          ))}
        </Group>
      )}
      {t.invitations.length > 0 && (
        <Group title="Invited">
          {t.invitations.map((inv, i) => (
            <Row
              key={inv.id}
              label={inv.playerName}
              right={<Button label="Cancel" variant="ghost" size="md" onPress={() => cancel.mutate(inv.id, { onError: (e) => toast(messageOf(e), 'error') })} />}
              last={i === t.invitations.length - 1}
            />
          ))}
        </Group>
      )}
      {t.membersCount < t.maxMembers && <InvitePlayers team={t} />}
    </>
  );
}

export default function TeamScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { id: me, role } = useUser();
  const toast = useToast();
  const remove = useRemoveMember();
  const { data: t, error, refetch } = useTeam(id);
  if (!t) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const captain = t.relation === 'captain';
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: t.name }} />
      <Card style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Badge label={t.sportName} tone="brand" />
          <Badge label={`${t.membersCount}/${t.maxMembers} players`} />
        </View>
        <Text color="textMuted">Captain: {t.captainName}</Text>
        <Text variant="small" color="textFaint">
          Played {t.stats.played} · W{t.stats.wins} D{t.stats.draws} L{t.stats.losses}
        </Text>
      </Card>
      {isPlayer(role) && <MyPlace team={t} />}
      {captain && <CaptainTools team={t} />}
      <Group title="Players">
        {t.members.map((m, i) => (
          <Row
            key={m.playerId}
            label={m.name}
            detail={m.isCaptain ? 'Captain' : undefined}
            right={
              captain && !m.isCaptain && m.playerId !== me ? (
                <Button
                  label="Remove"
                  variant="ghost"
                  size="md"
                  onPress={() =>
                    Alert.alert(`Remove ${m.name}?`, 'They are told, and can ask to join again.', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate({ teamId: t.id, playerId: m.playerId }, { onSuccess: () => toast(`${m.name} was removed.`), onError: (e) => toast(messageOf(e), 'error') }) },
                    ])
                  }
                />
              ) : undefined
            }
            last={i === t.members.length - 1}
          />
        ))}
      </Group>
    </Screen>
  );
}
