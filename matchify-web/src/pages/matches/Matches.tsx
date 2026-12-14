import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarX2, Plus, SearchX } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { CreateMatchModal } from '@/components/matches/CreateMatchModal';
import { MyInvitations } from '@/components/ai/MatchInvites';
import { MatchCard } from '@/components/matches/MatchCard';
import { MatchFilters } from '@/components/matches/MatchFilters';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { DEFAULT_MATCH_PAGE_SIZE, matchService } from '@/services/matchService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import type { MatchFilterState, MatchListResult, MatchSummary, MyRequestView } from '@/types';
import { RecommendedGames } from '@/components/matches/RecommendedGames';

type TabKey = 'find' | 'mine' | 'requests';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'find', label: 'Find a match' },
  { key: 'mine', label: 'My matches' },
  { key: 'requests', label: 'My requests' },
];

const defaultFilters: MatchFilterState = { search: '', sportId: 'all', skillLevel: 'all', region: 'all', onlyWithSpots: true };

type Loaded =
  | { key: string; tab: 'find'; result: MatchListResult }
  | { key: string; tab: 'mine'; matches: MatchSummary[] }
  | { key: string; tab: 'requests'; requests: MyRequestView[] };

const requestLabel = { pending: 'Pending', accepted: 'Accepted', rejected: 'Declined' } as const;
const requestTone = { pending: 'warning', accepted: 'brand', rejected: 'neutral' } as const;

