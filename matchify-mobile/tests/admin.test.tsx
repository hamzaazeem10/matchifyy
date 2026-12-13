import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import People from '@/app/(app)/(tabs)/people';
import Approvals from '@/app/(app)/(tabs)/approvals';
import BookingScreen from '@/app/(app)/booking/[id]';
import Insights from '@/app/(app)/insights';
import Moderation from '@/app/(app)/moderation';
import type { AuthUser, Booking } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { pkDate } from '@/lib/format';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, resetApi, sessionFor } from './support/api';

// These screens load several things at once; slow CI machines need more than the default second.
configure({ asyncUtilTimeout: 5000 });

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const fade = { duration: () => fade, reduceMotion: () => undefined };
  return {
    __esModule: true,
    default: { View },
    FadeInDown: fade,
    FadeOutDown: fade,
    ReduceMotion: { System: 'system' },
    useReducedMotion: () => true,
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: () => ({}),
    withRepeat: (v: unknown) => v,
    withTiming: (v: unknown) => v,
  };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));


const show = async (element: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ToastProvider>{element}</ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
};

// Answers the destructive button of every confirmation dialog.
jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());

const admin: AuthUser = { id: '1', full_name: 'Ayesha Admin', email: 'admin@matchify.pk', role: 'admin', email_verified: true };
const owner: AuthUser = { id: '3', full_name: 'Owais Owner', email: 'owner@gmail.com', role: 'ground_owner', email_verified: true };

