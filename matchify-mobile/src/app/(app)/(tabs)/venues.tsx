import { router } from 'expo-router';
import { Building2, MapPin, Plus, Trophy } from 'lucide-react-native';
import { View } from 'react-native';
import { approvalLabels, facilityStatusLabels, useOwnFacilities, type OwnFacility } from '@/api/owner';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, type Tone } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatPKR } from '@/lib/format';

const approvalTone: Record<OwnFacility['approvalStatus'], Tone> = { pending: 'warning', approved: 'success', rejected: 'danger' };

function VenueCard({ facility: f }: { facility: OwnFacility }) {
  return (
    <Card onPress={() => router.push(`/venue/${f.id}`)} label={`${f.name}, ${approvalLabels[f.approvalStatus]}`} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {f.name}
        </Text>
        <Badge label={approvalLabels[f.approvalStatus]} tone={approvalTone[f.approvalStatus]} />
      </View>
      <Meta icon={MapPin}>
        {f.address}, {f.city}
      </Meta>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge label={facilityStatusLabels[f.status]} tone={f.status === 'active' ? 'brand' : 'neutral'} />
        <Badge label={`${f.courtsCount} ${f.courtsCount === 1 ? 'court' : 'courts'}`} />
        {f.courtsCount > 0 && <Badge label={`From ${formatPKR(f.startingPricePerHour)}/hr`} />}
      </View>
    </Card>
  );
}

/** Ground owners: their own facilities only (the API lists nothing else), with their approval state. */
export default function Venues() {
  const { data, error, refetch } = useOwnFacilities();
  return (
    <Screen top onRefresh={refetch}>
      <PageTitle title="Venues" subtitle="Your facilities, courts and slots" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button label="Add a facility" icon={Plus} variant="secondary" size="md" onPress={() => router.push('/venue/form')} testID="add-facility" />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Tournaments" icon={Trophy} variant="secondary" size="md" onPress={() => router.push('/tournaments')} testID="open-tournaments" />
        </View>
      </View>
      {data ? (
        data.length ? (
          data.map((f) => <VenueCard key={f.id} facility={f} />)
        ) : (
          <EmptyState icon={Building2} title="No facilities yet" message="Add your first facility. Players see it once an admin approves it." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