export function Matches() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [tab, setTab] = useState<TabKey>('find');
  const [filters, setFilters] = useState<MatchFilterState>(defaultFilters);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(filters.search, 300);
  const [creating, setCreating] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<MyRequestView | null>(null);

  const key = useMemo(
    () => JSON.stringify({ tab, search: debouncedSearch, sport: filters.sportId, skill: filters.skillLevel, region: filters.region, spots: filters.onlyWithSpots, page }),
    [tab, debouncedSearch, filters.sportId, filters.skillLevel, filters.region, filters.onlyWithSpots, page]
  );

  const { state, reload } = useLoad<Loaded>(async () => {
    if (!user) throw new Error('Not signed in');
    if (tab === 'find') {
      const result = await matchService.list(
        { scope: 'find', search: debouncedSearch, sportId: filters.sportId, skillLevel: filters.skillLevel, region: filters.region, onlyWithSpots: filters.onlyWithSpots, page, pageSize: DEFAULT_MATCH_PAGE_SIZE },
        user
      );
      return { key, tab: 'find', result };
    }
    if (tab === 'mine') return { key, tab: 'mine', matches: (await matchService.list({ scope: 'mine', pageSize: 500 }, user)).data };
    return { key, tab: 'requests', requests: await matchService.listMyRequests(user) };
  }, key);

  // Show data only once it's for what's on screen now; otherwise we're still loading the new tab or filter.
  const loaded = state.status === 'ready' && state.data.key === key ? state.data : null;
  const stale = state.status === 'ready' && state.data.key !== key ? state.data : null;

  const hasFilters = filters.search !== '' || filters.sportId !== 'all' || filters.skillLevel !== 'all' || filters.region !== 'all' || !filters.onlyWithSpots;
  const patchFilters = useCallback((patch: Partial<MatchFilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  }, []);

  async function withdraw(request: MyRequestView) {
    if (!user) return;
    try {
      await matchService.withdrawRequest(user, request.id);
      toast({ title: 'Request withdrawn', description: request.match.title, tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'We couldn’t withdraw that request', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  const loadingView = (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading matches">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Skeleton key={i} className="h-52" />
      ))}
    </div>
  );

  const grid = (matches: MatchSummary[], dim = false) => (
    <div className={['grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 xl:grid-cols-3', dim ? 'opacity-60' : ''].join(' ')} aria-busy={dim}>
      {matches.map((m) => (
        <MatchCard key={m.id} match={m} />
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Matches</h1>
          <p className="mt-1 text-sm text-text-muted">Join a game that needs players, or open your own booking to others.</p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>
          Create match
        </Button>
      </div>

      <MyInvitations />

      <Tabs
        label="Matches"
        tabs={tabs}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
      />

      {tab === 'find' && <RecommendedGames />}

      {tab === 'find' && <MatchFilters filters={filters} onChange={patchFilters} hasFilters={hasFilters} onClear={() => { setFilters(defaultFilters); setPage(1); }} />}

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load matches" onRetry={reload} />
      ) : !loaded && !stale ? (
        loadingView
      ) : tab === 'find' ? (
        (() => {
          const data = loaded?.tab === 'find' ? loaded.result : stale?.tab === 'find' ? stale.result : null;
          if (!data) return loadingView;
          return data.total === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No matches found"
              description="Try a different sport or area, switch off “Only with spots”, or create your own match."
              action={
                <Button variant="secondary" onClick={() => { setFilters(defaultFilters); setPage(1); }}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <>
              <p className="text-sm text-text-muted" aria-live="polite">
                {data.total} {data.total === 1 ? 'match' : 'matches'} found
              </p>
              <h2 className="sr-only">Matches</h2>
              {grid(data.data, !loaded)}
              <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={data.pageSize} onPageChange={setPage} itemLabel="matches" />
            </>
          );
        })()
      ) : tab === 'mine' ? (
        loaded?.tab !== 'mine' ? (
          loadingView
        ) : loaded.matches.length === 0 ? (
          <EmptyState icon={CalendarX2} title="You’re not in any matches yet" description="Find a match to join, or open one of your bookings to other players." />
        ) : (
          <div className="flex flex-col gap-8">
            {(() => {
              const upcoming = loaded.matches.filter((m) => m.lifecycle === 'scheduled');
              const past = loaded.matches.filter((m) => m.lifecycle !== 'scheduled');
              return (
                <>
                  <section aria-label="Upcoming matches">
                    <h2 className="mb-3 text-lg text-text">Upcoming</h2>
                    {upcoming.length === 0 ? <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">Nothing coming up.</p> : grid(upcoming)}
                  </section>
                  {past.length > 0 && (
                    <section aria-label="Past and cancelled matches">
                      <h2 className="mb-3 text-lg text-text">Past and cancelled</h2>
                      {grid(past)}
                    </section>
                  )}
                </>
              );
            })()}
          </div>
        )
      ) : loaded?.tab !== 'requests' ? (
        loadingView
      ) : loaded.requests.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title="No join requests"
          description="When you ask to join a match, you can follow the organiser’s answer here."
          action={
            <Button variant="secondary" onClick={() => setTab('find')}>
              Find a match
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {loaded.requests.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between" aria-label={`Request for ${r.match.title}`}>
              <div className="min-w-0">
                <Link to={`/matches/${r.match.id}`} className="text-sm text-text hover:text-brand">
                  {r.match.title}
                </Link>
                <p className="mt-0.5 text-xs text-text-muted">
                  {r.match.facilityName} · {formatDateLabel(r.match.date)}, {formatTimeRange(r.match.startTime, r.match.endTime)}
                  {r.match.lifecycle !== 'scheduled' ? ` · ${r.match.lifecycle === 'cancelled' ? 'cancelled' : 'played'}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={requestTone[r.status]} dot>
                  {requestLabel[r.status]}
                </Badge>
                {r.status === 'pending' && r.match.lifecycle === 'scheduled' && (
                  <Button size="sm" variant="secondary" onClick={() => setWithdrawTarget(r)}>
                    Withdraw
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {creating && (
        <CreateMatchModal
          onClose={() => setCreating(false)}
          onCreated={(match) => {
            setCreating(false);
            toast({ title: 'Match created', description: 'Players can now ask to join.', tone: 'success' });
            navigate(`/matches/${match.id}`);
          }}
        />
      )}

      <ConfirmDialog
        open={!!withdrawTarget}
        title="Withdraw your request?"
        description={withdrawTarget ? `You’ll no longer be waiting to join ${withdrawTarget.match.title}. You can ask again later.` : ''}
        confirmLabel="Withdraw request"
        cancelLabel="Keep request"
        danger
        onClose={() => setWithdrawTarget(null)}
        onConfirm={() => {
          return withdrawTarget ? withdraw(withdrawTarget) : undefined;
        }}
      />
    </div>
  );
}
