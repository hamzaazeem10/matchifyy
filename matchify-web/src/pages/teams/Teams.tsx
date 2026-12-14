import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search, SearchX, Shield } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { TeamCard } from '@/components/teams/TeamCard';
import { TeamFormModal } from '@/components/teams/TeamFormModal';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { DEFAULT_TEAM_PAGE_SIZE, teamService } from '@/services/teamService';
import { sportsCatalog } from '@/data/sportsData';
import { formatRelativeTime } from '@/utils/formatters';
import type { MyTeamInvitation, MyTeamRequest, TeamListResult, TeamSummary } from '@/types';

type TabKey = 'mine' | 'find' | 'invitations';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'mine', label: 'My teams' },
  { key: 'find', label: 'Find teams' },
  { key: 'invitations', label: 'Invitations & requests' },
];

type Loaded =
  | { key: string; tab: 'mine'; teams: TeamSummary[] }
  | { key: string; tab: 'find'; result: TeamListResult }
  | { key: string; tab: 'invitations'; invitations: MyTeamInvitation[]; requests: MyTeamRequest[] };

export function Teams() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [tab, setTab] = useState<TabKey>('mine');
  const [search, setSearch] = useState('');
  const [sportId, setSportId] = useState('all');
  const [page, setPage] = useState(1);
  const debounced = useDebouncedValue(search, 300);
  const [creating, setCreating] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<MyTeamRequest | null>(null);
  const [declineTarget, setDeclineTarget] = useState<MyTeamInvitation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const key = useMemo(() => JSON.stringify({ tab, debounced, sportId, page }), [tab, debounced, sportId, page]);

  const { state, reload } = useLoad<Loaded>(async () => {
    if (!user) throw new Error('Not signed in');
    if (tab === 'mine') return { key, tab: 'mine', teams: (await teamService.list({ scope: 'mine', pageSize: 200 }, user)).data };
    if (tab === 'find') return { key, tab: 'find', result: await teamService.list({ scope: 'find', search: debounced, sportId, page, pageSize: DEFAULT_TEAM_PAGE_SIZE }, user) };
    const [invitations, requests] = await Promise.all([teamService.listMyInvitations(user), teamService.listMyRequests(user)]);
    return { key, tab: 'invitations', invitations, requests };
  }, key);

  const loaded = state.status === 'ready' && state.data.key === key ? state.data : null;
  const stale = state.status === 'ready' ? state.data : null;
  const canCreate = user?.role === 'team_captain';

  const answer = useCallback(
    async (invitation: MyTeamInvitation, decision: 'accepted' | 'declined') => {
      if (!user) return;
      setBusy(invitation.id);
      try {
        const { teamId } = await teamService.respondToInvitation(user, invitation.id, decision);
        if (decision === 'accepted') {
          toast({ title: `You joined ${invitation.team.name}`, tone: 'success' });
          navigate(`/teams/${teamId}`);
        } else {
          toast({ title: 'Invitation declined', description: invitation.team.name, tone: 'success' });
          reload();
        }
      } catch (err) {
        toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
        reload();
      } finally {
        setBusy(null);
      }
    },
    [user, toast, navigate, reload]
  );

  async function withdraw(request: MyTeamRequest) {
    if (!user) return;
    try {
      await teamService.withdrawRequest(user, request.id);
      toast({ title: 'Request withdrawn', description: request.team.name, tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'We couldn’t withdraw that request', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  const skeleton = (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true" aria-label="Loading teams">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-40" />
      ))}
    </div>
  );
  const grid = (teams: TeamSummary[], dim = false) => (
    <>
    <h2 className="sr-only">Teams</h2>
    <div className={['grid grid-cols-1 gap-5 transition-opacity sm:grid-cols-2 xl:grid-cols-3', dim ? 'opacity-60' : ''].join(' ')} aria-busy={dim}>
      {teams.map((t) => (
        <TeamCard key={t.id} team={t} />
      ))}
    </div>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Teams</h1>
          <p className="mt-1 text-sm text-text-muted">{canCreate ? 'Run your own team, or join one.' : 'Find a team to play with. Team captains can create new ones.'}</p>
        </div>
        {canCreate && (
          <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            Create team
          </Button>
        )}
      </div>

      <Tabs
        label="Teams"
        tabs={tabs}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
      />

      {tab === 'find' && (
        <Card padding="sm" className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_14rem]">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
            <input
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search by team, captain or sport…"
              aria-label="Search teams"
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
        </Card>
      )}

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load teams" onRetry={reload} />
      ) : !stale ? (
        skeleton
      ) : tab === 'mine' ? (
        loaded?.tab !== 'mine' ? (
          skeleton
        ) : loaded.teams.length === 0 ? (
          <EmptyState
            icon={Shield}
            title="You’re not on a team yet"
            description={canCreate ? 'Create a team and invite your friends, or find a team to join.' : 'Find a team to join, or wait for a captain to invite you.'}
            action={
              <Button variant="secondary" onClick={() => setTab('find')}>
                Find teams
              </Button>
            }
          />
        ) : (
          grid(loaded.teams)
        )
      ) : tab === 'find' ? (
        (() => {
          const data = stale.tab === 'find' ? stale.result : null;
          if (!data) return skeleton;
          return data.total === 0 ? (
            <EmptyState icon={SearchX} title="No teams found" description="Try a different name or sport." action={<Button variant="secondary" onClick={() => { setSearch(''); setSportId('all'); }}>Clear filters</Button>} />
          ) : (
            <>
              <p className="text-sm text-text-muted" aria-live="polite">
                {data.total} {data.total === 1 ? 'team' : 'teams'} found
              </p>
              {grid(data.data, !loaded)}
              <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={data.pageSize} onPageChange={setPage} itemLabel="teams" />
            </>
          );
        })()
      ) : loaded?.tab !== 'invitations' ? (
        skeleton
      ) : (
        <div className="flex flex-col gap-8">
          <section aria-label="Invitations">
            <h2 className="mb-3 text-lg text-text">Invitations</h2>
            {loaded.invitations.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">No invitations right now.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {loaded.invitations.map((i) => (
                  <li key={i.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between" aria-label={`Invitation to ${i.team.name}`}>
                    <div className="min-w-0">
                      <Link to={`/teams/${i.team.id}`} className="text-sm text-text hover:text-brand">
                        {i.team.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-text-muted">
                        {i.team.sportName} · captain {i.team.captainName} · invited {formatRelativeTime(i.createdAt)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={busy === i.id} onClick={() => answer(i, 'accepted')} aria-label={`Accept invitation to ${i.team.name}`}>
                        Accept
                      </Button>
                      <Button size="sm" variant="secondary" disabled={busy === i.id} onClick={() => setDeclineTarget(i)} aria-label={`Decline invitation to ${i.team.name}`}>
                        Decline
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Requests you sent">
            <h2 className="mb-3 text-lg text-text">Your requests</h2>
            {loaded.requests.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">You haven’t asked to join any teams.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {loaded.requests.map((r) => (
                  <li key={r.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between" aria-label={`Request to ${r.team.name}`}>
                    <div className="min-w-0">
                      <Link to={`/teams/${r.team.id}`} className="text-sm text-text hover:text-brand">
                        {r.team.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-text-muted">Asked {formatRelativeTime(r.createdAt)}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge tone={r.status === 'pending' ? 'warning' : 'neutral'} dot>
                        {r.status === 'pending' ? 'Pending' : 'Declined'}
                      </Badge>
                      {r.status === 'pending' && (
                        <Button size="sm" variant="secondary" onClick={() => setWithdrawTarget(r)}>
                          Withdraw
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {creating && (
        <TeamFormModal
          mode="create"
          onClose={() => setCreating(false)}
          onSubmit={async (input) => {
            if (!user) return;
            const team = await teamService.create(user, input);
            toast({ title: 'Team created', description: `${team.name} is ready for players.`, tone: 'success' });
            navigate(`/teams/${team.id}`);
          }}
        />
      )}

      <ConfirmDialog
        open={!!declineTarget}
        title="Decline this invitation?"
        description={declineTarget ? `${declineTarget.team.captainName} will be told you won’t join ${declineTarget.team.name}. They’d have to invite you again.` : ''}
        confirmLabel="Decline invitation"
        busyLabel="Declining…"
        cancelLabel="Keep it"
        danger
        onClose={() => setDeclineTarget(null)}
        onConfirm={() => (declineTarget ? answer(declineTarget, 'declined') : undefined)}
      />
      <ConfirmDialog
        open={!!withdrawTarget}
        title="Withdraw your request?"
        description={withdrawTarget ? `You’ll no longer be waiting to join ${withdrawTarget.team.name}. You can ask again later.` : ''}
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
