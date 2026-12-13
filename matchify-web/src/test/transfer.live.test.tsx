import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Manual bank-transfer payments against a mocked backend, with bookings live: the player's form, the venue's review, the owner's details. */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const WAIT = { timeout: 4000 };

type Route = (url: string, init: RequestInit) => Response | undefined;
let routes: Route[] = [];
const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
  for (const r of routes) {
    const hit = r(url, init);
    if (hit) return hit;
  }
  return respond({ error: 'not mocked' }, 404);
});

let mods: {
  TransferPanel: typeof import('@/components/bookings/TransferPanel').TransferPanel;
  PaymentDetailsSection: typeof import('@/components/settings/PaymentDetailsSection').PaymentDetailsSection;
  ToastProvider: typeof import('@/context/ToastProvider').ToastProvider;
  readImage: typeof import('@/services/transferService').readImage;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,bookings');
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.setItem('matchify_session', JSON.stringify({ user: { id: '7', full_name: 'P', email: 'p@x.pk', role: 'player' }, token: 't' }));
  mods = {
    TransferPanel: (await import('@/components/bookings/TransferPanel')).TransferPanel,
    PaymentDetailsSection: (await import('@/components/settings/PaymentDetailsSection')).PaymentDetailsSection,
    ToastProvider: (await import('@/context/ToastProvider')).ToastProvider,
    readImage: (await import('@/services/transferService')).readImage,
  };
});

afterEach(() => {
  routes = [];
  calls.length = 0;
});

