import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import PaymentDetails from '@/app/(app)/settings/payment-details';
import BookingScreen from '@/app/(app)/booking/[id]';
import type { AuthUser, Booking } from '@/api/types';
import { session } from '@/auth/session';
import { ToastProvider } from '@/components/ui/Toast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { answer, callsTo, player, resetApi, sessionFor } from './support/api';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true },
  Link: ({ children }: { children: ReactElement }) => children,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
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
const mockPick = jest.fn();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...args: unknown[]) => mockPick(...args) }));
const PNG64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picked = (over: Record<string, unknown> = {}) => ({ canceled: false, assets: [{ uri: 'file:///r.png', mimeType: 'image/png', base64: PNG64, ...over }] });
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

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: '41',
  reference: 'BK-10041',
  status: 'confirmed',
  total_amount: 3000,
  booking_date: '2027-01-10',
  start_time: '18:00',
  end_time: '19:00',
  player_name: 'Ahmed Khan',
  playerPhone: '0300 1234567',
  ground_id: '5',
  facilityName: 'Arena One',
  courtName: 'Court A',
  sportName: 'Futsal',
  payment: { status: 'paid', method: 'wallet', amount: 3000 },
  attendance: 'upcoming',
  ...over,
});

// Answers the destructive button of every confirmation dialog.
jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());

beforeEach(() => {
  jest.clearAllMocks();
  resetApi();
  answer('POST /auth/logout', { json: {} });
  mockParams = {};
});
afterEach(async () => {
  await cleanup();
  await session.signOut();
});


const transfer = (over: Record<string, unknown> = {}) => ({
  bookingId: '41',
  reference: 'BK-10041',
  status: 'awaiting_submission',
  amount: 3000,
  advanceDue: 1500,
  holdExpiresAt: new Date(Date.now() + 45 * 60_000).toISOString(),
  payee: { accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: 'Put the booking reference in the note.' },
  payeeChanged: false,
  hasQr: false,
  history: [{ event: 'created', by: 'system', amount: 1500, at: new Date().toISOString() }],
  canSubmit: false,
  canReview: false,
  ...over,
});
const held = booking({ status: 'pending', payment: { status: 'pending', method: 'bank_transfer', amount: 3000 } });

describe('a player paying by bank transfer', () => {
  it('shows where to send the money, checks the form, and sends the amount and reference', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: held });
    answer('GET /bookings/41/cancellation-preview', { json: { allowed: true, refundPercent: 100, refundAmount: 0 } });
    answer('GET /bookings/41/payment', { json: transfer({ canSubmit: true }) });
    answer('POST /bookings/41/payment/submission', { json: transfer({ status: 'awaiting_review', submission: { amount: 1500, reference: 'TXN12345', at: new Date().toISOString(), hasReceipt: false } }) });
    await show(<BookingScreen />);

    expect(await screen.findByText('Waiting for your payment details')).toBeTruthy();
    expect(screen.getByText('01234567890')).toBeTruthy();
    expect(screen.getByText(/Put BK-10041 in the transfer note/)).toBeTruthy();
    expect(screen.getByText(/or the slot is released/)).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('transfer-amount'), '1000');
    await fireEvent.press(screen.getByTestId('transfer-send'));
    expect(await screen.findByText('Send at least PKR 1,500.')).toBeTruthy();
    expect(screen.getByText(/Enter the transaction reference/)).toBeTruthy();
    expect(callsTo('POST /bookings/41/payment/submission')).toHaveLength(0);

    await fireEvent.changeText(screen.getByTestId('transfer-amount'), '1500');
    await fireEvent.changeText(screen.getByTestId('transfer-reference'), 'TXN12345');
    await fireEvent.press(screen.getByTestId('transfer-send'));
    await waitFor(() => expect(callsTo('POST /bookings/41/payment/submission')).toHaveLength(1));
    expect(callsTo('POST /bookings/41/payment/submission')[0]?.body).toEqual({ amount: 1500, reference: 'TXN12345' });
  });

  it('shows why the venue rejected the last transfer', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: held });
    answer('GET /bookings/41/cancellation-preview', { json: { allowed: true, refundPercent: 100, refundAmount: 0 } });
    answer('GET /bookings/41/payment', { json: transfer({ status: 'rejected', canSubmit: true, reviewNote: 'Nothing arrived in our account.' }) });
    await show(<BookingScreen />);
    expect(await screen.findByText(/Nothing arrived in our account/)).toBeTruthy();
    expect(screen.getByTestId('transfer-send')).toBeTruthy();
  });
});

