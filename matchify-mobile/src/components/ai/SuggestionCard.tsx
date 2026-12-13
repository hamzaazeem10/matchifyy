import { router } from 'expo-router';
import { CalendarDays, MapPin } from 'lucide-react-native';
import { View } from 'react-native';
import type { SlotSuggestion } from '@/api/ai';
import { Meta } from '@/components/cards/cards';
import { Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatKm, formatPKR, formatTimeRange } from '@/lib/format';

/** A suggested free time. Opens the venue, where the player books it with the venue's own rules shown. */
export function SuggestionCard({ s }: { s: SlotSuggestion }) {
  return (
    <Card onPress={() => router.push(`/facility/${s.facilityId}`)} label={`${s.facilityName}, ${formatDay(s.date)} ${formatTimeRange(s.startTime, s.endTime)}, ${formatPKR(s.price)}`} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {s.facilityName}
        </Text>
        <Text variant="strong" color="brand">
          {formatPKR(s.price)}
        </Text>
      </View>
      <Meta icon={CalendarDays}>
        {formatDay(s.date)} · {formatTimeRange(s.startTime, s.endTime)} · {s.courtName}
      </Meta>
      <Meta icon={MapPin}>
        {s.area}
        {s.distanceKm !== undefined ? ` · ${formatKm(s.distanceKm)} away` : ''}
      </Meta>
      {s.reasons.length > 0 && (
        <Text variant="small" color="textMuted">
          {s.reasons.join(' · ')}
        </Text>
      )}
    </Card>
  );
}
