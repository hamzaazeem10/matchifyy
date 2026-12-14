import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import Rivals from '@/app/(app)/rivals';
import { session } from '@/auth/session';
import { BalancedTeams, SavedTeams } from '@/components/ai/BalancedTeams';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, player, resetApi, sessionFor } from './support/api';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({}),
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

// Answers the last button of every confirmation dialog.
jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());

beforeEach(async () => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  await session.start(sessionFor(1, player));
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

const slot = (slotId: string, over = {}) => ({ slotId, facilityId: '5', facilityName: 'Arena Two', area: 'F-7', courtId: '3', courtName: 'Court B', sport: { id: 'sport_futsal', name: 'Futsal' }, date: '2027-01-11', startTime: '19:00', endTime: '20:00', price: 2800, reasons: [], ...over });
const futsal = { id: 'sport_futsal', name: 'Futsal' };
const rival = (isCaptain = true) => ({
  myTeam: { id: '1', name: 'Falcons', isCaptain },
  rival: { id: '2', name: 'Hawks', captainName: 'Bilal', members: 7 },
  sport: futsal,
  tier: 'regular',
  active: true,
  record: { wins: 2, losses: 1, draws: 0, played: 3, close: 2 },
  lastPlayed: '2026-11-20',
  suggestion: isCaptain ? { facilityId: '5', facilityName: 'Arena Two', area: 'F-7', slots: [slot('50'), slot('51', { date: '2027-01-12' })] } : undefined,
});
const challenge = (over = {}) => ({
  id: '7', direction: 'incoming', myTeam: { id: '1', name: 'Falcons' }, rival: { id: '3', name: 'Eagles', captainName: 'Ali' }, sport: futsal, status: 'pending', stage: 'pending',
  proposedSlots: [slot('60', { available: false }), slot('61', { date: '2027-01-13', available: true })], createdAt: '2026-12-01T10:00:00Z', ...over,
});
const view = (over = {}) => ({ optedIn: true, teams: [{ id: '1', name: 'Falcons', isCaptain: true }], rivals: [], challenges: [], blocked: [], ...over });

describe('rivals and rematches', () => {
  it('a captain challenges a rival with the times they tick', async () => {
    answer('GET /rivals', { json: view({ rivals: [rival()] }) });
    answer('POST /rivals/challenges', { status: 201, json: { id: '8' } });
    await show(<Rivals />);
    await fireEvent.press(await screen.findByTestId('challenge-2'));
    await fireEvent.press(screen.getByLabelText(/12 Jan/)); // untick the second time
    await fireEvent.press(screen.getByTestId('send-challenge-2'));
    await waitFor(() => expect(callsTo('POST /rivals/challenges')[0]?.body).toEqual({ teamId: '1', rivalTeamId: '2', slotIds: ['50'] }));
  });

  it('a captain accepts a time that is still free, and a refusal is shown as the server says it', async () => {
    answer('GET /rivals', { json: view({ challenges: [challenge()] }) });
    answer('PATCH /rivals/challenges/7', { status: 409, json: { message: 'That time was just booked.' } });
    await show(<Rivals />);
    expect(await screen.findByText('No longer free')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('accept-challenge-7'));
    await waitFor(() => expect(callsTo('PATCH /rivals/challenges/7')[0]?.body).toEqual({ action: 'accept', slotId: '61' }));
    expect(await screen.findByText('That time was just booked.')).toBeTruthy();
  });

  it('a captain confirms the score the other side recorded', async () => {
    answer('GET /rivals', { json: view({ challenges: [challenge({ status: 'accepted', stage: 'result_pending', chosenSlot: slot('61'), result: { myScore: 2, rivalScore: 3, recordedByMe: false } })] }) });
    answer('PATCH /rivals/challenges/7', { json: {} });
    await show(<Rivals />);
    expect(await screen.findByText('Falcons 2 – 3 Eagles')).toBeTruthy();
    await fireEvent.press(screen.getByText('Confirm score'));
    await waitFor(() => expect(callsTo('PATCH /rivals/challenges/7')[0]?.body).toEqual({ action: 'confirm' }));
  });

  it('a captain records the score after the game', async () => {
    answer('GET /rivals', { json: view({ challenges: [challenge({ status: 'accepted', stage: 'awaiting_result', chosenSlot: slot('61') })] }) });
    answer('PATCH /rivals/challenges/7', { json: {} });
    await show(<Rivals />);
    await fireEvent.changeText(await screen.findByLabelText('Falcons'), '4');
    await fireEvent.changeText(screen.getByLabelText('Eagles'), '1');
    await fireEvent.press(screen.getByText('Record score'));
    await waitFor(() => expect(callsTo('PATCH /rivals/challenges/7')[0]?.body).toEqual({ action: 'result', myScore: 4, rivalScore: 1 }));
  });

  it('a captain blocks a rival and lifts an earlier block', async () => {
    answer('GET /rivals', { json: view({ rivals: [rival()], blocked: [{ teamId: '1', rival: { id: '4', name: 'Crows' } }] }) });
    answer('POST /rivals/blocks', { status: 201, json: {} });
    answer('DELETE /rivals/blocks/1/4', { json: {} });
    await show(<Rivals />);
    await fireEvent.press(await screen.findByTestId('block-2'));
    await waitFor(() => expect(callsTo('POST /rivals/blocks')[0]?.body).toEqual({ teamId: '1', rivalTeamId: '2' }));
    await fireEvent.press(screen.getByTestId('unblock-4'));
    await waitFor(() => expect(callsTo('DELETE /rivals/blocks/1/4')).toHaveLength(1));
  });

  it('gives team members who are not captain nothing to press', async () => {
    answer('GET /rivals', { json: view({ teams: [{ id: '1', name: 'Falcons', isCaptain: false }], rivals: [rival(false)], challenges: [challenge()] }) });
    await show(<Rivals />);
    expect(await screen.findByText('Falcons vs Hawks')).toBeTruthy();
    for (const id of ['challenge-2', 'block-2', 'accept-challenge-7', 'decline-challenge-7']) expect(screen.queryByTestId(id)).toBeNull();
  });
});

describe('balanced teams', () => {
  const p = (userId: string, name: string) => ({ userId, name, skillLevel: 'Intermediate', rating: 2, unknown: false, basis: '' });
  const balance = (a: string[][], b: string[][], verdict = 'Even') => ({
    teams: [a, b].map((t) => ({ players: t.map(([id, name]) => p(id!, name!)), strength: 4, average: 2, unknownPlayers: 0 })), difference: 0, evenness: 96, verdict, explanation: [],
  });

  it('swaps two players by hand, then saves exactly what is on screen', async () => {
    answer('GET /matches/9/teams/suggestion', { json: { players: 4, balance: balance([['7', 'Ahmed'], ['8', 'Bilal']], [['9', 'Sara'], ['10', 'Dawood']]) } });
    answer('POST /matches/9/teams/evaluate', { json: { players: 4, balance: balance([['7', 'Ahmed'], ['9', 'Sara']], [['8', 'Bilal'], ['10', 'Dawood']], 'Very even') } });
    answer('PUT /matches/9/teams', { json: { savedAt: '2026-12-14T10:00:00Z', teams: [], unassigned: [], outOfDate: false } });
    await show(<BalancedTeams matchId="9" />);
    await fireEvent.press(screen.getByTestId('balance-teams'));
    await fireEvent.press(await screen.findByLabelText('Bilal, team A'));
    await fireEvent.press(screen.getByLabelText('Sara, team B'));
    await fireEvent.press(screen.getByTestId('swap-players'));
    expect(await screen.findByText('Balanced teams · Very even')).toBeTruthy();
    expect(callsTo('POST /matches/9/teams/evaluate')[0]?.body).toEqual({ teamA: ['7', '9'], teamB: ['8', '10'] });
    await fireEvent.press(screen.getByTestId('save-teams'));
    await waitFor(() => expect(callsTo('PUT /matches/9/teams')[0]?.body).toEqual({ teamA: ['7', '9'], teamB: ['8', '10'] }));
    expect(callsTo('GET /matches/9/teams/suggestion')).toHaveLength(1); // saving never fetched a new split
  });

  it('shows everyone in the match the saved teams, and who joined since', async () => {
    answer('GET /matches/9/teams', { json: { savedAt: '2026-12-14T10:00:00Z', teams: [{ name: 'Team A', players: [{ userId: '7', name: 'Ahmed' }] }, { name: 'Team B', players: [{ userId: '9', name: 'Sara' }] }], unassigned: [{ userId: '11', name: 'Zara' }], outOfDate: true } });
    await show(<SavedTeams matchId="9" />);
    expect(await screen.findByText('Team A')).toBeTruthy();
    expect(screen.getByText('Sara')).toBeTruthy();
    expect(screen.getByText(/Not on a team yet: Zara/)).toBeTruthy();
  });
});
