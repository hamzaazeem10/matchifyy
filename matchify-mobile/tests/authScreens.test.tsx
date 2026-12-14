import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import ForgotPassword from '@/app/(auth)/forgot-password';
import Login from '@/app/(auth)/login';
import Register from '@/app/(auth)/register';
import ChangePassword from '@/app/(app)/settings/password';
import ResetPassword from '@/app/reset-password';
import VerifyEmail from '@/app/verify-email';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, calls, callsTo, offline, player, resetApi, sessionFor } from './support/api';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const show = async (screenElement: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ToastProvider>{screenElement}</ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
};
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const submit = () => fireEvent.press(screen.getByTestId('submit'));

beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = {};
  resetApi();
  answer('POST /auth/logout', { json: {} });
  answer('GET /auth/providers', { json: { google: null } });
  answer('GET /auth/email-domains', { json: { domains: ['gmail.com'] } });
  await session.signOut();
  calls.length = 0;
});

describe('sign in', () => {
  it('asks for what is missing and sends nothing', async () => {
    await show(<Login />);
    await submit();
    expect(screen.getByText('Email is required.')).toBeTruthy();
    expect(screen.getByText('Password is required.')).toBeTruthy();
    expect(callsTo('POST /auth/login')).toHaveLength(0);
  });

  it('signs in', async () => {
    answer('POST /auth/login', { json: sessionFor(1) });
    await show(<Login />);
    await type('Email', ' Ahmed@Gmail.com ');
    await type('Password', 'Matchday2026');
    await submit();
    await waitFor(() => expect(session.getState().status).toBe('signedIn'));
    expect(callsTo('POST /auth/login')[0]!.body.email).toBe('ahmed@gmail.com');
  });

  it('shows the server’s answer to a wrong password, and being offline', async () => {
    answer('POST /auth/login', { status: 401, json: { message: 'Invalid email or password.' } });
    await show(<Login />);
    await type('Email', 'ahmed@gmail.com');
    await type('Password', 'wrong');
    await submit();
    expect(await screen.findByText('Invalid email or password.')).toBeTruthy();
    answer('POST /auth/login', offline);
    await submit();
    expect(await screen.findByText(/You’re offline/)).toBeTruthy();
  });

  it('a double tap signs in once', async () => {
    answer('POST /auth/login', async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { json: sessionFor(1) };
    });
    await show(<Login />);
    await type('Email', 'ahmed@gmail.com');
    await type('Password', 'Matchday2026');
    // Both taps land before the screen has had a chance to show that it is busy.
    const tap = screen.getByTestId('submit').props.onClick as (event: object) => void;
    await act(async () => {
      tap({ stopPropagation: () => undefined });
      tap({ stopPropagation: () => undefined });
    });
    await waitFor(() => expect(session.getState().status).toBe('signedIn'));
    expect(callsTo('POST /auth/login')).toHaveLength(1);
  });
});

describe('Google', () => {
  const CLIENT = 'matchify.apps.googleusercontent.com';
  const signIn = GoogleSignin.signIn as jest.Mock;
  beforeEach(() => answer('GET /auth/providers', { json: { google: { clientId: CLIENT } } }));

  it('is offered only when the API has it switched on', async () => {
    answer('GET /auth/providers', { json: { google: null } });
    await show(<Login />);
    await waitFor(() => expect(callsTo('GET /auth/providers')).toHaveLength(1));
    expect(screen.queryByTestId('google')).toBeNull();
  });

  it('signs in with the token Google made for the API', async () => {
    signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-id-token' } });
    answer('POST /auth/google', { json: sessionFor(1) });
    await show(<Login />);
    await fireEvent.press(await screen.findByTestId('google'));
    await waitFor(() => expect(session.getState().status).toBe('signedIn'));
    expect(GoogleSignin.configure).toHaveBeenCalledWith({ webClientId: CLIENT });
    expect(callsTo('POST /auth/google')[0]!.body).toEqual({ credential: 'google-id-token', remember: true });
  });

  it('asks a new person for their role and number, and shows a taken number on its field', async () => {
    signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-id-token' } });
    answer('POST /auth/google', { json: { needsSignup: true, email: 'sara@gmail.com', full_name: 'Sara Ali' } });
    await show(<Register />);
    await fireEvent.press(await screen.findByTestId('google'));
    expect(await screen.findByText(/as sara@gmail\.com/)).toBeTruthy();
    const form = within(screen.getByTestId('google-create').parent!);
    await fireEvent.press(form.getByText('Ground Owner'));
    await fireEvent.press(screen.getByTestId('google-create'));
    expect(form.getByText('Phone number is required.')).toBeTruthy();
    answer('POST /auth/google', { status: 409, json: { message: 'An account with this mobile number already exists.', errors: { phone: 'This number is already registered.' } } });
    await fireEvent.changeText(form.getByLabelText('Phone'), '0300 1234567');
    await fireEvent.press(screen.getByTestId('google-create'));
    expect(await form.findByText('This number is already registered.')).toBeTruthy();
    answer('POST /auth/google', { status: 201, json: sessionFor(1) });
    await fireEvent.press(screen.getByTestId('google-create'));
    await waitFor(() => expect(session.getState().status).toBe('signedIn'));
    expect(callsTo('POST /auth/google').at(-1)!.body).toEqual({ credential: 'google-id-token', remember: true, role: 'ground_owner', phone: '0300 1234567', full_name: 'Sara Ali' });
  });

  it('lets someone who only uses Google set a first password, without asking for a current one', async () => {
    await session.start(sessionFor(1, { ...player, google_only: true }));
    answer('POST /auth/change-password', { json: { success: true } });
    answer('GET /auth/me', { json: { ...player, google_only: false } });
    await show(<ChangePassword />);
    expect(screen.queryByLabelText('Current password')).toBeNull();
    await type('New password', 'Matchday2026');
    await type('Confirm new password', 'Matchday2026');
    await fireEvent.press(screen.getByText('Set password'));
    await waitFor(() => expect(callsTo('POST /auth/change-password')[0]?.body).toEqual({ new_password: 'Matchday2026' }));
  });

  it('says nothing when the person closes the chooser, and explains an app Google doesn’t know', async () => {
    signIn.mockResolvedValue({ type: 'cancelled', data: null });
    await show(<Login />);
    await fireEvent.press(await screen.findByTestId('google'));
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(callsTo('POST /auth/google')).toHaveLength(0);
    signIn.mockRejectedValue(Object.assign(new Error('DEVELOPER_ERROR'), { code: '10' }));
    await fireEvent.press(screen.getByTestId('google'));
    expect(await screen.findByText(/isn’t set up for this version of the app/)).toBeTruthy();
  });
});

