import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@/types';

/** Global search with the live backend: real data only, never the demo directory. */
const respond = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.startsWith('/api/grounds')) return respond([{ id: '41', name: 'Gulberg Arena', city: 'Lahore', owner_id: '5' }]);
  if (url.startsWith('/api/courts')) return respond([{ id: '77', name: 'Gulberg Court 1', ground_id: '41', sport: { name: 'Futsal' } }]);
  return respond({ data: [], total: 0 });
});

let searchService: typeof import('@/services/searchService').searchService;

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings,community');
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  searchService = (await import('@/services/searchService')).searchService;
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('global search with the live backend', () => {
  it('finds an owner’s own venues and courts from the server', async () => {
    const owner: AuthUser = { id: '5', full_name: 'Kamran Owner', email: 'k@matchify.pk', role: 'ground_owner' };
    const results = await searchService.search('gulberg', owner);
    expect(results.filter((r) => r.group === 'Facilities').map((r) => r.title)).toEqual(['Gulberg Arena']);
    expect(results.filter((r) => r.group === 'Courts').map((r) => r.title)).toEqual(['Gulberg Court 1']);
  });

  it('never offers demo players, whose profiles don’t exist on the server', async () => {
    const player: AuthUser = { id: '9', full_name: 'Sana Player', email: 's@matchify.pk', role: 'player' };
    const results = await searchService.search('ali', player);
    expect(results.filter((r) => r.group === 'Players')).toEqual([]);
  });
});
