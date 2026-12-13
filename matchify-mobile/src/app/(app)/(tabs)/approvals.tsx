import { BadgeCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { hiddenLabels, useAdminFacilities, useSetFacilityVisibility, type AdminFacilityRow, type ApprovalFilter } from '@/api/admin';
import { messageOf } from '@/api/http';
import { useReviewFacility } from '@/api/queries';
import type { AdminFacility } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle } from '@/components/ui/Screen';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';

const MIN_REASON = 10;

/** One application: approve it, or reject it with a reason the owner is sent. */
function Application({ facility: f }: { facility: AdminFacility }) {
  const toast = useToast();
  const review = useReviewFacility();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const short = reason.trim().length < MIN_REASON;
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text variant="strong">{f.name}</Text>
        <Text variant="small" color="textMuted">
          {f.ownerName} · {f.city}
        </Text>
        <Text variant="small" color="textFaint">
          {f.courtsCount} {f.courtsCount === 1 ? 'court' : 'courts'} · sent {formatAgo(f.submittedAt)}
        </Text>
      </View>
      {rejecting ? (
        <View style={{ gap: 10 }}>
          <Input label="Why not? The owner is sent this." value={reason} onChangeText={setReason} multiline hint={`At least ${MIN_REASON} characters.`} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="Back" variant="secondary" size="md" onPress={() => setRejecting(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Reject"
                size="md"
                disabled={short}
                loading={review.isPending}
                onPress={() => review.mutate({ id: f.id, decision: 'rejected', reason: reason.trim() }, { onSuccess: () => toast(`${f.name} was not approved. The owner has been told.`, 'info'), onError: (e) => toast(messageOf(e), 'error') })}
              />
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label="Approve"
              size="md"
              loading={review.isPending}
              onPress={() => review.mutate({ id: f.id, decision: 'approved' }, { onSuccess: () => toast(`${f.name} is approved and visible to players.`), onError: (e) => toast(messageOf(e), 'error') })}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Reject" variant="secondary" size="md" onPress={() => setRejecting(true)} />
          </View>
        </View>
      )}
    </Card>
  );
}

const FILTERS: { key: ApprovalFilter; label: string }[] = [
  { key: 'pending', label: 'Waiting' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Not approved' },
  { key: 'all', label: 'All' },
];

/** An approved or rejected facility: whether players can see it, and closing or reopening it (2.7). */
function Listed({ facility: f }: { facility: AdminFacilityRow }) {
  const toast = useToast();
  const visibility = useSetFacilityVisibility();
  const closedByUs = f.status === 'inactive';
  const change = (status: 'active' | 'inactive') =>
    visibility.mutate(
      { facilityId: f.id, status },
      { onSuccess: () => toast(status === 'inactive' ? `${f.name} is hidden from players. The owner has been told.` : `${f.name} is open again. The owner has been told.`, status === 'inactive' ? 'info' : 'success'), onError: (e) => toast(messageOf(e), 'error') },
    );
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Text variant="strong" style={{ flexShrink: 1 }}>
            {f.name}
          </Text>
          {f.approval === 'rejected' ? <Badge label="Not approved" tone="danger" /> : f.hiddenReason ? <Badge label="Hidden" tone="warning" /> : <Badge label="Visible" tone="success" />}
        </View>
        <Text variant="small" color="textMuted">
          {f.ownerName} · {f.city}
        </Text>
        <Text variant="small" color="textFaint">
          {f.courtsCount} {f.courtsCount === 1 ? 'court' : 'courts'}
          {f.rating > 0 ? ` · ${f.rating.toFixed(1)} stars` : ''}
        </Text>
        {f.approval === 'rejected' && f.approvalReason ? (
          <Text variant="small" color="textMuted">
            Reason given: {f.approvalReason}
          </Text>
        ) : f.hiddenReason ? (
          <Text variant="small" color="textMuted">
            {hiddenLabels[f.hiddenReason]}
          </Text>
        ) : null}
      </View>
      {f.approval === 'approved' &&
        (closedByUs ? (
          <Button testID={`reopen-${f.id}`} label="Reopen to players" variant="secondary" size="md" loading={visibility.isPending} onPress={() => change('active')} />
        ) : (
          <Button
            testID={`hide-${f.id}`}
            label="Hide from players"
            variant="secondary"
            size="md"
            loading={visibility.isPending}
            onPress={() =>
              Alert.alert('Hide this facility?', `${f.name} disappears from Discover and can’t be booked. Existing bookings stay. The owner is told.`, [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Hide', style: 'destructive', onPress: () => change('inactive') },
              ])
            }
          />
        ))}
    </Card>
  );
}

/** Admins: facilities waiting for approval (oldest first), and every other facility with its visibility. */
export default function Approvals() {
  const [approval, setApproval] = useState<ApprovalFilter>('pending');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const query = useAdminFacilities(approval, search);
  const pending = query.data?.pages[0]?.pendingCount;
  return (
    <PagedList
      query={query}
      renderItem={(f) => (f.approval === 'pending' ? <Application facility={f} /> : <Listed facility={f} />)}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle title="Facilities" subtitle="Approve new venues, and hide ones that break the rules" />
          <Input label="Search" placeholder="Venue, owner or city" value={draft} onChangeText={setDraft} onSubmitEditing={() => setSearch(draft.trim())} onBlur={() => setSearch(draft.trim())} returnKeyType="search" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={f.key === 'pending' && pending !== undefined ? `${f.label} (${pending})` : f.label} selected={approval === f.key} onPress={() => setApproval(f.key)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={
        approval === 'pending' && !search ? (
          <EmptyState icon={BadgeCheck} title="Nothing waiting" message="New facilities show up here for approval." />
        ) : (
          <EmptyState icon={BadgeCheck} title="No facilities here" message="Try another filter or search." />
        )
      }
    />
  );
}
