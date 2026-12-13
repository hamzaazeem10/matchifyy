import { router } from 'expo-router';
import { CalendarX } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMyBookings, useVenueBookings } from '@/api/queries';
import type { Booking, BookingStatus } from '@/api/types';
import { useUser } from '@/auth/session';
import { BookingCard } from '@/components/cards/cards';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle, usePullRefresh } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip } from '@/components/ui/Surface';
import { isAdmin, worksFacility } from '@/lib/roles';

const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed';

function MyBookings() {
  const insets = useSafeAreaInsets();
  const [upcoming, setUpcoming] = useState(true);
  const { data, error, refetch } = useMyBookings(true);
  const refresh = usePullRefresh(refetch);
  const when = (b: Booking) => `${b.booking_date} ${b.start_time}`;
  // Upcoming: the next one first. Past: the latest first.
  const list = data?.filter((b) => isOpen(b) === upcoming).sort((a, b) => when(a).localeCompare(when(b)) * (upcoming ? 1 : -1));
  return (
    <FlatList
      data={list ?? []}
      keyExtractor={(b) => b.id}
      renderItem={({ item }) => <BookingCard booking={item} />}
      refreshControl={refresh}
      contentContainerStyle={{ padding: 18, paddingTop: insets.top + 16, paddingBottom: 28, gap: 13 }}
      ListHeaderComponent={
        <View style={{ gap: 14, marginBottom: 4 }}>
          <PageTitle title="My bookings" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label="Upcoming" selected={upcoming} onPress={() => setUpcoming(true)} />
            <Chip label="Past" selected={!upcoming} onPress={() => setUpcoming(false)} />
          </View>
        </View>
      }
      ListEmptyComponent={
        data ? (
          <EmptyState
            icon={CalendarX}
            title={upcoming ? 'No upcoming bookings' : 'No past bookings'}
            message={upcoming ? 'Courts you book show up here.' : 'Finished and cancelled bookings show up here.'}
            action={upcoming ? { label: 'Discover venues', onPress: () => router.navigate('/discover') } : undefined}
          />
        ) : error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <LoadingCards />
        )
      }
    />
  );
}

const FILTERS: { key: BookingStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

function VenueBookings({ admin }: { admin: boolean }) {
  const [status, setStatus] = useState<BookingStatus | 'all'>('all');
  const query = useVenueBookings(status, true);
  const counts = query.data?.pages[0]?.counts;
  return (
    <PagedList
      query={query}
      renderItem={(b) => <BookingCard booking={b} venue />}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle title="Bookings" subtitle={admin ? 'Every booking on Matchify' : 'Everything booked at your facilities'} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={counts ? `${f.label} (${counts[f.key]})` : f.label} selected={status === f.key} onPress={() => setStatus(f.key)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={<EmptyState icon={CalendarX} title="No bookings here" message="Bookings with this status show up here." />}
    />
  );
}

export default function Bookings() {
  const { role } = useUser();
  return worksFacility(role) || isAdmin(role) ? <VenueBookings admin={isAdmin(role)} /> : <MyBookings />;
}
