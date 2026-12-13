import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import TeamScreen from '@/app/(app)/team/[id]';
import Teams from '@/app/(app)/teams';
import TournamentScreen from '@/app/(app)/tournament/[id]';
import NewTournament from '@/app/(app)/tournament/new';
import Tournaments from '@/app/(app)/tournaments';
import type { TeamDetail, TournamentDetail } from '@/api/community';
import type { OwnCourt, OwnFacility } from '@/api/owner';
import type { AuthUser } from '@/api/types';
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

const owner: AuthUser = { id: '3', full_name: 'Owais Owner', email: 'owais@gmail.com', role: 'ground_owner', email_verified: true };
const SPORTS = [
  { id: 'sport_futsal', name: 'Futsal' },
  { id: 'sport_padel', name: 'Padel' },
];

const facility = (over: Partial<OwnFacility> = {}): OwnFacility => ({
  id: '5',
  name: 'Arena One',
  description: '',
  address: 'Street 4',
  city: 'F-7, Islamabad',
  phone: '0300 1234567',
  email: 'arena@gmail.com',
  status: 'active',
  approvalStatus: 'approved',
  sports: [SPORTS[0]!],
  amenities: ['Parking'],
  courtsCount: 1,
  rating: 4.5,
  reviewsCount: 2,
  todaysBookingsCount: 0,
  startingPricePerHour: 3000,
  ...over,
});
const court = (over: Partial<OwnCourt> = {}): OwnCourt => ({
  id: '21',
  ground_id: '5',
  sport_id: 'sport_futsal',
  name: 'Court A',
  surface_type: 'Artificial turf',
  is_indoor: false,
  description: '',
  capacity: 10,
  status: 'active',
  base_price_per_hour: 3000,
  sport: SPORTS[0]!,
  todaysBookingsCount: 0,
  totalSlotsToday: 4,
  ...over,
});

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

const captain: AuthUser = { id: '7', full_name: 'Ahmed Khan', email: 'ahmed@gmail.com', role: 'team_captain', email_verified: true };
const player: AuthUser = { id: '8', full_name: 'Bilal Ahmed', email: 'bilal@gmail.com', role: 'player', email_verified: true };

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

const tournament = (over: Partial<TournamentDetail> = {}): TournamentDetail => ({
  id: '30', name: 'Winter Cup', format: 'knockout', sportId: 'sport_futsal', sportName: 'Futsal', facilityId: '5', facilityName: 'Arena One', area: 'F-7',
  startDate: '2027-01-10', endDate: '2027-01-12', maxTeams: 4, teamsCount: 2, status: 'registration', registrationOpen: true, relation: 'none',
  teams: [], rounds: null, canCancel: false, isOrganizer: false, generate: { allowed: false },
  registration: { allowed: false, eligibleTeams: [], myRegisteredTeams: [] },
  ...over,
});
const page = <T,>(data: T[]) => ({ data, page: 1, pageSize: 10, total: data.length, totalPages: 1 });

describe('tournaments list', () => {
  it('owners can host; their list is what the API gives them', async () => {
    await session.start(sessionFor(1, owner));
    answer('GET /tournaments?status=all&page=1&pageSize=10', { json: page([tournament({ relation: 'organizer' })]) });
    await show(<Tournaments />);
    expect(await screen.findByText('Winter Cup')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('new-tournament'));
    expect(router.push).toHaveBeenCalledWith('/tournament/new');
  });

  it('players see tournaments but no host button', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /tournaments?status=all&page=1&pageSize=10', { json: page([tournament()]) });
    await show(<Tournaments />);
    expect(await screen.findByText('Winter Cup')).toBeTruthy();
    expect(screen.queryByTestId('new-tournament')).toBeNull();
  });
});

