import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/layouts/AppLayout';
import { AuthLayout } from '@/layouts/AuthLayout';
import { VenueLayout } from '@/layouts/PublicLayout';
import { LoadingState } from '@/components/ui/LoadingState';
import { ProtectedRoute, RoleRoute } from '@/components/auth/ProtectedRoute';
import { DashboardRouter } from '@/pages/dashboard/DashboardRouter';

const Landing = lazy(() => import('@/pages/landing/Landing').then((m) => ({ default: m.Landing })));
const NotFound = lazy(() => import('@/pages/errors/NotFound').then((m) => ({ default: m.NotFound })));

const Login = lazy(() => import('@/pages/auth/Login').then((m) => ({ default: m.Login })));
const Register = lazy(() => import('@/pages/auth/Register').then((m) => ({ default: m.Register })));
const ForgotPassword = lazy(() =>
  import('@/pages/auth/ForgotPassword').then((m) => ({ default: m.ForgotPassword }))
);
const VerifyEmail = lazy(() => import('@/pages/auth/VerifyEmail').then((m) => ({ default: m.VerifyEmail })));
const ResetPassword = lazy(() =>
  import('@/pages/auth/ResetPassword').then((m) => ({ default: m.ResetPassword }))
);

const Facilities = lazy(() =>
  import('@/pages/facilities/Facilities').then((m) => ({ default: m.Facilities }))
);
const FacilityWorkspace = lazy(() =>
  import('@/pages/facilities/FacilityWorkspace').then((m) => ({ default: m.FacilityWorkspace }))
);
const Courts = lazy(() => import('@/pages/courts/Courts').then((m) => ({ default: m.Courts })));
const Slots = lazy(() => import('@/pages/slots/Slots').then((m) => ({ default: m.Slots })));
const Schedule = lazy(() => import('@/pages/schedule/Schedule').then((m) => ({ default: m.Schedule })));
const Bookings = lazy(() => import('@/pages/bookings/Bookings').then((m) => ({ default: m.Bookings })));
const Payments = lazy(() => import('@/pages/payments/Payments').then((m) => ({ default: m.Payments })));
const Analytics = lazy(() => import('@/pages/analytics/Analytics').then((m) => ({ default: m.Analytics })));
const Reports = lazy(() => import('@/pages/reports/Reports').then((m) => ({ default: m.Reports })));
const Pricing = lazy(() => import('@/pages/pricing/Pricing').then((m) => ({ default: m.Pricing })));
const Staff = lazy(() => import('@/pages/staff/Staff').then((m) => ({ default: m.Staff })));
const Notifications = lazy(() =>
  import('@/pages/notifications/Notifications').then((m) => ({ default: m.Notifications }))
);
const Discover = lazy(() => import('@/pages/discover/Discover').then((m) => ({ default: m.Discover })));
const FacilityDetail = lazy(() =>
  import('@/pages/discover/FacilityDetail').then((m) => ({ default: m.FacilityDetail }))
);
const Explore = lazy(() => import('@/pages/explore/Explore').then((m) => ({ default: m.Explore })));
const ExploreDetail = lazy(() => import('@/pages/explore/ExploreDetail').then((m) => ({ default: m.ExploreDetail })));
const BookFlow = lazy(() => import('@/pages/booking/BookFlow').then((m) => ({ default: m.BookFlow })));
const MyBookings = lazy(() => import('@/pages/booking/MyBookings').then((m) => ({ default: m.MyBookings })));
const Matches = lazy(() => import('@/pages/matches/Matches').then((m) => ({ default: m.Matches })));
const MatchDetailPage = lazy(() =>
  import('@/pages/matches/MatchDetailPage').then((m) => ({ default: m.MatchDetailPage }))
);
const Teams = lazy(() => import('@/pages/teams/Teams').then((m) => ({ default: m.Teams })));
const TeamDetailPage = lazy(() =>
  import('@/pages/teams/TeamDetailPage').then((m) => ({ default: m.TeamDetailPage }))
);
const PlayerProfilePage = lazy(() =>
  import('@/pages/profile/PlayerProfilePage').then((m) => ({ default: m.PlayerProfilePage }))
);
const Tournaments = lazy(() => import('@/pages/tournaments/Tournaments').then((m) => ({ default: m.Tournaments })));
const TournamentDetailPage = lazy(() =>
  import('@/pages/tournaments/TournamentDetailPage').then((m) => ({ default: m.TournamentDetailPage }))
);
const AdminUsers = lazy(() => import('@/pages/admin/AdminUsers').then((m) => ({ default: m.AdminUsers })));
const AdminFacilities = lazy(() => import('@/pages/admin/AdminFacilities').then((m) => ({ default: m.AdminFacilities })));
const AdminReviews = lazy(() => import('@/pages/admin/AdminReviews').then((m) => ({ default: m.AdminReviews })));
const Recommendations = lazy(() => import('@/pages/recommendations/Recommendations').then((m) => ({ default: m.Recommendations })));
const Scoring = lazy(() => import('@/pages/scoring/Scoring').then((m) => ({ default: m.Scoring })));
const Rivals = lazy(() => import('@/pages/rivals/Rivals').then((m) => ({ default: m.Rivals })));
const Support = lazy(() => import('@/pages/support/Support').then((m) => ({ default: m.Support })));
const AdminAi = lazy(() => import('@/pages/admin/AdminAi').then((m) => ({ default: m.AdminAi })));
const AdminAdmins = lazy(() => import('@/pages/admin/AdminAdmins').then((m) => ({ default: m.AdminAdmins })));
const AdminPolicies = lazy(() => import('@/pages/admin/AdminPolicies').then((m) => ({ default: m.AdminPolicies })));
const Players = lazy(() => import('@/pages/players/Players').then((m) => ({ default: m.Players })));
const Events = lazy(() => import('@/pages/events/Events').then((m) => ({ default: m.Events })));
const History = lazy(() => import('@/pages/history/History').then((m) => ({ default: m.History })));
const HowAiWorks = lazy(() => import('@/pages/ai/HowAiWorks').then((m) => ({ default: m.HowAiWorks })));
const Adverts = lazy(() => import('@/pages/adverts/Adverts').then((m) => ({ default: m.Adverts })));
const AdminAdverts = lazy(() => import('@/pages/admin/AdminAdverts').then((m) => ({ default: m.AdminAdverts })));
const Settings = lazy(() => import('@/pages/settings/Settings').then((m) => ({ default: m.Settings })));

