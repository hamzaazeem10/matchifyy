import { adminService } from './adminService';
import { isLive, mockDelay, USE_MOCK_DATA } from './api';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { discoveryService } from './discoveryService';
import { groundService } from './groundService';
import { matchService } from './matchService';
import { playerDirectory } from './people';
import { teamService } from './teamService';
import { tournamentService } from './tournamentService';
import { getNavSections } from '@/utils/navigation';
import type { AuthUser } from '@/types';

export type SearchGroup = 'Pages' | 'Facilities' | 'Courts' | 'Matches' | 'Teams' | 'Tournaments' | 'Players' | 'Bookings' | 'Users';

export interface SearchResult {
  id: string;
  group: SearchGroup;
  title: string;
  subtitle?: string;
  path: string;
}

/** The order groups appear in the overlay. */
export const SEARCH_GROUP_ORDER: SearchGroup[] = ['Pages', 'Bookings', 'Facilities', 'Courts', 'Matches', 'Teams', 'Tournaments', 'Players', 'Users'];
export const MIN_SEARCH_LENGTH = 2;
const PER_GROUP = 4;

// ---------------------------------------------------------------------------
// MOCK COMPOSITION over the services each page already uses. Search is role-aware: you only ever get results from
// areas your role can open, and the backend must enforce the same (`GET /search?q=`). One failing source never blanks
// the rest of the results.
// ---------------------------------------------------------------------------

function pageResults(viewer: AuthUser, needle: string): SearchResult[] {
  return getNavSections(viewer.role)
    .flatMap((s) => s.items)
    .filter((i) => !needle || i.label.toLowerCase().includes(needle))
    .slice(0, needle ? PER_GROUP : 20) // every main page of the largest menu
    .map((i) => ({ id: `page:${i.path}`, group: 'Pages' as const, title: i.label, subtitle: 'Go to page', path: i.path }));
}

type Source = () => Promise<SearchResult[]>;

