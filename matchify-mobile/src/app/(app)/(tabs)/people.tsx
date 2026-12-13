import { UsersRound } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { statusLabels, suspensionProblem, useAdminUsers, useSetSuspension, type AdminUser, type UserStatus } from '@/api/admin';
import { messageOf } from '@/api/http';
import type { RoleName } from '@/api/types';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle } from '@/components/ui/Screen';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';
import { roleLabels } from '@/lib/roles';

const ROLES: (RoleName | 'all')[] = ['all', 'player', 'team_captain', 'ground_owner', 'facility_staff', 'admin'];
const STATUSES: (UserStatus | 'all')[] = ['all', 'active', 'suspended', 'deactivated'];
const tone = { active: 'success', suspended: 'danger', deactivated: 'neutral' } as const;

/** One account: who they are, what they do on Matchify, and suspending or reinstating them (1.10). */
function Person({ user: u }: { user: AdminUser }) {
  const toast = useToast();
  const me = useUser();
  const suspension = useSetSuspension();
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = suspensionProblem(reason);
  // The API refuses these too; the buttons just aren't offered.
  const canSuspend = u.status === 'active' && u.role !== 'admin' && u.id !== me.id;
  const fail = (e: unknown) => toast(messageOf(e), 'error');
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Text variant="strong" style={{ flexShrink: 1 }}>
            {u.fullName}
          </Text>
          <Badge label={statusLabels[u.status]} tone={tone[u.status]} />
        </View>
        <Text variant="small" color="textMuted">
          {roleLabels[u.role]} · {u.email}
        </Text>
        <Text variant="small" color="textFaint">
          Joined {formatAgo(u.joinedAt)}
          {u.lastActiveAt ? ` · last active ${formatAgo(u.lastActiveAt)}` : ''} · {u.bookingsCount} {u.bookingsCount === 1 ? 'booking' : 'bookings'}
          {u.reliabilityScore !== undefined ? ` · reliability ${u.reliabilityScore}` : ''}
        </Text>
        {u.suspension && (
          <Text variant="small" color="textMuted">
            Suspended {formatAgo(u.suspension.at)}: {u.suspension.reason}
          </Text>
        )}
      </View>
      {u.status === 'suspended' && (
        <Button
          testID={`reinstate-${u.id}`}
          label="Reinstate"
          variant="secondary"
          size="md"
          loading={suspension.isPending}
          onPress={() => suspension.mutate({ userId: u.id, suspended: false }, { onSuccess: () => toast(`${u.fullName} can sign in again.`), onError: fail })}
        />
      )}
      {canSuspend &&
        (suspending ? (
          <View style={{ gap: 10 }}>
            <Input label="Why? They see this when they try to sign in." value={reason} onChangeText={setReason} multiline maxLength={500} error={tried ? (problem ?? undefined) : undefined} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Button label="Back" variant="secondary" size="md" onPress={() => setSuspending(false)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  testID={`confirm-suspend-${u.id}`}
                  label="Suspend"
                  variant="danger"
                  size="md"
                  loading={suspension.isPending}
                  onPress={() => {
                    setTried(true);
                    if (problem) return;
                    suspension.mutate(
                      { userId: u.id, suspended: true, reason: reason.trim() },
                      { onSuccess: () => toast(`${u.fullName} is suspended and signed out everywhere.`, 'info'), onError: fail },
                    );
                  }}
                />
              </View>
            </View>
          </View>
        ) : (
          <Button testID={`suspend-${u.id}`} label="Suspend" variant="secondary" size="md" onPress={() => setSuspending(true)} />
        ))}
    </Card>
  );
}

/** Admins: everyone on Matchify, newest first, searchable by name, email or phone (10.7). */
export default function People() {
  const [role, setRole] = useState<RoleName | 'all'>('all');
  const [status, setStatus] = useState<UserStatus | 'all'>('all');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const query = useAdminUsers(role, status, search);
  const total = query.data?.pages[0]?.total;
  return (
    <PagedList
      query={query}
      renderItem={(u) => <Person user={u} />}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle title="People" subtitle={total === undefined ? 'Everyone on Matchify' : `${total} ${total === 1 ? 'account' : 'accounts'}`} />
          <Input label="Search" placeholder="Name, email or phone" value={draft} onChangeText={setDraft} onSubmitEditing={() => setSearch(draft.trim())} onBlur={() => setSearch(draft.trim())} returnKeyType="search" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {ROLES.map((r) => (
              <Chip key={r} label={r === 'all' ? 'Every role' : roleLabels[r]} selected={role === r} onPress={() => setRole(r)} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {STATUSES.map((s) => (
              <Chip key={s} label={s === 'all' ? 'Any status' : statusLabels[s]} selected={status === s} onPress={() => setStatus(s)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={<EmptyState icon={UsersRound} title="Nobody here" message="Try another filter or search." />}
    />
  );
}
