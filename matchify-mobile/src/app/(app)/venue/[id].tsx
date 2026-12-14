import { router, Stack, useLocalSearchParams } from 'expo-router';
import { CalendarClock, Mail, MapPin, Pencil, Phone, Plus, ShieldCheck, Tags } from 'lucide-react-native';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import {
  courtStatusLabels,
  facilityStatusLabels,
  useOwnCourts,
  useOwnFacility,
  useSetFacilityStatus,
  type FacilityStatus,
  type OwnFacility,
} from '@/api/owner';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Group, Notice, Row } from '@/components/ui/Surface';
import { VenueDetails } from '@/components/venue/VenueDetails';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatPKR } from '@/lib/format';

const STATUSES: FacilityStatus[] = ['active', 'temporarily_closed', 'inactive'];

function Approval({ facility: f }: { facility: OwnFacility }) {
  if (f.approvalStatus === 'pending') return <Notice tone="warning">Waiting for an admin to approve it. Players can’t see it until then.</Notice>;
  if (f.approvalStatus === 'rejected')
    return (
      <Notice tone="danger" action={<Button label="Fix and send again" variant="secondary" size="md" style={{ alignSelf: 'flex-start' }} onPress={() => router.push(`/venue/form?id=${f.id}`)} />}>
        An admin didn’t approve this facility; the reason is in your notifications. Fix the details and save to send it for review again.
      </Notice>
    );
  return null;
}

/** Open, close for a while, or take out of service. The server refuses while upcoming bookings would be stranded. */
function Availability({ facility: f }: { facility: OwnFacility }) {
  const toast = useToast();
  const setStatus = useSetFacilityStatus();
  const change = (status: FacilityStatus) => {
    if (status === f.status || setStatus.isPending) return;
    const go = () =>
      setStatus.mutate(
        { facilityId: f.id, status },
        { onSuccess: () => toast(`${f.name} is now ${facilityStatusLabels[status].toLowerCase()}.`), onError: (e) => toast(messageOf(e), 'error') },
      );
    if (status === 'active') return go();
    Alert.alert(
      status === 'inactive' ? 'Make it inactive?' : 'Close it for now?',
      'Players won’t be able to book it until you open it again.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: status === 'inactive' ? 'Make inactive' : 'Close', style: 'destructive', onPress: go },
      ],
    );
  };
  return (
    <Group title="Availability">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 14 }}>
        {STATUSES.map((s) => (
          <Chip key={s} label={facilityStatusLabels[s]} selected={f.status === s} onPress={() => change(s)} />
        ))}
      </View>
    </Group>
  );
}

function Courts({ facility: f }: { facility: OwnFacility }) {
  const { data, error, refetch } = useOwnCourts();
  const courts = data?.filter((c) => c.ground_id === f.id);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">Courts</Text>
        <Button label="Add court" icon={Plus} variant="ghost" size="md" onPress={() => router.push(`/court/form?facilityId=${f.id}`)} testID="add-court" />
      </View>
      {courts ? (
        courts.length ? (
          <Group>
            {courts.map((c, i) => (
              <Row
                key={c.id}
                label={c.name}
                detail={`${c.sport.name} · ${c.is_indoor ? 'Indoor' : 'Outdoor'} · ${formatPKR(c.base_price_per_hour)}/hr`}
                right={<Badge label={courtStatusLabels[c.status]} tone={c.status === 'active' ? 'success' : 'neutral'} />}
                onPress={() => router.push(`/court/form?facilityId=${f.id}&id=${c.id}`)}
                last={i === courts.length - 1}
              />
            ))}
          </Group>
        ) : (
          <Card>
            <Text color="textMuted">No courts yet. Add one with its sport and hourly price, then create slots players can book.</Text>
          </Card>
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards count={1} height={70} />
      )}
    </View>
  );
}

export default function VenueScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { data: f, error, refetch } = useOwnFacility(id);
  if (!f) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: f.name }} />
      <Approval facility={f} />
      <Card style={{ gap: 8 }}>
        <Meta icon={MapPin}>
          {f.address}, {f.city}
        </Meta>
        <Meta icon={Phone}>{f.phone}</Meta>
        {!!f.email && <Meta icon={Mail}>{f.email}</Meta>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {f.sports.map((s) => (
            <Badge key={s.id} label={s.name} tone="brand" />
          ))}
          {f.amenities.map((a) => (
            <Badge key={a} label={a} />
          ))}
        </View>
        <Button label="Edit details" icon={Pencil} variant="secondary" size="md" onPress={() => router.push(`/venue/form?id=${f.id}`)} />
      </Card>
      <Availability facility={f} />
      <Courts facility={f} />
      <Button label="Manage slots" icon={CalendarClock} onPress={() => router.push(`/slots?facilityId=${f.id}`)} disabled={f.courtsCount === 0} testID="manage-slots" />
      <VenueDetails venue={f} />
      <Group title="Rules">
        <Row icon={Tags} label="Peak and off-peak pricing" detail="Prices by weekday and hours" onPress={() => router.push(`/pricing?facilityId=${f.id}`)} />
        <Row icon={ShieldCheck} label="Cancellation policy" detail="Free window and partial refunds" onPress={() => router.push(`/venue/policy?id=${f.id}`)} last />
      </Group>
    </Screen>
  );
}