describe('the venue verifying a transfer', () => {
  const awaiting = transfer({ status: 'awaiting_review', canReview: true, submission: { amount: 1500, reference: 'TXN12345', at: new Date().toISOString(), hasReceipt: true } });

  it('has no confirm or "received" shortcut, and approves only on an explicit decision', async () => {
    await session.start(sessionFor(2, owner));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: held });
    answer('GET /bookings/41/payment', { json: awaiting });
    answer('POST /bookings/41/payment/review', { json: transfer({ status: 'approved', approvedAmount: 1500, balanceDue: 1500 }) });
    await show(<BookingScreen />);
    expect(await screen.findByText('Waiting for you to verify')).toBeTruthy();
    expect(screen.queryByText('Confirm booking')).toBeNull();
    expect(screen.queryByText('Transfer received')).toBeNull();
    expect(screen.getByText(/A screenshot alone isn’t proof of payment/)).toBeTruthy();
    expect(screen.getByText(/The player says they sent PKR 1,500, reference TXN12345/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('transfer-approve'));
    await waitFor(() => expect(callsTo('POST /bookings/41/payment/review')).toHaveLength(1));
    expect(callsTo('POST /bookings/41/payment/review')[0]?.body).toEqual({ decision: 'approve' });
  });

  it('needs a reason to reject', async () => {
    await session.start(sessionFor(2, owner));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: held });
    answer('GET /bookings/41/payment', { json: awaiting });
    answer('POST /bookings/41/payment/review', { json: transfer({ status: 'rejected', reviewNote: 'Wrong amount' }) });
    await show(<BookingScreen />);
    await fireEvent.press(await screen.findByTestId('transfer-not-received'));
    await fireEvent.press(screen.getByTestId('transfer-reject'));
    expect(await screen.findByText(/at least 5 characters/)).toBeTruthy();
    expect(callsTo('POST /bookings/41/payment/review')).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId('transfer-note'), 'Wrong amount');
    await fireEvent.press(screen.getByTestId('transfer-reject'));
    await waitFor(() => expect(callsTo('POST /bookings/41/payment/review')[0]?.body).toEqual({ decision: 'reject', note: 'Wrong amount' }));
  });
});

describe('the owner’s payment details', () => {
  it('checks the account number, then saves (no QR code chosen: none is sent)', async () => {
    await session.start(sessionFor(2, owner));
    answer('GET /owners/me/payment-account', { json: { account: null } });
    answer('PUT /owners/me/payment-account', ({ body }) => ({ json: { account: { ...body, hasQr: false, updatedAt: new Date().toISOString() } } }));
    await show(<PaymentDetails />);
    await fireEvent.changeText(await screen.findByTestId('pay-title'), 'Arena Sports');
    await fireEvent.changeText(screen.getByTestId('pay-bank'), 'Meezan Bank');
    await fireEvent.changeText(screen.getByTestId('pay-number'), '123');
    await fireEvent.press(screen.getByText('50%, rest at the venue'));
    await fireEvent.press(screen.getByTestId('pay-save'));
    expect(await screen.findByText(/6 to 24 digits/)).toBeTruthy();
    expect(callsTo('PUT /owners/me/payment-account')).toHaveLength(0);

    await fireEvent.changeText(screen.getByTestId('pay-number'), '01234567890');
    await fireEvent.press(screen.getByTestId('pay-save'));
    await waitFor(() => expect(callsTo('PUT /owners/me/payment-account')).toHaveLength(1));
    expect(callsTo('PUT /owners/me/payment-account')[0]?.body).toEqual({ accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: '', advancePercent: 50 });
  });

  it('is for venue owners only', async () => {
    await session.start(sessionFor(1, player));
    answer('GET /owners/me/payment-account', { status: 403, json: { message: 'Forbidden' } });
    await show(<PaymentDetails />);
    expect(await screen.findByText('Only venue owners set payment details.')).toBeTruthy();
  });
});

