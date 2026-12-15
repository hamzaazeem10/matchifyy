import { View } from 'react-native';
import type { Advert } from '@/api/more';
import { Badge, Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay } from '@/lib/format';

export const advertDates = (a: Pick<Advert, 'startsOn' | 'endsOn'>) => (a.startsOn === a.endsOn ? formatDay(a.startsOn) : `${formatDay(a.startsOn)} to ${formatDay(a.endsOn)}`);

export function advertState(a: Advert): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' } {
  if (a.status === 'withdrawn') return { label: 'Withdrawn', tone: 'neutral' };
  if (a.status === 'rejected') return { label: 'Not approved', tone: 'danger' };
  if (a.status === 'pending') return { label: 'Waiting for approval', tone: 'warning' };
  if (a.ended) return { label: 'Ended', tone: 'neutral' };
  return a.running ? { label: 'Showing now', tone: 'success' } : { label: 'Approved, starts later', tone: 'info' };
}

/** An advert as its author or an admin sees it. */
export function AdvertCard({ a, children, showAuthor }: { a: Advert; children?: React.ReactNode; showAuthor?: boolean }) {
  const state = advertState(a);
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Badge label={state.label} tone={state.tone} />
        {!!a.facilityName && <Badge label={a.facilityName} tone="brand" />}
      </View>
      <Text variant="strong">{a.title}</Text>
      <Text variant="small" color="textMuted">
        {a.body}
      </Text>
      <Text variant="small" color="textFaint">
        {advertDates(a)}
        {showAuthor ? ` · by ${a.authorName}` : ''}
        {a.linkUrl ? ` · ${a.linkUrl}` : ''}
      </Text>
      {!!a.reason && (a.status === 'rejected' || a.status === 'pending') && <Notice tone="warning">{a.reason}</Notice>}
      {children}
    </Card>
  );
}
