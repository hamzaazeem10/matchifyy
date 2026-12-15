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
    ['/wallet', 'ground_owner', '/notifications'], // there is no wallet any more
    ['/wallet', 'facility_staff', '/notifications'],
    ['/facilities', 'ground_owner', '/venues'],
    ['/facilities/9', 'ground_owner', '/venue/9'],
    ['/facilities', 'facility_staff', '/notifications'],
    ['/facilities/9', 'player', '/notifications'],
    ['/payments', 'ground_owner', '/payments'],
    ['/payments', 'facility_staff', '/notifications'],
    ['/schedule', 'facility_staff', '/schedule'],
    ['/schedule', 'player', '/notifications'],
    ['/tournaments/30', 'team_captain', '/tournament/30'],
    ['/tournaments/30', 'ground_owner', '/tournament/30'],
    ['/tournaments/30', 'admin', '/notifications'],
    ['/teams/70', 'player', '/team/70'],
    ['/teams/70', 'ground_owner', '/notifications'],
    ['/players/9', 'player', '/player/9'],
    ['/players/9', 'facility_staff', '/notifications'],
    ['/bookings/41', 'admin', '/booking/41'],
    ['/analytics', 'ground_owner', '/insights'],
    ['/analytics', 'facility_staff', '/notifications'],
    ['/admin/users', 'admin', '/people'],
    ['/admin/reviews', 'ground_owner', '/notifications'],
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
  expect(tabsFor('admin')).toEqual(['index', 'approvals', 'bookings', 'people', 'profile']);
});

it('only owners get the Venues tab: staff work the front desk, players and admins never see it', () => {
  expect(tabsFor('ground_owner')).toEqual(['index', 'venues', 'schedule', 'bookings', 'profile']);
  expect(tabsFor('facility_staff')).toEqual(['index', 'schedule', 'bookings', 'profile']);
  for (const role of ['player', 'team_captain', 'admin'] as const) expect(tabsFor(role)).not.toContain('venues');
});
