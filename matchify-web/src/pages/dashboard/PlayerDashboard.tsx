import { useEffect, useState } from 'react';
import { Activity, CalendarCheck, Trophy, Users, Wallet } from 'lucide-react';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHero } from '@/components/ui/PageHero';
import { HERO_IMAGE } from '@/utils/sportImages';
import { Skeleton } from '@/components/ui/Skeleton';
import { UpcomingBookingCard } from '@/components/player/UpcomingBookingCard';
import { UpcomingMatchCard } from '@/components/player/UpcomingMatchCard';
import { PlayerActivityFeed } from '@/components/player/PlayerActivityFeed';
import { PlayerPerformanceChart } from '@/components/player/PlayerPerformanceChart';
import { RecommendedFacilities } from '@/components/player/RecommendedFacilities';
import { SmartSuggestions } from '@/components/ai/SmartSuggestions';
import { InjuryRiskCard } from '@/components/ai/InjuryRisk';
import { AdvertStrip } from '@/components/adverts/AdvertStrip';
import { UpcomingEventsCard } from '@/components/events/UpcomingEventsCard';
import { aiService } from '@/services/aiService';
import { useAuth } from '@/hooks/useAuth';
import { playerService } from '@/services/playerService';
import { discoveryService } from '@/services/discoveryService';
import { formatPKR } from '@/utils/formatters';
import type { DiscoverFacility, PlayerDashboardData } from '@/types';

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: PlayerDashboardData; facilities: DiscoverFacility[]; reasons?: Record<string, string[]> };

export function PlayerDashboard() {
  const { user } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!user) return;
    // Personal recommendations; if they can't be worked out, the top-rated facilities instead.
    const picks = aiService
      .recommendations()
      .then((recs) => (recs.length >= 3 ? { facilities: recs.slice(0, 3).map((r) => r.facility), reasons: Object.fromEntries(recs.map((r) => [r.facility.id, r.reasons])) } : Promise.reject(new Error('few'))))
      .catch(() => discoveryService.search({ sort: 'rating', pageSize: 3 }).then((top) => ({ facilities: top.data, reasons: undefined })));
    Promise.all([playerService.getDashboard(user), picks])
      .then(([data, top]) => active && setState({ status: 'ready', data, facilities: top.facilities, reasons: top.reasons }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [user, attempt]);

  function retry() {
    setState({ status: 'loading' });
    setAttempt((a) => a + 1);
  }

  const firstName = (user?.full_name ?? 'there').split(' ')[0];

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        eyebrow="Game day"
        title={<>Welcome back, {firstName}</>}
        subtitle="Here’s your game day overview."
        image={HERO_IMAGE}
        actions={[
          { label: 'Book a court', to: '/discover', primary: true },
          { label: 'Join a match', to: '/matches' },
        ]}
      />

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load your dashboard" onRetry={retry} />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Skeleton className="h-72" />
            <Skeleton className="h-72" />
          </div>
        </div>
      ) : (
        <>
          <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <AnimatedStatCard label="Total bookings" target={state.data.stats.totalBookings} icon={CalendarCheck} helperText="All time" />
            <AnimatedStatCard label="Upcoming matches" target={state.data.stats.upcomingMatches} icon={Users} helperText="Next 7 days" />
            <AnimatedStatCard label="Games played" target={state.data.stats.gamesPlayed} icon={Activity} helperText="Across all sports" />
            <AnimatedStatCard label="Amount spent" target={state.data.stats.amountSpent} format={formatPKR} icon={Wallet} helperText="On court bookings" />
            <AnimatedStatCard label="Teams" target={state.data.stats.teams} icon={Users} helperText="Teams you belong to" />
            <AnimatedStatCard label="Win rate" target={state.data.stats.winRate} format={(n) => `${n}%`} icon={Trophy} helperText="Your teams’ record" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <UpcomingBookingCard booking={state.data.upcomingBooking} />
            <UpcomingMatchCard match={state.data.upcomingMatch} />
          </div>

          <UpcomingEventsCard />

          <AdvertStrip />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <SmartSuggestions />
            <InjuryRiskCard />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <PlayerPerformanceChart data={state.data.performance} />
            </div>
            <PlayerActivityFeed items={state.data.activity} />
          </div>

          <RecommendedFacilities facilities={state.facilities} reasons={state.reasons} />
        </>
      )}
    </div>
  );
}
