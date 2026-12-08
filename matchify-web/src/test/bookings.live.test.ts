import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** With VITE_LIVE_MODULES including "bookings", these services call the backend instead of the demo data. */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const owner = { id: '5', full_name: 'Owner', email: 'o@x.pk', role: 'ground_owner' as const };
const player = { id: '7', full_name: 'Player', email: 'p@x.pk', role: 'player' as const };

let fetchMock: ReturnType<typeof vi.fn>;
let services: {
  bookingService: typeof import('@/services/bookingService').bookingService;
  paymentService: typeof import('@/services/paymentService').paymentService;
  walletService: typeof import('@/services/walletService').walletService;
  settingsService: typeof import('@/services/settingsService').settingsService;
  ApiRequestError: typeof import('@/services/api').ApiRequestError;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings');
  vi.resetModules();
  fetchMock = vi.fn(async () => respond({}));
  vi.stubGlobal('fetch', fetchMock);
  services = {
    bookingService: (await import('@/services/bookingService')).bookingService,
    paymentService: (await import('@/services/paymentService')).paymentService,
    walletService: (await import('@/services/walletService')).walletService,
    settingsService: (await import('@/services/settingsService')).settingsService,
    ApiRequestError: (await import('@/services/api')).ApiRequestError,
  };
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
};

describe('live bookings', () => {
  it('creates a wallet booking with the idempotency key', async () => {
    await services.bookingService.createBooking(player, { slotId: '42', method: 'wallet', idempotencyKey: 'k-1' });
    expect(lastCall()).toEqual({ url: '/api/bookings', method: 'POST', body: { slot_id: '42', payment_method: 'wallet', idempotency_key: 'k-1' } });
  });

  it('passes a short-wallet refusal through as a 402', async () => {
    fetchMock.mockResolvedValueOnce(respond({ message: 'Your wallet balance (PKR 0) is not enough for this booking.' }, 402));
    const error = await services.bookingService.createBooking(player, { slotId: '42', method: 'wallet', idempotencyKey: 'k-2' }).catch((e) => e);
    expect(error).toBeInstanceOf(services.ApiRequestError);
    expect(error.statusCode).toBe(402);
  });

  it('lists, confirms, cancels and records payments on the backend', async () => {
    await services.bookingService.list({ status: 'pending', paymentStatus: 'void', page: 2, pageSize: 10 });
    expect(lastCall().url).toMatch(/^\/api\/bookings\?/);
    expect(lastCall().url).toContain('payment_status=void');
    await services.bookingService.confirm('9');
    expect(lastCall()).toMatchObject({ url: '/api/bookings/9/confirm', method: 'PATCH' });
    await services.bookingService.cancelByPlayer(player, '9');
    expect(lastCall()).toMatchObject({ url: '/api/bookings/9/cancel', method: 'PATCH' });
    await services.bookingService.markPaid('9', ' Receipt 4 ');
    expect(lastCall()).toEqual({ url: '/api/bookings/9/mark-paid', method: 'POST', body: { reference: 'Receipt 4' } });
    await services.bookingService.listForPlayer(player);
    expect(lastCall().url).toBe('/api/bookings/mine');
  });

  it('reads payments, summary and revenue, and refunds', async () => {
    await services.paymentService.getSummary();
    expect(lastCall().url).toBe('/api/payments/summary');
    await services.paymentService.getRevenueSeries('next7');
    expect(lastCall().url).toBe('/api/payments/revenue?range=next7');
    await services.paymentService.refund('3');
    expect(lastCall()).toMatchObject({ url: '/api/payments/3/refund', method: 'POST' });
  });

  it('uses the wallet and booking-settings endpoints', async () => {
    await services.walletService.get(player.id);
    expect(lastCall().url).toBe('/api/wallet');
    await services.walletService.topUp(player.id, 1000, 'k-3');
    expect(lastCall()).toEqual({ url: '/api/wallet/topup', method: 'POST', body: { amount: 1000, idempotency_key: 'k-3' } });
    await services.walletService.withdraw(owner.id, 500, 'k-4');
    expect(lastCall()).toMatchObject({ url: '/api/wallet/payout', body: { amount: 500, idempotency_key: 'k-4' } });
    await services.walletService.transactions(player.id, 2, 10);
    expect(lastCall().url).toBe('/api/wallet/transactions?page=2&page_size=10');
    await services.settingsService.getBookingSettings(owner);
    expect(lastCall().url).toBe('/api/owners/me/booking-settings');
  });
});
