import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import MatchScreen from '@/app/(app)/match/[id]';
import NewMatch from '@/app/(app)/match/new';
import PlayerScreen from '@/app/(app)/player/[id]';
import ReliabilityScreen from '@/app/(app)/reliability';
import FacilityScreen from '@/app/(app)/facility/[id]';
import type { Booking, MatchDetail } from '@/api/types';
import type { AuthUser } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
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

const player: AuthUser = { id: '7', full_name: 'Ahmed Khan', email: 'ahmed@gmail.com', role: 'player', email_verified: true };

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

const match = (over: Partial<MatchDetail> = {}): MatchDetail => ({
  id: '90', title: 'Evening Futsal at Arena One', sportName: 'Futsal', facilityName: 'Arena One', area: 'F-7', region: 'Islamabad', courtName: 'Court A',
  date: '2027-01-10', startTime: '18:00', endTime: '19:00', organizerName: 'Ahmed Khan', skillLevel: 'Intermediate', maxPlayers: 10, playersCount: 2, spotsLeft: 8,
  lifecycle: 'scheduled', relation: 'organizer',
  players: [{ playerId: '7', name: 'Ahmed Khan', isOrganizer: true }, { playerId: '9', name: 'Sara Ali', isOrganizer: false }],
  requests: [], invitations: [],
  ...over,
});
const booking = (over: Partial<Booking> = {}): Booking => ({
  id: '41', reference: 'BK-10041', status: 'confirmed', total_amount: 3000, booking_date: '2027-01-10', start_time: '18:00', end_time: '19:00',
  player_name: 'Ahmed Khan', playerPhone: '', ground_id: '5', facilityName: 'Arena One', courtName: 'Court A', sportName: 'Futsal', payment: { status: 'paid', method: 'wallet', amount: 3000 },
  ...over,
});

describe('organizing a match', () => {
  it('opens a match from a booking, within the court’s capacity', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { bookingId: '41' };
    answer('GET /matches/eligible-bookings', { json: [{ booking: booking(), maxCapacity: 10 }] });
    answer('POST /matches', { status: 201, json: match() });
    await show(<NewMatch />);
    await fireEvent.changeText(await screen.findByLabelText('Players in total (you included)'), '12');
    await fireEvent.press(screen.getByTestId('save-match'));
    expect(await screen.findByText('Players must be between 2 and 10, the most this court holds.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Players in total (you included)'), '8');
    await fireEvent.press(screen.getByTestId('save-match'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/match/90'));
    expect(callsTo('POST /matches')[0]!.body).toEqual({ bookingId: '41', title: 'Evening Futsal at Arena One', skillLevel: 'Intermediate', maxPlayers: 8, description: '' });
  });

  it('the organizer accepts a request and invites a suggested player', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '90' };
    answer('GET /matches/90', { json: match({ requests: [{ id: '55', playerId: '11', playerName: 'Omar Farooq', status: 'pending', createdAt: new Date().toISOString() }] }) });
    answer('GET /matches/90/suggested-players', { json: { players: [{ userId: '12', name: 'Zain Malik', skillLevel: 'Intermediate', reliabilityTier: 'Good', distanceKm: 3, score: 0.8, reasons: ['Plays Futsal at your level'] }] } });
    answer('PATCH /matches/requests/55', { json: match() });
    answer('POST /matches/90/invitations', { status: 201, json: {} });
    await show(<MatchScreen />);
    await fireEvent.press(await screen.findByTestId('accept-55'));
    await waitFor(() => expect(callsTo('PATCH /matches/requests/55')[0]!.body).toEqual({ status: 'accepted' }));
    await fireEvent.press(await screen.findByTestId('invite-12'));
    await waitFor(() => expect(callsTo('POST /matches/90/invitations')[0]!.body).toEqual({ userId: '12' }));
  });

  it('a full match can’t accept more players', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '90' };
    answer('GET /matches/90', { json: match({ spotsLeft: 0, playersCount: 10, requests: [{ id: '55', playerId: '11', playerName: 'Omar Farooq', status: 'pending', createdAt: new Date().toISOString() }] }) });
    await show(<MatchScreen />);
    expect(await screen.findByText(/The match is full/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('accept-55'));
    expect(callsTo('PATCH /matches/requests/55')).toHaveLength(0);
  });

  it('after the game the organizer marks who turned up', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '90' };
    answer('GET /matches/90', { json: match({ lifecycle: 'completed', canMarkAttendance: true, players: [{ playerId: '7', name: 'Ahmed Khan', isOrganizer: true }, { playerId: '9', name: 'Sara Ali', isOrganizer: false, attendance: 'not_marked' }] }) });
    answer('PUT /matches/90/attendance/9', { json: match() });
    answer('POST /matches/90/attendance/mark-all-present', { json: match() });
    await show(<MatchScreen />);
    await fireEvent.press(await screen.findByTestId('absent-9'));
    await waitFor(() => expect(callsTo('PUT /matches/90/attendance/9')[0]!.body).toEqual({ attended: false }));
    await fireEvent.press(screen.getByTestId('mark-all'));
    await waitFor(() => expect(callsTo('POST /matches/90/attendance/mark-all-present')).toHaveLength(1));
  });

  it('another player sees no organizer tools, and can answer an invitation', async () => {
    await session.start(sessionFor(1, { ...player, id: '12', full_name: 'Zain Malik' }));
    mockParams = { id: '90' };
    answer('GET /matches/90', { json: match({ relation: 'none', myInvitationId: '77', requests: [] }) });
    answer('PATCH /matches/invitations/77', { json: {} });
    await show(<MatchScreen />);
    await fireEvent.press(await screen.findByTestId('accept-invitation'));
    await waitFor(() => expect(callsTo('PATCH /matches/invitations/77')[0]!.body).toEqual({ status: 'accepted' }));
    expect(screen.queryByText('Cancel match')).toBeNull();
    expect(screen.queryByText('Suggested players')).toBeNull();
  });
});