export function AppRoutes() {
  return (
    <Suspense fallback={<LoadingState />}>
      <Routes>
        <Route path="/" element={<Landing />} />

        <Route element={<AuthLayout />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
        </Route>

        {/* Venues are public and read-only for anyone: booking (/book), reviews and accounts stay behind sign-in. */}
        <Route element={<VenueLayout />}>
          <Route path="/discover" element={<Discover />} />
          <Route path="/discover/:id" element={<FacilityDetail />} />
          {/* Places found on public map data: read-only, never bookable, kept apart from venues. */}
          <Route path="/explore" element={<Explore />} />
          <Route path="/explore/:id" element={<ExploreDetail />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<DashboardRouter />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/settings/*" element={<Settings />} />
            <Route path="/players" element={<Players />} />
            <Route path="/players/:id" element={<PlayerProfilePage />} />
            <Route path="/how-ai-works" element={<HowAiWorks />} />
            <Route path="/support" element={<Support />} />

            <Route element={<RoleRoute allow={['player', 'team_captain', 'ground_owner']} />}>
              <Route path="/tournaments" element={<Tournaments />} />
              <Route path="/tournaments/:id" element={<TournamentDetailPage />} />
            </Route>

            <Route element={<RoleRoute allow={['player', 'team_captain']} />}>
              <Route path="/book/:id" element={<BookFlow />} />
              <Route path="/matches" element={<Matches />} />
              <Route path="/matches/:id" element={<MatchDetailPage />} />
              <Route path="/teams" element={<Teams />} />
              <Route path="/teams/:id" element={<TeamDetailPage />} />
              <Route path="/my-bookings" element={<MyBookings />} />
              <Route path="/rivals" element={<Rivals />} />
              <Route path="/scoring" element={<Scoring />} />
              <Route path="/events" element={<Events />} />
              <Route path="/history" element={<History />} />
              <Route path="/recommendations" element={<Recommendations />} />
            </Route>

            <Route element={<RoleRoute allow={['admin']} />}>
              <Route path="/admin/users" element={<AdminUsers />} />
              <Route path="/admin/facilities" element={<AdminFacilities />} />
              <Route path="/admin/reviews" element={<AdminReviews />} />
              <Route path="/admin/ai" element={<AdminAi />} />
              <Route path="/admin/adverts" element={<AdminAdverts />} />
              <Route path="/admin/policies" element={<AdminPolicies />} />
              <Route path="/admin/admins" element={<AdminAdmins />} />
            </Route>

            <Route element={<RoleRoute allow={['ground_owner']} />}>
              <Route path="/facilities" element={<Facilities />} />
              <Route path="/facilities/:id" element={<FacilityWorkspace />} />
              <Route path="/courts" element={<Courts />} />
              <Route path="/slots" element={<Slots />} />
              <Route path="/payments/*" element={<Payments />} />
              <Route path="/pricing" element={<Pricing />} />
              <Route path="/staff" element={<Staff />} />
              <Route path="/adverts" element={<Adverts />} />
            </Route>

            {/* Owners and their front-desk staff */}
            <Route element={<RoleRoute allow={['ground_owner', 'facility_staff']} />}>
              <Route path="/schedule" element={<Schedule />} />
              <Route path="/bookings/*" element={<Bookings />} />
            </Route>

            <Route element={<RoleRoute allow={['ground_owner', 'admin']} />}>
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/reports" element={<Reports />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
