import { router } from 'expo-router';
import { Plus, Shield } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useAnswerInvitation, useCreateTeam, useMyTeamInvitations, useTeams, type TeamSummary } from '@/api/community';
import { messageOf } from '@/api/http';
import { useSports } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { teamSchema } from '@/lib/communityValidation';
import { useForm } from '@/lib/useForm';

const relationLabel: Record<TeamSummary['relation'], string | null> = { captain: 'Captain', member: 'Member', invited: 'Invited', requested: 'Asked to join', none: null };

function TeamCard({ team: t }: { team: TeamSummary }) {
  const label = relationLabel[t.relation];
  return (
    <Card onPress={() => router.push(`/team/${t.id}`)} label={t.name} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {t.name}
        </Text>
        {label && <Badge label={label} tone={t.relation === 'captain' ? 'brand' : 'neutral'} />}
      </View>
      <Text variant="small" color="textMuted">
        {t.sportName} · captain {t.captainName} · {t.membersCount}/{t.maxMembers} players
      </Text>
      <Text variant="small" color="textFaint">
        Played {t.stats.played} · W{t.stats.wins} D{t.stats.draws} L{t.stats.losses}
        {t.relation === 'captain' && t.pendingRequestsCount ? ` · ${t.pendingRequestsCount} waiting to join` : ''}
      </Text>
    </Card>
  );
}

function CreateTeam({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const sports = useSports();
  const create = useCreateTeam();
  const form = useForm({
    schema: teamSchema,
    initial: { name: '', sportId: '' },
    serverFields: { name: 'name', sportId: 'sportId' },
    onSubmit: async (v) => {
      const team = await create.mutateAsync(v);
      toast(`${team.name} is ready. Invite your players.`);
      onDone();
      router.push(`/team/${team.id}`);
    },
  });
  const { values, errors, set, check } = form;
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">New team</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Input label="Team name" value={values.name} onChangeText={(v) => set('name', v)} onBlur={() => check('name')} error={errors.name} maxLength={40} autoCapitalize="words" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {sports.data?.map((s) => (
          <Chip key={s.id} label={s.name} selected={values.sportId === s.id} onPress={() => set('sportId', s.id)} />
        ))}
      </View>
      {errors.sportId && (
        <Text variant="small" color="danger">
          {errors.sportId}
        </Text>
      )}
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Create team" loading={form.busy} onPress={() => void form.submit()} testID="save-team" />
    </Card>
  );
}

/** Invitations a captain sent to me: join, or say no. */
function MyInvitations() {
  const toast = useToast();
  const { data } = useMyTeamInvitations();
  const answer = useAnswerInvitation();
  if (!data?.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {data.map((inv) => (
        <Notice
          key={inv.id}
          tone="info"
          action={
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                label="Join"
                size="md"
                loading={answer.isPending}
                onPress={() => answer.mutate({ invitationId: inv.id, status: 'accepted' }, { onSuccess: () => toast(`You joined ${inv.team.name}.`), onError: (e) => toast(messageOf(e), 'error') })}
              />
              <Button label="No thanks" variant="secondary" size="md" onPress={() => answer.mutate({ invitationId: inv.id, status: 'declined' }, { onError: (e) => toast(messageOf(e), 'error') })} />
            </View>
          }
        >
          {`${inv.team.captainName} invited you to ${inv.team.name} (${inv.team.sportName}).`}
        </Notice>
      ))}
    </View>
  );
}

/** Players: their teams, and teams to join. Captains also create teams. */
export default function Teams() {
  const { role } = useUser();
  const [scope, setScope] = useState<'mine' | 'find'>('mine');
  const [creating, setCreating] = useState(false);
  const query = useTeams(scope);
  return (
    <PagedList
      query={query}
      renderItem={(t) => <TeamCard team={t} />}
      header={
        <View style={{ gap: 14 }}>
          <MyInvitations />
          {role === 'team_captain' && (creating ? <CreateTeam onDone={() => setCreating(false)} /> : <Button label="Create a team" icon={Plus} size="md" onPress={() => setCreating(true)} testID="new-team" />)}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label="My teams" selected={scope === 'mine'} onPress={() => setScope('mine')} />
            <Chip label="Find a team" selected={scope === 'find'} onPress={() => setScope('find')} />
          </View>
        </View>
      }
      empty={
        <EmptyState
          icon={Shield}
          title={scope === 'mine' ? 'No teams yet' : 'No teams to join'}
          message={scope === 'mine' ? 'Teams you captain or play for show up here. Find one to join.' : 'Teams looking for players show up here.'}
        />
      }
    />
  );
}
