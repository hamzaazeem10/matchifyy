import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** With "reports", "pricing" and "staff" live, dashboards, analytics, admin users, reports, pricing and staff use the backend. */
const respond = (body: unknown, status = 200, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const admin = { id: '1', full_name: 'Admin', email: 'a@x.pk', role: 'admin' as const };

let fetchMock: ReturnType<typeof vi.fn>;
let m: {
  dashboardService: typeof import('@/services/dashboardService').dashboardService;
  analyticsService: typeof import('@/services/analyticsService').analyticsService;
  adminService: typeof import('@/services/adminService').adminService;
  reportService: typeof import('@/services/reportService').reportService;
  pricingService: typeof import('@/services/pricingService').pricingService;
  staffService: typeof import('@/services/staffService').staffService;
  slotService: typeof import('@/services/slotService').slotService;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings,people,community,reports,pricing,staff');
  vi.resetModules();
  fetchMock = vi.fn(async () => respond({}));
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
  m = {
    dashboardService: (await import('@/services/dashboardService')).dashboardService,
    analyticsService: (await import('@/services/analyticsService')).analyticsService,
    adminService: (await import('@/services/adminService')).adminService,
    reportService: (await import('@/services/reportService')).reportService,
    pricingService: (await import('@/services/pricingService')).pricingService,
    staffService: (await import('@/services/staffService')).staffService,
    slotService: (await import('@/services/slotService')).slotService,
  };
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined, headers: init.headers };
};

describe('live reports, pricing and staff', () => {
  it('dashboard, analytics and admin', async () => {
    await m.dashboardService.getOwnerDashboard();
    expect(lastCall().url).toBe('/api/owner/dashboard');
    await m.analyticsService.getReport({ from: '2026-12-01', to: '2026-12-07', facilityId: '3', sportId: 'all', courtId: 'all' });
    expect(lastCall().url).toBe('/api/analytics?from=2026-12-01&to=2026-12-07&ground_id=3&sport_id=all&court_id=all');
    await m.adminService.getOverview(admin);
    expect(lastCall().url).toBe('/api/admin/overview');
    await m.adminService.listUsers({ search: 'ali', role: 'player', status: 'deactivated', page: 2, pageSize: 10 }, admin);
    expect(lastCall().url).toBe('/api/admin/users?search=ali&role=player&status=deactivated&page=2&pageSize=10');
    await m.adminService.setUserSuspended(admin, '9', true, 'Fake listings');
    expect(lastCall()).toMatchObject({ url: '/api/admin/users/9/suspension', method: 'PATCH', body: { suspended: true, reason: 'Fake listings' } });
  });

  it('reports: preview and file download with the access token', async () => {
    await m.reportService.get({ type: 'revenue', from: '2026-12-01', to: '2026-12-31', facilityId: 'all' });
    expect(lastCall().url).toBe('/api/reports/revenue?from=2026-12-01&to=2026-12-31');
    fetchMock.mockResolvedValueOnce(respond('%PDF-1.3', 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="matchify-bookings-2026-12-01-to-2026-12-31.pdf"' }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const name = await m.reportService.download({ type: 'bookings', from: '2026-12-01', to: '2026-12-31', facilityId: '4' }, 'pdf');
    expect(name).toBe('matchify-bookings-2026-12-01-to-2026-12-31.pdf');
    expect(lastCall().url).toBe('/api/reports/bookings?from=2026-12-01&to=2026-12-31&ground_id=4&format=pdf');
    expect(click).toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(respond({ message: 'Only admins can download the user activity report.' }, 403));
    await expect(m.reportService.download({ type: 'users', from: '2026-12-01', to: '2026-12-31' }, 'csv')).rejects.toThrow(/Only admins/);
  });

  it('pricing rules and slot prices', async () => {
    await m.pricingService.list('3');
    expect(lastCall().url).toBe('/api/pricing/rules?facility_id=3');
    const input = { facilityId: '3', name: 'Peak', days: [1, 2] as (1 | 2)[], startTime: '18:00', endTime: '24:00', adjustType: 'percent' as const, adjustValue: 25 };
    await m.pricingService.create(input);
    expect(lastCall()).toMatchObject({ url: '/api/pricing/rules', method: 'POST', body: input });
    await m.pricingService.update('5', input);
    expect(lastCall()).toMatchObject({ url: '/api/pricing/rules/5', method: 'PUT' });
    await m.pricingService.setActive('5', false);
    expect(lastCall()).toEqual(expect.objectContaining({ url: '/api/pricing/rules/5/status', method: 'PATCH', body: { active: false } }));
    await m.pricingService.remove('5');
    expect(lastCall()).toMatchObject({ url: '/api/pricing/rules/5', method: 'DELETE' });
    await m.pricingService.apply('3');
    expect(lastCall()).toMatchObject({ url: '/api/pricing/apply', method: 'POST', body: { facilityId: '3' } });
    await m.pricingService.preview('7', '2026-12-08', '18:00', '19:00', 3000);
    expect(lastCall().url).toBe('/api/pricing/preview?court_id=7&date=2026-12-08&start_time=18%3A00&end_time=19%3A00&price=3000');
    await m.slotService.create({ courtId: '7', date: '2026-12-08', startTime: '18:00', endTime: '19:00', price: '3000', applyPricing: false });
    expect(lastCall().body).toMatchObject({ price: 3000, apply_pricing: false });
  });

  it('staff', async () => {
    await m.staffService.list();
    expect(lastCall().url).toBe('/api/staff');
    await m.staffService.add({ fullName: 'Bilal Raza', email: 'b@x.pk', phone: '03001234567', facilityIds: ['3'] });
    expect(lastCall()).toMatchObject({ url: '/api/staff', method: 'POST', body: { fullName: 'Bilal Raza', facilityIds: ['3'] } });
    await m.staffService.setFacilities('8', ['3', '4']);
    expect(lastCall()).toMatchObject({ url: '/api/staff/8', method: 'PUT', body: { facilityIds: ['3', '4'] } });
    await m.staffService.resendInvite('8');
    expect(lastCall()).toMatchObject({ url: '/api/staff/8/resend-invite', method: 'POST' });
    await m.staffService.remove('8');
    expect(lastCall()).toMatchObject({ url: '/api/staff/8', method: 'DELETE' });
  });
});
