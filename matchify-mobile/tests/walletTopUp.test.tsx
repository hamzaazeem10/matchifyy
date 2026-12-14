import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import Wallet from '@/app/(app)/wallet';
import type { AuthUser } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { Alert } from 'react-native';
import { answer, callsTo, offline, player, resetApi, sessionFor } from './support/api';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({}),
  useIsFocused: () => true,
}));
// Animations: still stand-ins (the loading skeleton and the toast).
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

beforeEach(() => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});

describe('wallet', () => {
  it('a player adds demo money with a fresh key each time', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /wallet', { json: { balance: 0, recent: [], demoMoney: true } });
    answer('POST /wallet/topup', { status: 201, json: { balance: 2500 } });
    await show(<Wallet />);
    fireEvent.press(await screen.findByText('Add PKR 2,500'));
    await waitFor(() => expect(callsTo('POST /wallet/topup')).toHaveLength(1));
    fireEvent.press(screen.getByText('Add PKR 2,500'));
    await waitFor(() => expect(callsTo('POST /wallet/topup')).toHaveLength(2));
    const [a, b] = callsTo('POST /wallet/topup').map((c) => c.body);
    expect(a.amount).toBe(2500);
    expect(a.idempotency_key).not.toBe(b.idempotency_key);
  });

  it('owners don’t see top-ups', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /wallet', { json: { balance: 9000, recent: [], demoMoney: true } });
    await show(<Wallet />);
    expect(await screen.findByText('PKR 9,000')).toBeTruthy();
    expect(screen.queryByText(/Add PKR/)).toBeNull();
  });

  it('an owner withdraws after confirming, and a retry after a lost answer is the same withdrawal', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());
    await session.start(sessionFor(2, owner));
    answer('GET /wallet', { json: { balance: 9000, recent: [], demoMoney: true } });
    answer('POST /wallet/payout', offline);
    await show(<Wallet />);
    await fireEvent.changeText(await screen.findByTestId('payout-amount'), '9500');
    await fireEvent.press(screen.getByTestId('payout'));
    expect(screen.getByText('Your balance is PKR 9,000.')).toBeTruthy();
    expect(callsTo('POST /wallet/payout')).toHaveLength(0);

    await fireEvent.changeText(screen.getByTestId('payout-amount'), '4000');
    await fireEvent.press(screen.getByTestId('payout'));
    expect(await screen.findByText(/You’re offline/)).toBeTruthy();
    answer('POST /wallet/payout', { status: 201, json: { balance: 5000 } });
    await fireEvent.press(screen.getByTestId('payout'));
    expect(await screen.findByText('PKR 4,000 withdrawn.')).toBeTruthy();
    const [a, b] = callsTo('POST /wallet/payout').map((c) => c.body);
    expect(a).toEqual({ amount: 4000, idempotency_key: expect.any(String) });
    expect(b).toEqual(a);
  });

  it('owners can’t withdraw while no payment provider is connected', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /wallet', { json: { balance: 9000, recent: [], demoMoney: false } });
    await show(<Wallet />);
    expect(await screen.findByText(/Withdrawals aren’t available yet/)).toBeTruthy();
    expect(screen.queryByTestId('payout')).toBeNull();
  });
});