function sourcesFor(viewer: AuthUser, q: string): Source[] {
  const needle = q.toLowerCase();
  switch (viewer.role) {
    case 'player':
    case 'team_captain':
      return [
        async () => (await discoveryService.search({ search: q, pageSize: PER_GROUP })).data.map((f) => ({ id: f.id, group: 'Facilities' as const, title: f.name, subtitle: `${f.area}, ${f.region}`, path: `/discover/${f.id}` })),
        async () => {
          const [a, b] = await Promise.all([matchService.list({ scope: 'find', search: q, onlyWithSpots: false, pageSize: PER_GROUP }, viewer), matchService.list({ scope: 'mine', search: q, pageSize: PER_GROUP }, viewer)]);
          return [...new Map([...b.data, ...a.data].map((m) => [m.id, m])).values()].slice(0, PER_GROUP).map((m) => ({ id: m.id, group: 'Matches' as const, title: m.title, subtitle: `${m.facilityName} · ${m.date}`, path: `/matches/${m.id}` }));
        },
        async () => {
          const [a, b] = await Promise.all([teamService.list({ scope: 'find', search: q, pageSize: PER_GROUP }, viewer), teamService.list({ scope: 'mine', search: q, pageSize: PER_GROUP }, viewer)]);
          return [...new Map([...b.data, ...a.data].map((t) => [t.id, t])).values()].slice(0, PER_GROUP).map((t) => ({ id: t.id, group: 'Teams' as const, title: t.name, subtitle: `${t.sportName} · captain ${t.captainName}`, path: `/teams/${t.id}` }));
        },
        async () => (await tournamentService.list({ search: q, pageSize: PER_GROUP }, viewer)).data.map((t) => ({ id: t.id, group: 'Tournaments' as const, title: t.name, subtitle: `${t.sportName} · ${t.facilityName}`, path: `/tournaments/${t.id}` })),
        // The demo directory only. With the live backend there's no player-wide search endpoint, and the demo names
        // would link to profiles that don't exist, so live search leaves players out (find them via teams or matches).
        async () =>
          (isLive('community') ? [] : playerDirectory())
            .filter((p) => p.playerId !== viewer.id && p.name.toLowerCase().includes(needle))
            .slice(0, PER_GROUP)
            .map((p) => ({ id: p.playerId, group: 'Players' as const, title: p.name, subtitle: 'Player', path: `/players/${p.playerId}` })),
      ];
    case 'ground_owner':
      return [
        async () => (await bookingService.list({ search: q, pageSize: PER_GROUP })).data.map((b) => ({ id: b.id, group: 'Bookings' as const, title: `${b.reference} · ${b.player_name}`, subtitle: `${b.courtName} · ${b.facilityName}`, path: `/bookings/${b.id}` })),
        // Live: the backend already scopes /grounds and /courts to what this owner manages.
        async () =>
          (isLive('venues') ? await groundService.getAll() : groundService.getSnapshot().filter((f) => f.owner_id === viewer.id))
            .filter((f) => `${f.name} ${f.city}`.toLowerCase().includes(needle))
            .slice(0, PER_GROUP)
            .map((f) => ({ id: f.id, group: 'Facilities' as const, title: f.name, subtitle: f.city, path: `/facilities/${f.id}` })),
        async () => {
          const courts = isLive('venues')
            ? await courtService.getAll()
            : (() => {
                const mine = new Set(groundService.getSnapshot().filter((f) => f.owner_id === viewer.id).map((f) => f.id));
                return courtService.getSnapshot().filter((c) => mine.has(c.ground_id));
              })();
          return courts
            .filter((c) => `${c.name} ${c.sport.name}`.toLowerCase().includes(needle))
            .slice(0, PER_GROUP)
            .map((c) => ({ id: c.id, group: 'Courts' as const, title: c.name, subtitle: c.sport.name, path: `/courts?facility=${c.ground_id}` }));
        },
        async () => (await tournamentService.list({ search: q, pageSize: PER_GROUP }, viewer)).data.map((t) => ({ id: t.id, group: 'Tournaments' as const, title: t.name, subtitle: `${t.sportName} · ${t.facilityName}`, path: `/tournaments/${t.id}` })),
      ];
    case 'facility_staff':
      return [
        async () => (await bookingService.list({ search: q, pageSize: PER_GROUP })).data.map((b) => ({ id: b.id, group: 'Bookings' as const, title: `${b.reference} · ${b.player_name}`, subtitle: `${b.courtName} · ${b.facilityName}`, path: `/bookings/${b.id}` })),
      ];
    case 'admin':
      return [
        async () =>
          (await adminService.listUsers({ search: q, pageSize: PER_GROUP }, viewer)).data.map((u) => ({
            id: u.id,
            group: 'Users' as const,
            title: u.fullName,
            subtitle: u.email,
            path: u.role === 'player' || u.role === 'team_captain' ? `/players/${u.id}` : '/admin/users',
          })),
        async () => (await adminService.listFacilities({ search: q, pageSize: PER_GROUP }, viewer)).data.map((f) => ({ id: f.id, group: 'Facilities' as const, title: f.name, subtitle: `${f.city} · ${f.ownerName}`, path: '/admin/facilities' })),
      ];
    default:
      return [];
  }
}

export const searchService = {
  /**
   * Searches across the other services (each live or demo per VITE_LIVE_MODULES); the backend has no single /search
   * endpoint, so this also works with VITE_LIVE_MODULES=all.
   */
  async search(query: string, viewer: AuthUser): Promise<SearchResult[]> {
    {
      const q = query.trim();
      // Too short to search the data (one letter): keep offering every shortcut instead of filtering them down to nothing.
      if (q.length < MIN_SEARCH_LENGTH) return mockDelay(pageResults(viewer, ''), USE_MOCK_DATA ? 120 : 0);
      const pages = pageResults(viewer, q.toLowerCase());
      const settled = await Promise.allSettled(sourcesFor(viewer, q).map((run) => run()));
      const results = [...pages, ...settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))];
      return mockDelay(results.sort((a, b) => SEARCH_GROUP_ORDER.indexOf(a.group) - SEARCH_GROUP_ORDER.indexOf(b.group)), USE_MOCK_DATA ? 150 : 0);
    }
  },
};
