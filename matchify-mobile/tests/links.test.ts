import { resolveApiUrl } from '@/lib/config';
import { appPath } from '@/lib/links';
import { tabsFor } from '@/lib/roles';

describe('links in notifications', () => {
  it.each([
    ['/my-bookings', 'player', '/bookings'],
    ['/bookings/12', 'ground_owner', '/booking/12'],
    ['/bookings/12', 'player', '/notifications'],
    ['/matches/5?tab=chat', 'team_captain', '/match/5'],
    ['/matches/5', 'facility_staff', '/notifications'],
    ['/discover/3', 'player', '/facility/3'],
    ['/wallet', 'ground_owner', '/wallet'],
    ['/wallet', 'facility_staff', '/notifications'],
  ] as const)('%s for a %s opens %s', (path, role, expected) => expect(appPath(path, role)).toBe(expected));

  it.each(['https://evil.example/matches/5', '//evil.example', '/matches/5/../../settings/password', '/reset-password?token=x', 'javascript:alert(1)', '', null, 42, {}])(
    'anything else (%p) only opens the list',
    (path) => expect(appPath(path, 'player')).toBe('/notifications'),
  );
});

it('a released app refuses to run against plain http', () => {
  expect(() => resolveApiUrl('http://api.matchify.pk/api', false)).toThrow(/https/);
  expect(() => resolveApiUrl(undefined, false)).toThrow(/https/);
  expect(resolveApiUrl('https://api.matchify.pk/api/', false)).toBe('https://api.matchify.pk/api');
  expect(resolveApiUrl(undefined, true)).toBe('http://10.0.2.2:4000/api');
});

it('facility accounts don’t get player tabs', () => {
  expect(tabsFor('ground_owner')).not.toContain('discover');
  expect(tabsFor('admin')).toEqual(['index', 'approvals', 'profile']);
});
