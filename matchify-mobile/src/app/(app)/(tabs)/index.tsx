import { useIsFocused, router } from 'expo-router';
import { CalendarDays, Compass, MapPin } from 'lucide-react-native';
import { View } from 'react-native';
import { homeFor, useAdminOverview, useOwnerDashboard, usePlayerDashboard, useVenueBookings } from '@/api/queries';
import { useUser } from '@/auth/session';
import { BookingBadge, BookingCard, MatchCard, Meta, Stats } from '@/components/cards/cards';
import { AdvertStrip, UpcomingEvents } from '@/components/home/HomeExtras';
import { HomeHeader } from '@/components/home/HomeHeader';
import { PushPrompt, VerifyEmailReminder } from '@/components/home/Reminders';
import { Button } from '@/components/ui/Button';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatPKR } from '@/lib/format';

/** The same start for every role; what follows depends on what they do on Matchify. */
function Top({ subtitle }: { subtitle: string }) {
  const { full_name } = useUser();
  return (
    <>
      <HomeHeader />
      <PageTitle title={`Hi, ${full_name.split(' ')[0]}`} subtitle={subtitle} />
      <VerifyEmailReminder />
      {/* Mounted only while looking at it, so the question doesn't appear behind another screen. */}
      {useIsFocused() && <PushPrompt />}
    </>
  );
}

function PlayerHome() {
  const { data, error, refetch } = usePlayerDashboard(useUser().id);
  return (
    <Screen top onRefresh={refetch}>
      <Top subtitle="Ready for your next game?" />
      {data ? (
        <>
          <View style={{ gap: 10 }}>
            <Text variant="heading">Up next</Text>
            {data.upcomingBooking && <BookingCard booking={data.upcomingBooking} />}
            {data.upcomingMatch && <MatchCard match={data.upcomingMatch} />}
            {!data.upcomingBooking && !data.upcomingMatch && (
              <Card>
                <EmptyState icon={Compass} title="Nothing planned yet" message="Find a court near you, or join a match that needs players." action={{ label: 'Discover venues', onPress: () => router.navigate('/discover') }} />
              </Card>
            )}
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="For you" variant="secondary" size="md" onPress={() => router.push('/for-you')} testID="open-for-you" />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Rivals" variant="secondary" size="md" onPress={() => router.push('/rivals')} />
            </View>
          </View>
          <AdvertStrip />
          <UpcomingEvents />
          <View style={{ gap: 10 }}>
            <Text variant="heading">Your season</Text>
            <Stats
              items={[
                { label: 'Games played', value: data.stats.gamesPlayed },
                { label: 'Upcoming matches', value: data.stats.upcomingMatches },
                { label: 'Bookings', value: data.stats.totalBookings },
                { label: 'Teams', value: data.stats.teams },
              ]}
            />
          </View>
        </>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}

function OwnerHome() {
  const { data, error, refetch } = useOwnerDashboard();
  return (
    <Screen top onRefresh={refetch}>
      <Top subtitle="Here’s how your facilities are doing today." />
      {data ? (
        <>
          {data.stats.pendingRequests > 0 && (
            <Notice tone="warning">
              {data.stats.pendingRequests} {data.stats.pendingRequests === 1 ? 'booking is' : 'bookings are'} waiting for you to confirm.
            </Notice>
          )}
          <Stats
            items={[
              { label: 'Revenue today', value: formatPKR(data.stats.revenueToday) },
              { label: 'Bookings today', value: data.stats.bookingsToday },
              { label: 'Occupancy', value: `${Math.round(data.stats.occupancyToday)}%` },
              { label: 'Slots still open', value: data.stats.availableSlotsToday },
            ]}
          />
          <View style={{ gap: 10 }}>
            <Text variant="heading">Today’s bookings</Text>
            {data.todaysBookings.items.map((b) => (
              <Card key={b.id} onPress={() => router.push(`/booking/${b.id}`)} label={`${b.customerName}, ${b.time}`} style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                  <Text variant="strong" style={{ flex: 1 }}>
                    {b.customerName}
                  </Text>
                  <BookingBadge status={b.status} />
                </View>
                <Meta icon={CalendarDays}>{b.time}</Meta>
                <Meta icon={MapPin}>
                  {b.facilityName} · {b.courtName}
                </Meta>
              </Card>
            ))}
            {data.todaysBookings.items.length === 0 && (
              <Card>
                <EmptyState icon={CalendarDays} title="No bookings today" message="New bookings show up here as they come in." />
              </Card>
            )}
          </View>
        </>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}

function StaffHome() {
  const { data, error, refetch } = useVenueBookings('confirmed', true);
  const bookings = data?.pages[0]?.data.slice(0, 5);
  return (
    <Screen top onRefresh={refetch}>
      <Top subtitle="The latest bookings at your front desk." />
      {bookings ? (
        bookings.length ? (
          bookings.map((b) => <BookingCard key={b.id} booking={b} venue />)
        ) : (
          <Card>
            <EmptyState icon={CalendarDays} title="No bookings yet" message="Confirmed bookings show up here." />
          </Card>
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}

function AdminHome() {
  const { data, error, refetch } = useAdminOverview();
  return (
    <Screen top onRefresh={refetch}>
      <Top subtitle="The platform at a glance." />
      {data ? (
        <>
          <Stats
            items={[
              { label: 'Active users', value: data.stats.totalUsers },
              { label: 'Facilities', value: data.stats.totalFacilities },
              { label: 'Bookings this month', value: data.stats.bookingsThisMonth },
              { label: 'Revenue this month', value: formatPKR(data.stats.platformRevenue) },
            ]}
          />
          {!!data.stats.pendingFacilities && (
            <Notice tone="warning" action={<Button label="Review now" variant="secondary" size="md" style={{ alignSelf: 'flex-start' }} onPress={() => router.navigate('/approvals')} />}>
              {data.stats.pendingFacilities} {data.stats.pendingFacilities === 1 ? 'facility is' : 'facilities are'} waiting for approval.
            </Notice>
          )}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="Analytics" variant="secondary" size="md" onPress={() => router.push('/insights')} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Reviews" variant="secondary" size="md" onPress={() => router.push('/moderation')} />
            </View>
          </View>
        </>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}

const HOMES = { player: PlayerHome, owner: OwnerHome, staff: StaffHome, admin: AdminHome };

export default function Home() {
  const Current = HOMES[homeFor(useUser().role)];
  return <Current />;
}