describe('sign up', () => {
  const fill = async () => {
    await type('Full name', 'Ahmed Khan');
    await type('Email', 'ahmed@gmail.com');
    await type('Phone', '0300 1234567');
    await type('Password', 'Matchday2026');
    await type('Confirm password', 'Matchday2026');
  };

  it('needs the terms accepted, then creates the account and signs in', async () => {
    answer('POST /auth/register', { status: 201, json: sessionFor(1) });
    await show(<Register />);
    await fill();
    await submit();
    expect(screen.getByText('You must accept the terms to continue.')).toBeTruthy();
    expect(callsTo('POST /auth/register')).toHaveLength(0);
    await fireEvent.press(screen.getByRole('checkbox'));
    await submit();
    await waitFor(() => expect(session.getState().status).toBe('signedIn'));
    expect(callsTo('POST /auth/register')[0]!.body).toEqual({
      full_name: 'Ahmed Khan',
      email: 'ahmed@gmail.com',
      phone: '0300 1234567',
      password: 'Matchday2026',
      role: 'player',
      remember: true,
    });
  });

  it('puts the server’s problems on their fields', async () => {
    answer('POST /auth/register', { status: 409, json: { message: 'Conflict', errors: { email: 'An account with this email already exists.' } } });
    await show(<Register />);
    await fill();
    await fireEvent.press(screen.getByRole('checkbox'));
    await submit();
    expect(await screen.findByText('An account with this email already exists.')).toBeTruthy();
    expect(session.getState().status).toBe('signedOut');
  });
});

it('forgot password shows the same answer for every address', async () => {
  answer('POST /auth/forgot-password', { json: { message: 'If an account exists, we sent a link.' } });
  await show(<ForgotPassword />);
  await type('Email', 'nobody@gmail.com');
  await submit();
  expect(await screen.findByText('If an account exists, we sent a link.')).toBeTruthy();
});

describe('links from emails', () => {
  it('sets a new password with the link’s token', async () => {
    mockParams = { token: 'tok' };
    answer('POST /auth/reset-password', { json: { message: 'Password updated.' } });
    await show(<ResetPassword />);
    await type('New password', 'Matchday2026');
    await type('Confirm new password', 'Matchday2026');
    await submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
    expect(callsTo('POST /auth/reset-password')[0]!.body).toEqual({ token: 'tok', newPassword: 'Matchday2026' });
  });

  it('offers a new link when the token is missing', async () => {
    await show(<ResetPassword />);
    expect(screen.getByText('This link is incomplete')).toBeTruthy();
  });

  it('confirms an email once', async () => {
    mockParams = { token: 'tok' };
    answer('POST /auth/verify-email', { json: { message: 'Your email is confirmed.' } });
    await show(<VerifyEmail />);
    expect(await screen.findByText('Your email is confirmed.')).toBeTruthy();
    expect(callsTo('POST /auth/verify-email')).toHaveLength(1);
  });

  it('says when a confirmation link no longer works', async () => {
    mockParams = { token: 'old' };
    answer('POST /auth/verify-email', { status: 400, json: { message: 'This link has expired.' } });
    await show(<VerifyEmail />);
    expect(await screen.findByText('This link has expired.')).toBeTruthy();
  });
});
