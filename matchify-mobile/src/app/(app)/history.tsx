import { router } from 'expo-router';
import { History as HistoryIcon } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useMatches, useMyBookings } from '@/api/queries';
import type { Booking, MatchSummary } from '@/api/types';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatPKR, formatTimeRange, pkDate } from '@/lib/format';

const attendance: Record<NonNullable<Booking['attendance']>, { label: string; tone: 'success' | 'danger' | 'neutral' } | null> = {
  present: { label: 'Turned up', tone: 'success' },
  absent: { label: 'No-show', tone: 'danger' },
  upcoming: null,
  not_marked: { label: 'Not marked', tone: 'neutral' },
};
const statusTone = { completed: 'success', cancelled: 'danger', confirmed: 'info', pending: 'warning' } as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card style={{ flex: 1, gap: 2 }}>
      <Text variant="stat">{value}</Text>
      <Text variant="small" color="textMuted">
        {label}
      </Text>
    </Card>
  );
}

/** Everything a player has played: past bookings and matches (website: History). */
export default function History() {
  const [tab, setTab] = useState<'bookings' | 'matches'>('bookings');
  const bookings = useMyBookings(true);
  const matches = useMatches('mine');
  const today = pkDate(0);
  const past = (bookings.data ?? []).filter((b) => b.booking_date < today || b.status === 'completed' || b.status === 'cancelled').sort((a, b) => `${b.booking_date}${b.start_time}`.localeCompare(`${a.booking_date}${a.start_time}`));
  const played = past.filter((b) => b.status === 'completed');
  const pastMatches: MatchSummary[] = (matches.data?.pages.flatMap((p) => p.data) ?? []).filter((m) => m.lifecycle !== 'scheduled' || m.date < today);
  const refetch = () => Promise.all([bookings.refetch(), matches.refetch()]);
  return (
    <Screen onRefresh={refetch}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat label="Games played" value={played.length} />
        <Stat label="Spent on courts" value={formatPKR(played.reduce((s, b) => s + b.total_amount, 0))} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat label="No-shows" value={past.filter((b) => b.attendance === 'absent').length} />
        <Stat label="Matches" value={pastMatches.filter((m) => m.lifecycle === 'completed').length} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label="Bookings" selected={tab === 'bookings'} onPress={() => setTab('bookings')} />
        <Chip label="Matches" selected={tab === 'matches'} onPress={() => setTab('matches')} />
      </View>
      {tab === 'bookings' ? (
        bookings.data ? (
          past.length ? (
            past.map((b) => {
              const a = b.attendance ? attendance[b.attendance] : null;
              return (
                <Card key={b.id} onPress={() => router.push(`/booking/${b.id}`)} label={`${b.facilityName}, ${b.courtName}`} style={{ gap: 5 }}>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Badge label={b.status[0]!.toUpperCase() + b.status.slice(1)} tone={statusTone[b.status]} />
                    {a && <Badge label={a.label} tone={a.tone} />}
                  </View>
                  <Text variant="strong">
                    {b.facilityName} · {b.courtName}
                  </Text>
                  <Text variant="small" color="textMuted">
                    {b.sportName} · {formatDay(b.booking_date)} · {formatTimeRange(b.start_time, b.end_time)} · {formatPKR(b.total_amount)}
                  </Text>
                </Card>
              );
            })
          ) : (
            <EmptyState icon={HistoryIcon} title="No past bookings" message="Games you’ve booked show up here after they’re played." />
          )
        ) : bookings.error ? (
          <ErrorState error={bookings.error} onRetry={() => void bookings.refetch()} />
        ) : (
          <LoadingCards />
        )
      ) : matches.data ? (
        pastMatches.length ? (
          pastMatches.map((m) => (
            <Card key={m.id} onPress={() => router.push(`/match/${m.id}`)} label={m.title} style={{ gap: 5 }}>
              <Badge label={m.lifecycle === 'cancelled' ? 'Cancelled' : 'Played'} tone={m.lifecycle === 'cancelled' ? 'danger' : 'success'} />
              <Text variant="strong">{m.title}</Text>
              <Text variant="small" color="textMuted">
                {m.sportName} · {m.facilityName} · {formatDay(m.date)} · {m.playersCount} players
              </Text>
            </Card>
          ))
        ) : (
          <EmptyState icon={HistoryIcon} title="No past matches" message="Matches you organised or joined show up here once they’re over." />
        )
      ) : matches.error ? (
        <ErrorState error={matches.error} onRetry={() => void matches.refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
