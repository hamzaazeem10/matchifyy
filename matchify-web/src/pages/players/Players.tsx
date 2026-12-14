import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, UserPlus, Users } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Button } from '@/components/ui/Button';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { PlayerTile } from '@/components/players/PlayerTile';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { DEFAULT_DIRECTORY_PAGE_SIZE, profileService } from '@/services/profileService';
import { SKILL_LEVELS } from '@/types';
import type { DirectoryResult, SkillLevel } from '@/types';

/** People who play, by sport. The sport is in the address, so a link such as /players?sport=sport_padel works. */
export function Players() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const sportId = params.get('sport') ?? 'all';
  const [level, setLevel] = useState<SkillLevel | 'all'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebouncedValue(search, 300);

  const key = useMemo(() => JSON.stringify({ sportId, level, debounced, page }), [sportId, level, debounced, page]);
  const { state, reload } = useLoad<{ key: string; result: DirectoryResult }>(async () => {
    if (!user) throw new Error('Not signed in');
    return { key, result: await profileService.listPlayers({ sportId, level, search: debounced, page, pageSize: DEFAULT_DIRECTORY_PAGE_SIZE }, user) };
  }, key);

  // While the next page loads, the last one stays on screen, dimmed.
  const result = state.status === 'ready' ? state.data.result : null;
  const stale = state.status === 'ready' && state.data.key !== key;
  const filtered = sportId !== 'all' || level !== 'all' || search.trim() !== '';
  const isPlayer = user?.role === 'player' || user?.role === 'team_captain';

  function chooseSport(id: string) {
    setParams(id === 'all' ? {} : { sport: id }, { replace: true });
    setPage(1);
  }

  const chip = (selected: boolean) =>
    [
      'flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-colors',
      selected ? 'border-selected bg-selected text-on-selected' : 'border-border bg-surface text-text-muted hover:border-brand/60 hover:text-brand',
    ].join(' ');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="page-title">Players</h1>
          <p className="mt-1 text-sm text-text-muted">Find people who play your sport, at your level.</p>
        </div>
        {isPlayer && (
          <Link to="/settings/sports" className="inline-flex h-10 items-center gap-2 self-start rounded-full border border-border-strong px-5 text-sm font-medium text-text hover:border-brand hover:text-brand">
            <UserPlus size={15} aria-hidden="true" /> Choose the sports you play
          </Link>
        )}
      </div>

      <div role="group" aria-label="Filter by sport" className="flex gap-2 relative overflow-x-auto pb-1">
        <button type="button" aria-pressed={sportId === 'all'} className={chip(sportId === 'all')} onClick={() => chooseSport('all')}>
          All sports
        </button>
        {result?.sports.map((s) => (
          <button key={s.sportId} type="button" aria-pressed={sportId === s.sportId} className={chip(sportId === s.sportId)} onClick={() => chooseSport(s.sportId)}>
            {s.sportName}
            <span className="text-xs tabular-nums">{s.players}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-faint" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search players by name"
            placeholder="Search by name"
            maxLength={80}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="h-11 w-full rounded-xl border border-border bg-surface-raised pl-10 pr-3.5 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
        <Select
          aria-label="Skill level"
          value={level}
          onChange={(e) => {
            setLevel(e.target.value as SkillLevel | 'all');
            setPage(1);
          }}
        >
          <option value="all">Any level</option>
          {SKILL_LEVELS.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </Select>
      </div>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load players" onRetry={reload} />
      ) : !result ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" role="status" aria-busy="true" aria-label="Loading players">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      ) : result.total === 0 ? (
        <EmptyState
          icon={Users}
          title={filtered ? 'No players match' : 'No players yet'}
          description={filtered ? 'Try another sport or level, or clear the search.' : 'Players appear here once they choose the sports they play in Settings.'}
          action={
            filtered ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  setLevel('all');
                  chooseSport('all');
                }}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <h2 className="sr-only">Players found</h2>
          <ul className={['stagger grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4', stale ? 'opacity-60' : ''].join(' ')} aria-busy={stale}>
            {result.data.map((p) => (
              <li key={p.id}>
                <PlayerTile player={p} />
              </li>
            ))}
          </ul>
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={setPage} itemLabel="players" />
        </>
      )}
    </div>
  );
}