describe('images on Android', () => {
  it('a player can attach a receipt; a wrong type or a too-large image is refused before sending', async () => {
    await session.start(sessionFor(1, player));
    mockParams = { id: '41' };
    answer('GET /bookings/41', { json: held });
    answer('GET /bookings/41/cancellation-preview', { json: { allowed: true, refundPercent: 100, refundAmount: 0 } });
    answer('GET /bookings/41/payment', { json: transfer({ canSubmit: true }) });
    answer('POST /bookings/41/payment/submission', { json: transfer({ status: 'awaiting_review', submission: { amount: 1500, reference: 'TXN12345', at: new Date().toISOString(), hasReceipt: true } }) });
    await show(<BookingScreen />);

    mockPick.mockResolvedValueOnce(picked({ mimeType: 'image/gif' }));
    await fireEvent.press(await screen.findByTestId('transfer-receipt'));
    expect(await screen.findByText('Choose a PNG, JPEG or WebP image.')).toBeTruthy();
    mockPick.mockResolvedValueOnce(picked({ base64: 'A'.repeat(1_500_000) }));
    await fireEvent.press(screen.getByTestId('transfer-receipt'));
    expect(await screen.findByText('The image must be at most 1024 KB.')).toBeTruthy();

    mockPick.mockResolvedValueOnce(picked());
    await fireEvent.press(screen.getByTestId('transfer-receipt'));
    expect(await screen.findByText('Receipt attached: choose another')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('transfer-reference'), 'TXN12345');
    await fireEvent.press(screen.getByTestId('transfer-send'));
    await waitFor(() => expect(callsTo('POST /bookings/41/payment/submission')).toHaveLength(1));
    expect(callsTo('POST /bookings/41/payment/submission')[0]?.body).toEqual({ amount: 1500, reference: 'TXN12345', receiptImage: `data:image/png;base64,${PNG64}` });
  });

  it('an owner can add a QR code, and remove it', async () => {
    await session.start(sessionFor(2, owner));
    const account = { accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: '', advancePercent: 100, hasQr: false, updatedAt: '2026-12-13T10:00:00Z' };
    answer('GET /owners/me/payment-account', { json: { account } });
    answer('PUT /owners/me/payment-account', ({ body }) => ({ json: { account: { ...account, hasQr: !!body.qrImage, updatedAt: new Date().toISOString() } } }));
    await show(<PaymentDetails />);
    mockPick.mockResolvedValueOnce(picked());
    await fireEvent.press(await screen.findByTestId('pay-qr'));
    expect(await screen.findByLabelText('Your payment QR code')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pay-save'));
    await waitFor(() => expect(callsTo('PUT /owners/me/payment-account')).toHaveLength(1));
    expect(callsTo('PUT /owners/me/payment-account')[0]?.body.qrImage).toBe(`data:image/png;base64,${PNG64}`);
  });

  it('removing the QR code sends null', async () => {
    await session.start(sessionFor(2, owner));
    const account = { accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: '', advancePercent: 100, hasQr: true, updatedAt: '2026-12-13T10:00:00Z' };
    answer('GET /owners/me/payment-account', { json: { account } });
    answer('PUT /owners/me/payment-account', ({ body }) => ({ json: { account: { ...account, ...body } } }));
    await show(<PaymentDetails />);
    await fireEvent.press(await screen.findByTestId('pay-qr-remove'));
    await fireEvent.press(screen.getByTestId('pay-save'));
    await waitFor(() => expect(callsTo('PUT /owners/me/payment-account')).toHaveLength(1));
    expect(callsTo('PUT /owners/me/payment-account')[0]?.body.qrImage).toBeNull();
  });
});