afterAll(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const base = {
  bookingId: '88',
  reference: 'MF-88',
  amount: 3000,
  advanceDue: 1500,
  holdExpiresAt: new Date(Date.now() + 45 * 60_000).toISOString(),
  payee: { accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: 'Put the booking reference in the note.' },
  payeeChanged: false,
  hasQr: false,
  history: [{ event: 'created', by: 'system', amount: 1500, at: new Date().toISOString() }],
  canSubmit: false,
  canReview: false,
};

describe('the player pays by bank transfer', () => {
  it('shows where to send the money and sends the amount and reference, never claiming it was paid', async () => {
    const submitted = { ...base, status: 'awaiting_review', canSubmit: false, submission: { amount: 1500, reference: 'TXN12345', at: new Date().toISOString(), hasReceipt: false } };
    routes = [
      (url, init) => (url === '/api/bookings/88/payment' && (init.method ?? 'GET') === 'GET' ? respond({ ...base, status: 'awaiting_submission', canSubmit: true }) : undefined),
      (url) => (url === '/api/bookings/88/payment/submission' ? respond(submitted) : undefined),
    ];
    const changed = vi.fn();
    const user = userEvent.setup();
    render(<mods.TransferPanel bookingId="88" viewer="player" onChanged={changed} />);

    const panel = await screen.findByRole('region', { name: 'Bank transfer' }, WAIT);
    expect(within(panel).getByText('Waiting for your payment details')).toBeTruthy();
    expect(within(panel).getByText('01234567890')).toBeTruthy();
    expect(within(panel).getByText(/Put MF-88 in the transfer note/)).toBeTruthy();
    expect(within(panel).getByText(/within \d+ minutes, or the slot is released/)).toBeTruthy();

    // Too little, and no reference: caught before the server.
    await user.clear(screen.getByLabelText('Amount sent (PKR)'));
    await user.type(screen.getByLabelText('Amount sent (PKR)'), '1000');
    await user.click(screen.getByRole('button', { name: 'Send payment details' }));
    expect(await screen.findByText('Send at least PKR 1,500.')).toBeTruthy();
    expect(screen.getByText(/Enter the transaction reference/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/submission'))).toBe(false);

    await user.clear(screen.getByLabelText('Amount sent (PKR)'));
    await user.type(screen.getByLabelText('Amount sent (PKR)'), '1500');
    await user.type(screen.getByLabelText('Transaction reference'), 'TXN12345');
    await user.click(screen.getByRole('button', { name: 'Send payment details' }));
    expect(await screen.findByText('Waiting for the venue to verify', {}, WAIT)).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith('/submission'))!.body).toEqual({ amount: 1500, reference: 'TXN12345' });
    expect(changed).toHaveBeenCalled();
    expect(screen.queryByText(/Payment verified/)).toBeNull();
  });

  it('shows the server’s reason when a submission is refused (for example a reused reference)', async () => {
    routes = [
      (url, init) => (url === '/api/bookings/88/payment' && (init.method ?? 'GET') === 'GET' ? respond({ ...base, status: 'awaiting_submission', canSubmit: true }) : undefined),
      (url) => (url === '/api/bookings/88/payment/submission' ? respond({ message: 'That reference was already used for another booking at this venue.' }, 409) : undefined),
    ];
    const user = userEvent.setup();
    render(<mods.TransferPanel bookingId="88" viewer="player" />);
    await user.type(await screen.findByLabelText('Transaction reference', {}, WAIT), 'TXN12345');
    await user.click(screen.getByRole('button', { name: 'Send payment details' }));
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/already used/);
  });

  it('tells the player why the venue rejected the last transfer and lets them send it again', async () => {
    routes = [(url) => (url === '/api/bookings/88/payment' ? respond({ ...base, status: 'rejected', canSubmit: true, reviewNote: 'Nothing arrived in our account.' }) : undefined)];
    render(<mods.TransferPanel bookingId="88" viewer="player" />);
    expect(await screen.findByText(/Nothing arrived in our account/, {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send payment details' })).toBeTruthy();
  });
});

describe('the venue verifies the transfer', () => {
  const awaiting = { ...base, status: 'awaiting_review', canReview: true, submission: { amount: 1500, reference: 'TXN12345', at: new Date().toISOString(), hasReceipt: false } };

  it('approves only on an explicit decision, after warning that a screenshot isn’t proof', async () => {
    routes = [
      (url, init) => (url === '/api/bookings/88/payment' && (init.method ?? 'GET') === 'GET' ? respond(awaiting) : undefined),
      (url) => (url === '/api/bookings/88/payment/review' ? respond({ ...awaiting, status: 'approved', canReview: false, approvedAmount: 1500, balanceDue: 1500 }) : undefined),
    ];
    const user = userEvent.setup();
    render(<mods.TransferPanel bookingId="88" viewer="venue" />);
    expect(await screen.findByText('Waiting for you to verify', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/A screenshot alone isn’t proof of payment/)).toBeTruthy();
    expect(screen.getByText(/The player says they sent/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Money received: approve' }));
    // Approving marks the booking paid, so it asks first; "Not yet" sends nothing.
    let confirm = await screen.findByRole('dialog', { name: 'Approve this payment?' });
    await user.click(within(confirm).getByRole('button', { name: 'Not yet' }));
    expect(calls.find((c) => c.url.endsWith('/review'))).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Money received: approve' }));
    confirm = await screen.findByRole('dialog', { name: 'Approve this payment?' });
    await user.click(within(confirm).getByRole('button', { name: 'Yes, money received' }));
    expect(await screen.findByText('Payment verified', {}, WAIT)).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith('/review'))!.body).toEqual({ decision: 'approve' });
    expect(screen.getByRole('button', { name: /Balance of PKR 1,500 received/ })).toBeTruthy();
  });

  it('needs a reason to reject, and sends it to the player', async () => {
    routes = [
      (url, init) => (url === '/api/bookings/88/payment' && (init.method ?? 'GET') === 'GET' ? respond(awaiting) : undefined),
      (url) => (url === '/api/bookings/88/payment/review' ? respond({ ...awaiting, status: 'rejected', canReview: false, reviewNote: 'Wrong amount' }) : undefined),
    ];
    const user = userEvent.setup();
    render(<mods.TransferPanel bookingId="88" viewer="venue" />);
    await user.click(await screen.findByRole('button', { name: 'Not received' }, WAIT));
    await user.click(screen.getByRole('button', { name: 'Reject payment' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 5 characters/);
    expect(calls.some((c) => c.url.endsWith('/review'))).toBe(false);
    await user.type(screen.getByLabelText(/Why couldn’t you verify it/), 'Wrong amount');
    await user.click(screen.getByRole('button', { name: 'Reject payment' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/review'))?.body).toEqual({ decision: 'reject', note: 'Wrong amount' }), WAIT);
  });
});

describe('the owner’s payment details', () => {
  it('validates the account number and saves the details', async () => {
    const saved = { accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', instructions: '', advancePercent: 50, hasQr: false, updatedAt: new Date().toISOString() };
    routes = [
      (url, init) => (url === '/api/owners/me/payment-account' && (init.method ?? 'GET') === 'GET' ? respond({ account: null }) : undefined),
      (url, init) => (url === '/api/owners/me/payment-account' && init.method === 'PUT' ? respond({ account: saved }) : undefined),
    ];
    const user = userEvent.setup();
    render(
      <mods.ToastProvider>
        <mods.PaymentDetailsSection onDirtyChange={() => undefined} />
      </mods.ToastProvider>,
    );
    await user.type(await screen.findByLabelText('Account title', {}, WAIT), 'Arena Sports');
    await user.type(screen.getByLabelText('Bank name'), 'Meezan Bank');
    await user.type(screen.getByLabelText('Account number or IBAN'), '123');
    await user.selectOptions(screen.getByLabelText('Due up front'), '50');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/6 to 24 digits/)).toBeTruthy();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    await user.clear(screen.getByLabelText('Account number or IBAN'));
    await user.type(screen.getByLabelText('Account number or IBAN'), '01234567890');
    await user.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ accountTitle: 'Arena Sports', bankName: 'Meezan Bank', accountNumber: '01234567890', advancePercent: 50 }), WAIT);
    expect(calls.find((c) => c.method === 'PUT')!.body).not.toHaveProperty('qrImage'); // no QR chosen: the current one is kept
  });

  it('refuses images that aren’t PNG, JPEG or WebP, or are too large', async () => {
    await expect(mods.readImage(new File(['x'], 'a.gif', { type: 'image/gif' }), 1024)).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(mods.readImage(new File([new Uint8Array(2048)], 'a.png', { type: 'image/png' }), 1024)).rejects.toThrow(/at most 1 KB/);
    await expect(mods.readImage(new File([new Uint8Array(10)], 'a.png', { type: 'image/png' }), 1024)).resolves.toMatch(/^data:image\/png;base64,/);
  });
});