describe('reviews', () => {
  const venue = (canReview: object) => ({
    id: '5', name: 'Arena One', address: 'Street 4', area: 'F-7', region: 'Islamabad', rating: 4.5, reviewsCount: 2, sports: [{ id: 'sport_futsal', name: 'Futsal' }],
    courtsCount: 1, startingPricePerHour: 3000, openSlotsToday: 0, description: '', phone: '', openingHours: '8 AM to 11 PM',
    rules: { autoConfirm: true, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 3 }, courts: [], reviews: [], canReview,
  });

  it('a player who played at a venue reviews it; stars are required', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '5' };
    answer('GET /facilities/5', { json: venue({ allowed: true }) });
    answer(`GET /facilities/5/availability?date=${new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10)}`, { json: [] });
    answer('POST /grounds/5/reviews', { status: 201, json: [] });
    await show(<FacilityScreen />);
    await fireEvent.press(await screen.findByTestId('write-review'));
    await fireEvent.press(screen.getByTestId('post-review'));
    expect(await screen.findByText('Choose a rating from 1 to 5 stars.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('4 stars'));
    await fireEvent.changeText(screen.getByLabelText('What was it like? (optional)'), 'Good turf');
    await fireEvent.press(screen.getByTestId('post-review'));
    await waitFor(() => expect(callsTo('POST /grounds/5/reviews')[0]!.body).toEqual({ rating: 4, comment: 'Good turf' }));
  });

  it('says why someone can’t review a venue yet', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '5' };
    answer('GET /facilities/5', { json: venue({ allowed: false, reason: 'You can review a facility after you’ve played there.' }) });
    answer(`GET /facilities/5/availability?date=${new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10)}`, { json: [] });
    await show(<FacilityScreen />);
    expect(await screen.findByText('You can review a facility after you’ve played there.')).toBeTruthy();
    expect(screen.queryByTestId('write-review')).toBeNull();
  });

  it('a teammate reviews a player', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '9' };
    answer('GET /players/9', {
      json: {
        id: '9', name: 'Sara Ali', memberSince: new Date().toISOString(), isSelf: false, skills: [], stats: { matchesPlayed: 4, attendanceRate: 100, teamsCount: 1 },
        reliability: { score: 82, tier: 'Excellent', attended: 4, noShows: 0, reviewsCount: 0, averageRating: null, isNew: false },
        recentMatches: [], reviews: [], reviewSummary: { average: null, count: 0 }, canReview: { allowed: true },
      },
    });
    answer('POST /players/9/reviews', { status: 201, json: {} });
    await show(<PlayerScreen />);
    expect(await screen.findByText('Excellent reliability')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('write-review'));
    await fireEvent.press(screen.getByLabelText('5 stars'));
    await fireEvent.press(screen.getByTestId('post-review'));
    await waitFor(() => expect(callsTo('POST /players/9/reviews')[0]!.body).toEqual({ rating: 5, comment: '' }));
  });
});

describe('reliability', () => {
  it('shows the score, what lowers it, and the pay-up-front rule below 40', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /players/me/reliability', {
      json: { score: 35, tier: 'Low', attended: 3, noShows: 3, lateCancellations: 1, isNew: false, formula: 'Turning up raises it; a no-show counts double.', suspendedUntil: null, history: [{ id: '1', reason: 'no_show', delta: -10, scoreAfter: 35, at: new Date().toISOString() }], tips: ['Turn up to your next three bookings.'] },
    });
    await show(<ReliabilityScreen />);
    expect(await screen.findByLabelText('Reliability score 35 out of 100')).toBeTruthy();
    expect(screen.getByText(/Below 40 you must pay up front/)).toBeTruthy();
    expect(screen.getByText('No-show')).toBeTruthy();
    expect(screen.getByText('Turn up to your next three bookings.')).toBeTruthy();
  });
});