describe('a tournament', () => {
  it('a captain registers one of their eligible teams', async () => {
    await session.start(sessionFor(1, captain));
    mockParams = { id: '30' };
    answer('GET /tournaments/30', { json: tournament({ registration: { allowed: true, eligibleTeams: [{ id: '70', name: 'Blue Lions' }], myRegisteredTeams: [] } }) });
    answer('POST /tournaments/30/teams', { json: tournament() });
    await show(<TournamentScreen />);
    await fireEvent.press(await screen.findByTestId('register-team'));
    await waitFor(() => expect(callsTo('POST /tournaments/30/teams')[0]!.body).toEqual({ team_id: '70' }));
  });

  it('shows why a captain can’t register', async () => {
    await session.start(sessionFor(1, captain));
    mockParams = { id: '30' };
    answer('GET /tournaments/30', { json: tournament({ registration: { allowed: false, reason: 'You have no Futsal team.', eligibleTeams: [], myRegisteredTeams: [] } }) });
    await show(<TournamentScreen />);
    expect(await screen.findByText('You have no Futsal team.')).toBeTruthy();
    expect(screen.queryByTestId('register-team')).toBeNull();
  });

  it('the host draws, and enters a knockout result only with a winner', async () => {
    await session.start(sessionFor(1, owner));
    mockParams = { id: '30' };
    const fixture = { id: '501', round: 1, slot: 1, a: { teamId: '70', teamName: 'Blue Lions', seed: 1 }, b: { teamId: '71', teamName: 'Red Hawks', seed: 2 }, bye: false, scheduledAt: '2027-01-10T18:00', state: 'ready' as const };
    answer('GET /tournaments/30', { json: tournament({ isOrganizer: true, relation: 'organizer', status: 'in_progress', rounds: [{ round: 1, name: 'Semi-finals', matches: [fixture] }] }) });
    answer('PUT /tournaments/30/fixtures/501', { json: tournament() });
    answer('PUT /tournaments/30/fixtures/501/schedule', { json: tournament() });
    await show(<TournamentScreen />);
    expect(await screen.findByText('Semi-finals')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('score-501'));
    await fireEvent.changeText(screen.getByLabelText('Blue Lions'), '2');
    await fireEvent.changeText(screen.getByLabelText('Red Hawks'), '2');
    await fireEvent.press(screen.getByTestId('save-score'));
    expect(await screen.findByText(/A knockout game needs a winner/)).toBeTruthy();
    expect(callsTo('PUT /tournaments/30/fixtures/501')).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Red Hawks'), '3');
    await fireEvent.press(screen.getByTestId('save-score'));
    await waitFor(() => expect(callsTo('PUT /tournaments/30/fixtures/501')[0]!.body).toEqual({ score_a: 2, score_b: 3 }));
  });

  it('the host can’t move a game outside the tournament’s dates', async () => {
    await session.start(sessionFor(1, owner));
    mockParams = { id: '30' };
    const fixture = { id: '501', round: 1, slot: 1, a: { teamId: '70', teamName: 'Blue Lions', seed: 1 }, b: { teamId: '71', teamName: 'Red Hawks', seed: 2 }, bye: false, scheduledAt: '2027-01-10T18:00', state: 'ready' as const };
    answer('GET /tournaments/30', { json: tournament({ isOrganizer: true, status: 'in_progress', rounds: [{ round: 1, name: 'Semi-finals', matches: [fixture] }] }) });
    answer('PUT /tournaments/30/fixtures/501/schedule', { json: tournament() });
    await show(<TournamentScreen />);
    await fireEvent.press(await screen.findByTestId('move-501'));
    await fireEvent.changeText(screen.getByLabelText('Day'), '2027-02-01');
    await fireEvent.press(screen.getByTestId('save-move'));
    expect(await screen.findByText(/Choose a day from/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Day'), '2027-01-11');
    await fireEvent.changeText(screen.getByLabelText('Time'), '1930');
    await fireEvent.press(screen.getByTestId('save-move'));
    await waitFor(() => expect(callsTo('PUT /tournaments/30/fixtures/501/schedule')[0]!.body).toEqual({ date: '2027-01-11', time: '19:30' }));
  });

  it('a player sees the league table but no host controls', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '30' };
    const fixture = { id: '501', round: 1, slot: 1, a: { teamId: '70', teamName: 'Blue Lions', seed: 1 }, b: { teamId: '71', teamName: 'Red Hawks', seed: 2 }, bye: false, state: 'ready' as const };
    answer('GET /tournaments/30', {
      json: tournament({
        format: 'league', status: 'in_progress', rounds: [{ round: 1, name: 'Matchday 1', matches: [fixture] }],
        standings: [{ teamId: '70', teamName: 'Blue Lions', played: 1, won: 1, drawn: 0, lost: 0, goalDifference: 2, points: 3 }],
      }),
    });
    await show(<TournamentScreen />);
    expect(await screen.findByText('Table')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.queryByTestId('score-501')).toBeNull();
    expect(screen.queryByTestId('draw')).toBeNull();
  });
});