beforeEach(async () => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  mockParams = {};
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

const page = <T,>(data: T[], extra: object = {}) => ({ data, page: 1, pageSize: 20, total: data.length, totalPages: 1, ...extra });
const person = (over: object = {}) => ({ id: '20', fullName: 'Sara Ali', email: 'sara@gmail.com', role: 'player', joinedAt: new Date().toISOString(), status: 'active', bookingsCount: 3, matchesCount: 1, ...over });

describe('people', () => {
  it('suspends only with a reason, and reinstates', async () => {
    await session.start(sessionFor(1, admin));
    answer('GET /admin/users?role=all&status=all&page=1&pageSize=20', {
      json: page([person(), person({ id: '21', fullName: 'Bilal Khan', status: 'suspended', suspension: { reason: 'Abusive messages to venues', at: new Date().toISOString() } }), person({ id: '1', fullName: 'Ayesha Admin', role: 'admin' })]),
    });
    answer('PATCH /admin/users/20/suspension', { json: person({ status: 'suspended' }) });
    answer('PATCH /admin/users/21/suspension', { json: person({ id: '21', status: 'active' }) });
    await show(<People />);
    expect(await screen.findByText('Sara Ali')).toBeTruthy();
    // Admins (and you) can't be suspended, so the button isn't there.
    expect(screen.queryByTestId('suspend-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('suspend-20'));
    await fireEvent.changeText(screen.getByLabelText('Why? They see this when they try to sign in.'), 'Spam');
    await fireEvent.press(screen.getByTestId('confirm-suspend-20'));
    expect(await screen.findByText(/Give a reason \(at least 10 characters\)/)).toBeTruthy();
    expect(callsTo('PATCH /admin/users/20/suspension')).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Why? They see this when they try to sign in.'), 'Repeated no-shows and fake bookings');
    await fireEvent.press(screen.getByTestId('confirm-suspend-20'));
    await waitFor(() => expect(callsTo('PATCH /admin/users/20/suspension')[0]!.body).toEqual({ suspended: true, reason: 'Repeated no-shows and fake bookings' }));
    await fireEvent.press(screen.getByTestId('reinstate-21'));
    await waitFor(() => expect(callsTo('PATCH /admin/users/21/suspension')[0]!.body).toEqual({ suspended: false }));
  });

  it('searches and filters by role', async () => {
    await session.start(sessionFor(1, admin));
    answer('GET /admin/users?role=all&status=all&page=1&pageSize=20', { json: page([person()]) });
    answer('GET /admin/users?role=ground_owner&status=all&page=1&pageSize=20', { json: page([]) });
    answer('GET /admin/users?role=ground_owner&status=all&page=1&pageSize=20&search=owais', { json: page([person({ id: '3', fullName: 'Owais Owner', role: 'ground_owner' })]) });
    await show(<People />);
    await screen.findByText('Sara Ali');
    await fireEvent.press(screen.getByText('Ground Owner'));
    expect(await screen.findByText('Nobody here')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Search'), 'owais');
    await fireEvent(screen.getByLabelText('Search'), 'submitEditing');
    expect(await screen.findByText('Owais Owner')).toBeTruthy();
  });
});

describe('facilities', () => {
  const row = (over: object = {}) => ({ id: '12', name: 'Arena One', ownerId: '3', ownerName: 'Owais Owner', city: 'Islamabad', status: 'active', approval: 'approved', submittedAt: new Date().toISOString(), courtsCount: 2, rating: 4.5, ...over });

  it('hides an approved facility from players, and reopens a closed one', async () => {
    await session.start(sessionFor(1, admin));
    answer('GET /admin/facilities?approval=pending&page=1&pageSize=20', { json: page([], { pendingCount: 0 }) });
    answer('GET /admin/facilities?approval=approved&page=1&pageSize=20', {
      json: page([row(), row({ id: '13', name: 'Closed Court', status: 'inactive', hiddenReason: 'closed' })], { pendingCount: 0 }),
    });
    answer('PATCH /admin/facilities/12/status', { json: row({ status: 'inactive' }) });
    answer('PATCH /admin/facilities/13/status', { json: row({ id: '13', status: 'active' }) });
    await show(<Approvals />);
    expect(await screen.findByText('Nothing waiting')).toBeTruthy();
    await fireEvent.press(screen.getByText('Approved'));
    expect(await screen.findByText('Hidden: closed')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('hide-12'));
    await waitFor(() => expect(callsTo('PATCH /admin/facilities/12/status')[0]!.body).toEqual({ status: 'inactive' }));
    await fireEvent.press(screen.getByTestId('reopen-13'));
    await waitFor(() => expect(callsTo('PATCH /admin/facilities/13/status')[0]!.body).toEqual({ status: 'active' }));
  });
});

describe('reviews', () => {
  it('removes a review after confirming', async () => {
    await session.start(sessionFor(1, admin));
    const review = { id: '5', kind: 'player', subjectName: 'Sara Ali', reviewerName: 'Bilal Khan', rating: 1, comment: 'Rude', createdAt: new Date().toISOString() };
    answer('GET /admin/reviews?kind=all&page=1&pageSize=20', { json: page([review]) });
    answer('GET /admin/reviews?kind=all&page=1&pageSize=20&maxRating=2', { json: page([review]) });
    answer('DELETE /admin/player-reviews/5', { json: { success: true } });
    await show(<Moderation />);
    expect(await screen.findByText('Rude')).toBeTruthy();
    await fireEvent.press(screen.getByText('1 or 2 stars'));
    await waitFor(() => expect(callsTo('GET /admin/reviews?kind=all&page=1&pageSize=20&maxRating=2')).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('remove-player-5'));
    await waitFor(() => expect(callsTo('DELETE /admin/player-reviews/5')).toHaveLength(1));
  });
});

describe('attendance correction', () => {
  const booking = (over: Partial<Booking> = {}): Booking => ({
    id: '41', reference: 'BK-10041', status: 'completed', total_amount: 3000, booking_date: '2026-11-01', start_time: '18:00', end_time: '19:00',
    player_name: 'Sara Ali', playerPhone: '', ground_id: '5', facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal', payment: { status: 'paid', method: 'wallet', amount: 3000 },
    attendance: 'absent',
    ...over,
  });

  it('an admin changes a no-show to turned up, weeks later', async () => {
    await session.start(sessionFor(1, admin));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: booking() });
    answer('PUT /bookings/41/attendance', { json: booking({ attendance: 'present' }) });
    await show(<BookingScreen />);
    expect(await screen.findByText(/Admins can change it after the 7 days/)).toBeTruthy();
    // Admins correct attendance only: no confirming, collecting or cancelling.
    expect(screen.queryByText('Cancel booking')).toBeNull();
    await fireEvent.press(screen.getByTestId('admin-present'));
    await waitFor(() => expect(callsTo('PUT /bookings/41/attendance')[0]!.body).toEqual({ status: 'present' }));
  });
});

describe('analytics', () => {
  const report = (over: object = {}) => ({
    range: { from: pkDate(-29), to: pkDate(), days: 30 },
    kpis: { totalBookings: 12, revenue: 36000, utilization: 41.5, bookedHours: 12, availableHours: 29, cancellationRate: 8.3, activePlayers: 7 },
    statusBreakdown: { pending: 0, confirmed: 2, completed: 9, cancelled: 1 },
    trend: [],
    peakHours: [{ hour: 18, label: '6:00 PM', bookings: 5 }, { hour: 19, label: '7:00 PM', bookings: 3 }],
    peakDays: [{ day: 'Mon', bookings: 1 }, { day: 'Sat', bookings: 6 }],
    courts: [{ courtId: '1', name: 'Court A', facilityName: 'Arena One', sportName: 'Futsal', bookings: 8, revenue: 24000, utilization: 55 }],
    sports: [{ sportId: 'futsal', name: 'Futsal', bookings: 11, revenue: 36000, share: 100 }],
    customers: { newPlayers: 3, returningPlayers: 4, topPlayers: [] },
    highlights: { busiestDay: 'Sat', busiestHour: '6:00 PM', topCourt: 'Court A (Arena One)' },
    ...over,
  });

  it('admins see the platform, user activity included', async () => {
    await session.start(sessionFor(1, admin));
    answer(`GET /analytics?from=${pkDate(-29)}&to=${pkDate()}`, { json: report({ userActivity: { newUsers: 9, activeUsers: 40, signIns: 120, newUsersByRole: { player: 8, ground_owner: 1 } } }) });
    answer(`GET /analytics?from=${pkDate(-6)}&to=${pkDate()}`, { json: report({ kpis: { ...report().kpis, totalBookings: 0 } }) });
    await show(<Insights />);
    expect(await screen.findByText('Busiest day: Sat')).toBeTruthy();
    expect(screen.getByLabelText('Court A: 55%')).toBeTruthy();
    expect(screen.getByText(/8 players, 1 ground owner/)).toBeTruthy();
    await fireEvent.press(screen.getByText('7 days'));
    expect(await screen.findByText('No bookings in this period')).toBeTruthy();
  });

  it('owners see their own venues, one at a time if they like, and no user activity', async () => {
    await session.start(sessionFor(1, owner));
    answer('GET /grounds', { json: [{ id: '5', name: 'Arena One' }, { id: '6', name: 'Arena Two' }] });
    answer(`GET /analytics?from=${pkDate(-29)}&to=${pkDate()}`, { json: report() });
    answer(`GET /analytics?from=${pkDate(-29)}&to=${pkDate()}&ground_id=6`, { json: report() });
    await show(<Insights />);
    expect(await screen.findByText('Your venues only.', { exact: false })).toBeTruthy();
    await fireEvent.press(await screen.findByText('Arena Two'));
    await waitFor(() => expect(callsTo(`GET /analytics?from=${pkDate(-29)}&to=${pkDate()}&ground_id=6`)).toHaveLength(1));
    expect(screen.queryByText('User activity')).toBeNull();
  });
});
