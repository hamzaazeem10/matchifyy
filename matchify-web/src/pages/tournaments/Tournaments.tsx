import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, SearchX, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { CreateTournamentModal } from '@/components/tournaments/CreateTournamentModal';
import { TournamentCard } from '@/components/tournaments/TournamentCard';
import { Leaderboard } from '@/components/tournaments/Leaderboard';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { DEFAULT_TOURNAMENT_PAGE_SIZE, tournamentService } from '@/services/tournamentService';
import { sportsCatalog } from '@/data/sportsData';
import type { TournamentListResult, TournamentStatus } from '@/types';

export function Tournaments() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [sportId, setSportId] = useState('all');
  const [status, setStatus] = useState<TournamentStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const debounced = useDebouncedValue(search, 300);
  const isOwner = user?.role === 'ground_owner';

  const key = useMemo(() => JSON.stringify({ debounced, sportId, status, page }), [debounced, sportId, status, page]);
  const { state, reload } = useLoad<{ key: string; result: TournamentListResult }>(async () => {
    if (!user) throw new Error('Not signed in');
    return { key, result: await tournamentService.list({ search: debounced, sportId, status, page, pageSize: DEFAULT_TOURNAMENT_PAGE_SIZE }, user) };
  }, key);

  const data = state.status === 'ready' ? state.data : null;
  const fresh = data?.key === key;
  const clear = () => {
    setSearch('');
    setSportId('all');
    setStatus('all');
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Tournaments</h1>
          <p className="mt-1 text-sm text-text-muted">{isOwner ? 'The knockout tournaments and leagues you host at your facilities.' : 'Knockout tournaments and leagues for teams in Islamabad and Rawalpindi.'}</p>
        </div>
        {isOwner && (
          <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            Create tournament
          </Button>
        )}
      </div>

      <Card padding="sm" className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_12rem_12rem]">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by tournament, facility or sport…"
            aria-label="Search tournaments"
            className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
        <Select value={sportId} onChange={(e) => { setSportId(e.target.value); setPage(1); }} aria-label="Filter by sport">
          <option value="all">All sports</option>
          {sportsCatalog.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value as TournamentStatus | 'all'); setPage(1); }} aria-label="Filter by status">
          <option value="all">Any status</option>
          <option value="registration">Registration</option>
          <option value="in_progress">In progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </Select>
      </Card>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load tournaments" onRetry={reload} />
      ) : !data ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading tournaments">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : data.result.total === 0 ? (
        <EmptyState
          icon={search || sportId !== 'all' || status !== 'all' ? SearchX : Trophy}
          title={search || sportId !== 'all' || status !== 'all' ? 'No tournaments match' : 'No tournaments yet'}
          description={isOwner ? 'Create the first one at your facility.' : 'Check back soon, or try different filters.'}
          action={
            search || sportId !== 'all' || status !== 'all' ? (
              <Button variant="secondary" onClick={clear}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <h2 className="sr-only">Tournaments</h2>
          <p className="text-sm text-text-muted" aria-live="polite">
            {data.result.total} {data.result.total === 1 ? 'tournament' : 'tournaments'}
          </p>
          <div className={['grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 xl:grid-cols-3', fresh ? '' : 'opacity-60'].join(' ')} aria-busy={!fresh}>
            {data.result.data.map((t) => (
              <TournamentCard key={t.id} tournament={t} />
            ))}
          </div>
          <Pagination page={data.result.page} totalPages={data.result.totalPages} total={data.result.total} pageSize={data.result.pageSize} onPageChange={setPage} itemLabel="tournaments" />
        </>
      )}

      {!isOwner && <Leaderboard sportId={sportId} />}

      {creating && (
        <CreateTournamentModal
          onClose={() => setCreating(false)}
          onSubmit={async (input) => {
            if (!user) return;
            const t = await tournamentService.create(user, input);
            toast({ title: 'Tournament created', description: 'Teams can now register.', tone: 'success' });
            navigate(`/tournaments/${t.id}`);
          }}
        />
      )}
    </div>
  );
}