describe('hosting a tournament', () => {
  it('offers only sports with an active court, and sends what the API takes', async () => {
    await session.start(sessionFor(1, owner));
    answer('GET /grounds', { json: [facility({ sports: [{ id: 'sport_futsal', name: 'Futsal' }, { id: 'sport_padel', name: 'Padel' }] })] });
    answer('GET /courts', { json: [court(), court({ id: '22', sport_id: 'sport_padel', sport: { id: 'sport_padel', name: 'Padel' }, status: 'maintenance' })] });
    answer('POST /tournaments', { status: 201, json: tournament({ id: '31' }) });
    await show(<NewTournament />);
    expect(await screen.findByText('Futsal')).toBeTruthy();
    expect(screen.queryByText('Padel')).toBeNull();
    await fireEvent.press(screen.getByText('Futsal'));
    await fireEvent.changeText(screen.getByLabelText('Tournament name'), 'Winter Cup');
    await fireEvent.press(screen.getByText('League')); // 8 teams suits a league too, so it stays
    await fireEvent.press(screen.getByTestId('save-tournament'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/tournament/31'));
    expect(callsTo('POST /tournaments')[0]!.body).toEqual({ facilityId: '5', sportId: 'sport_futsal', name: 'Winter Cup', format: 'league', maxTeams: 8, startDate: pkDate(7), endDate: pkDate(9) });
  });
});

const team = (over: Partial<TeamDetail> = {}): TeamDetail => ({
  id: '70', name: 'Blue Lions', captainId: '7', captainName: 'Ahmed Khan', sportId: 'sport_futsal', sportName: 'Futsal', membersCount: 2, maxMembers: 20,
  relation: 'none', stats: { played: 0, wins: 0, losses: 0, draws: 0 }, pendingRequestsCount: 0,
  members: [{ playerId: '7', name: 'Ahmed Khan', isCaptain: true }, { playerId: '9', name: 'Sara Ali', isCaptain: false }],
  requests: [], invitations: [], ...over,
});

describe('teams', () => {
  it('a captain creates a team; a bad name is refused before sending', async () => {
    await session.start(sessionFor(1, captain));
    answer('GET /teams?scope=mine&page=1&pageSize=10', { json: page([]) });
    answer('GET /teams/invitations/mine', { json: [] });
    answer('GET /sports', { json: SPORTS });
    answer('POST /teams', { status: 201, json: team() });
    await show(<Teams />);
    await fireEvent.press(await screen.findByTestId('new-team'));
    await fireEvent.changeText(screen.getByLabelText('Team name'), 'Blue <Lions>');
    await fireEvent.press(await screen.findByText('Futsal'));
    await fireEvent.press(screen.getByTestId('save-team'));
    expect(await screen.findByText(/Team names can use letters/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Team name'), '  Blue   Lions ');
    await fireEvent.press(screen.getByTestId('save-team'));
    await waitFor(() => expect(callsTo('POST /teams')[0]!.body).toEqual({ name: 'Blue Lions', sportId: 'sport_futsal' }));
    expect(router.push).toHaveBeenCalledWith('/team/70');
  });

  it('players can’t create teams, but can accept an invitation', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /teams?scope=mine&page=1&pageSize=10', { json: page([]) });
    answer('GET /teams/invitations/mine', { json: [{ id: '88', createdAt: new Date().toISOString(), team: team() }] });
    answer('PATCH /teams/invitations/88', { json: {} });
    await show(<Teams />);
    expect(await screen.findByText(/invited you to Blue Lions/)).toBeTruthy();
    expect(screen.queryByTestId('new-team')).toBeNull();
    await fireEvent.press(screen.getByText('Join'));
    await waitFor(() => expect(callsTo('PATCH /teams/invitations/88')[0]!.body).toEqual({ status: 'accepted' }));
  });

  it('a player asks to join a team', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '70' };
    answer('GET /teams/70', { json: team() });
    answer('POST /teams/70/requests', { json: team({ relation: 'requested' }) });
    await show(<TeamScreen />);
    await fireEvent.press(await screen.findByTestId('ask-to-join'));
    await waitFor(() => expect(callsTo('POST /teams/70/requests')).toHaveLength(1));
  });

  it('the captain accepts a request and invites a player found by name', async () => {
    await session.start(sessionFor(1, captain));
    mockParams = { id: '70' };
    answer('GET /teams/70', { json: team({ relation: 'captain', requests: [{ id: '61', playerId: '10', playerName: 'Omar Farooq', createdAt: new Date().toISOString() }] }) });
    answer('PATCH /teams/requests/61', { json: team() });
    answer('GET /teams/70/player-search?q=Zain', { json: [{ playerId: '12', name: 'Zain Malik', status: 'available', hint: 'za•••@gmail.com' }] });
    answer('POST /teams/70/invitations', { json: team() });
    await show(<TeamScreen />);
    await fireEvent.press(await screen.findByTestId('accept-61'));
    await waitFor(() => expect(callsTo('PATCH /teams/requests/61')[0]!.body).toEqual({ status: 'accepted' }));
    await fireEvent.changeText(screen.getByLabelText('Search by name'), 'Zain');
    await fireEvent.press(await screen.findByTestId('invite-12'));
    await waitFor(() => expect(callsTo('POST /teams/70/invitations')[0]!.body).toEqual({ player_id: '12' }));
  });
});
