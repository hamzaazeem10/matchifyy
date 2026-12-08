import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** With VITE_LIVE_MODULES including "people", notifications, reviews, reliability and preferences use the backend. */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const player = { id: '7', full_name: 'Player', email: 'p@x.pk', role: 'player' as const };
const admin = { id: '1', full_name: 'Admin', email: 'a@x.pk', role: 'admin' as const };

let fetchMock: ReturnType<typeof vi.fn>;
let m: {
  notificationService: typeof import('@/services/notificationService').notificationService;
  reviewService: typeof import('@/services/reviewService').reviewService;
  profileService: typeof import('@/services/profileService').profileService;
  settingsService: typeof import('@/services/settingsService').settingsService;
  adminService: typeof import('@/services/adminService').adminService;
  bookingService: typeof import('@/services/bookingService').bookingService;
  readEventStream: typeof import('@/services/api').readEventStream;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings,people');
  vi.resetModules();
  fetchMock = vi.fn(async () => respond({}));
  vi.stubGlobal('fetch', fetchMock);
  m = {
    notificationService: (await import('@/services/notificationService')).notificationService,
    reviewService: (await import('@/services/reviewService')).reviewService,
    profileService: (await import('@/services/profileService')).profileService,
    settingsService: (await import('@/services/settingsService')).settingsService,
    adminService: (await import('@/services/adminService')).adminService,
    bookingService: (await import('@/services/bookingService')).bookingService,
    readEventStream: (await import('@/services/api')).readEventStream,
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

/** A fake SSE response that sends the given chunks, then ends. */
function streamOf(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((c) => controller.enqueue(encoder.encode(c)));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

describe('live people module', () => {
  it('notifications: list, read, read all', async () => {
    await m.notificationService.getAll('player');
    expect(lastCall()).toMatchObject({ url: '/api/notifications', method: 'GET' });
    await m.notificationService.markAsRead('player', '12');
    expect(lastCall()).toMatchObject({ url: '/api/notifications/12/read', method: 'PATCH' });
    await m.notificationService.markAllAsRead('player');
    expect(lastCall()).toMatchObject({ url: '/api/notifications/read-all', method: 'PATCH' });
  });

  it('reads server-sent events, including ones split across chunks', async () => {
    fetchMock.mockResolvedValueOnce(streamOf(['retry: 10000\n\nevent: ready\ndata: {}\n\n', 'event: notif', 'ication\ndata: {}\n\n: keep-alive\n\n']));
    const events: string[] = [];
    await m.readEventStream('/notifications/stream', (e) => events.push(e), new AbortController().signal);
    expect(events).toEqual(['ready', 'notification']);
    expect(lastCall().url).toBe('/api/notifications/stream');
  });

  it('subscribe() calls back on each live notification and stops when asked', async () => {
    fetchMock.mockResolvedValueOnce(streamOf(['event: ready\ndata: {}\n\nevent: notification\ndata: {}\n\n']));
    const onChange = vi.fn();
    const stop = m.notificationService.subscribe(onChange);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    stop();
  });

  it('reviews, moderation, reliability and preferences', async () => {
    await m.reviewService.create(player, '4', { rating: 5, comment: 'Great' });
    expect(lastCall()).toEqual({ url: '/api/grounds/4/reviews', method: 'POST', body: { rating: 5, comment: 'Great' } });
    await m.adminService.listReviews({ kind: 'facility', page: 1 }, admin);
    expect(lastCall().url).toBe('/api/admin/reviews?kind=facility&page=1');
    await m.adminService.removeReview(admin, { id: '9', kind: 'facility' });
    expect(lastCall()).toMatchObject({ url: '/api/admin/ground-reviews/9', method: 'DELETE' });
    await m.adminService.removeReview(admin, { id: '3', kind: 'player' });
    expect(lastCall()).toMatchObject({ url: '/api/admin/player-reviews/3', method: 'DELETE' });
    await m.profileService.getReliabilityScores(['7', '8']);
    expect(lastCall().url).toBe('/api/players/reliability?ids=7%2C8');
    await m.settingsService.getNotificationPreferences(player);
    expect(lastCall().url).toBe('/api/users/me/notification-preferences');
  });

  it('owners record attendance on the booking', async () => {
    await m.bookingService.markAttendance('5', 'absent');
    expect(lastCall()).toEqual({ url: '/api/bookings/5/attendance', method: 'PUT', body: { status: 'absent' } });
  });
});
