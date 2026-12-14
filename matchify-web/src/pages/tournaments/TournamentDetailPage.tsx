import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, MapPin, Trophy, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { BracketView } from '@/components/tournaments/BracketView';
import { ResultModal } from '@/components/tournaments/ResultModal';
import { ScheduleModal } from '@/components/tournaments/ScheduleModal';
import { StandingsTable } from '@/components/tournaments/StandingsTable';
import { TournamentStatusBadge } from '@/components/tournaments/TournamentBits';
import { dateRange } from '@/utils/tournament';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { tournamentService } from '@/services/tournamentService';
import { minTeamsFor } from '@/types';
import type { BracketMatch, TournamentDetail } from '@/types';
import { FacilityMap } from '@/components/map/LazyMaps';

type State = { id: string; status: 'ready'; tournament: TournamentDetail } | { id: string; status: 'notfound' | 'error' };
type Confirm = { kind: 'generate' } | { kind: 'cancel' } | { kind: 'withdraw'; teamId: string; teamName: string };

const back = (
  <Link to="/tournaments" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> All tournaments
  </Link>
);

export function TournamentDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [acting, setActing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [entering, setEntering] = useState<{ match: BracketMatch; roundName: string } | null>(null);
  const [scheduling, setScheduling] = useState<{ match: BracketMatch; roundName: string } | null>(null);
  const [teamId, setTeamId] = useState('');

  useEffect(() => {
    if (!user) return;
    let active = true;
    tournamentService
      .getById(id, user)
      .then((tournament) => active && setState({ id, status: 'ready', tournament }))
      .catch((err) => active && setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, user, attempt]);

  const current = state?.id === id ? state : null;

  async function run(action: () => Promise<TournamentDetail>, success: { title: string; description?: string }) {
    setActing(true);
    try {
      setState({ id, status: 'ready', tournament: await action() });
      toast({ ...success, tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
      setAttempt((a) => a + 1); // show the truth if something changed under us
    } finally {
      setActing(false);
    }
  }

  if (!current) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading tournament">
        {back}
        <Skeleton className="h-36" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (current.status !== 'ready') {
    return (
      <div className="flex flex-col gap-6">
        {back}
        {current.status === 'notfound' ? (
          <ErrorState title="Tournament not found" description="This tournament may have been removed, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this tournament" onRetry={() => { setState(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const t = current.tournament;
  const reg = t.registration;
  const chosenTeam = teamId && reg.eligibleTeams.some((x) => x.id === teamId) ? teamId : reg.eligibleTeams[0]?.id;
  const isOwner = user?.role === 'ground_owner';
  const isLeague = t.format === 'league';

  return (
    <div className="flex flex-col gap-6">
      {back}

      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{t.sportName}</Badge>
          <TournamentStatusBadge tournament={t} />
          {t.relation === 'registered' && <Badge tone="brand">Your team is in</Badge>}
          {t.isOrganizer && <Badge>You’re hosting</Badge>}
        </div>
        <h1 className="page-title mt-3">{t.name}</h1>
        <ul className="mt-3 flex flex-col gap-1.5 text-sm text-text-muted">
          <li className="flex items-center gap-2">
            <MapPin size={14} />
            {isOwner ? (
              <span>{t.facilityName}</span>
            ) : (
              <Link to={`/discover/${t.facilityId}`} className="hover:text-brand">
                {t.facilityName}
              </Link>
            )}
            · {t.area}, {t.region}
          </li>
          <li className="flex items-center gap-2">
            <CalendarDays size={14} /> {dateRange(t.startDate, t.endDate)}
          </li>
          <li className="flex items-center gap-2">
            <Users size={14} /> {t.teamsCount} of {t.maxTeams} teams · {isLeague ? 'league (everyone plays everyone)' : 'knockout (single elimination)'}
          </li>
        </ul>
        {t.location && (
          <div className="mt-4">
            <FacilityMap point={t.location} name={t.facilityName} />
          </div>
        )}
        {t.description && <p className="mt-3 text-sm text-text-muted">{t.description}</p>}
        {t.status === 'cancelled' && (
          <p role="status" className="mt-4 rounded-xl border border-border bg-surface-raised px-4 py-3 text-sm text-text-muted">
            The host cancelled this tournament.
          </p>
        )}
        {t.champion && (
          <p role="status" className="mt-4 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
            <Trophy size={16} /> {t.champion.teamName} won the tournament.
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {isLeague && t.standings && t.rounds && (
            <Card>
              <CardHeader title="Table" description="3 points for a win, 1 for a draw" />
              <StandingsTable rows={t.standings} finished={t.status === 'completed'} />
            </Card>
          )}

          <Card>
            <CardHeader
              title={isLeague ? 'Fixtures' : 'Bracket'}
              description={
                t.rounds
                  ? t.status === 'completed'
                    ? 'Final results'
                    : isLeague
                      ? 'Every team plays every other team once.'
                      : 'Winners move on. A knockout game always has a winner.'
                  : 'Drawn once registration closes'
              }
            />
            {t.rounds ? (
              <BracketView
                rounds={t.rounds}
                onEnterResult={t.isOrganizer && t.status === 'in_progress' ? (match) => setEntering({ match, roundName: t.rounds?.find((r) => r.round === match.round)?.name ?? '' }) : undefined}
                onSchedule={t.isOrganizer && t.status === 'in_progress' ? (match) => setScheduling({ match, roundName: t.rounds?.find((r) => r.round === match.round)?.name ?? '' }) : undefined}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
                {isLeague ? 'The fixtures will appear here once the host closes registration.' : 'The bracket will appear here once the host closes registration. Teams are seeded in the order they registered.'}
              </p>
            )}
          </Card>

          <Card>
            <CardHeader title="Teams" description={`${t.teams.length} registered`} />
            {t.teams.length === 0 ? (
              <p className="text-sm text-text-muted">No teams have registered yet.</p>
            ) : (
              <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {t.teams.map((team) => (
                  <li key={team.teamId} className="flex items-center gap-3 rounded-xl border border-border bg-surface-raised px-3 py-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-xs text-text-muted" title="Seed">
                      {team.seed}
                    </span>
                    <div className="min-w-0">
                      <Link to={`/teams/${team.teamId}`} className="block truncate text-sm text-text hover:text-brand">
                        {team.teamName}
                      </Link>
                      <p className="truncate text-xs text-text-faint">Captain: {team.captainName}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <aside aria-label="Registration and management">
          <Card>
            <CardHeader title={t.isOrganizer ? 'Manage tournament' : 'Registration'} description={`${t.teamsCount} of ${t.maxTeams} teams`} />
            <div className="flex flex-col gap-3">
              {t.isOrganizer ? (
                <>
                  {t.status === 'registration' ? (
                    <>
                      <Button fullWidth disabled={acting || !t.generate.allowed} onClick={() => setConfirm({ kind: 'generate' })}>
                        {isLeague ? 'Close registration & draw fixtures' : 'Close registration & draw bracket'}
                      </Button>
                      {t.generate.reason && <p className="text-xs text-text-muted">{t.generate.reason}</p>}
                      <p className="text-xs text-text-faint">You need at least {minTeamsFor(t.format)} teams. Once drawn, no team can join or leave.</p>
                    </>
                  ) : (
                    <p className="text-sm text-text-muted">
                      {t.status === 'in_progress' ? `Set each game’s time and enter its result from the ${isLeague ? 'fixtures' : 'bracket'} as games are played.` : t.status === 'cancelled' ? 'This tournament was cancelled.' : 'This tournament is finished.'}
                    </p>
                  )}
                  {t.canCancel && (
                    <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'cancel' })}>
                      Cancel tournament
                    </Button>
                  )}
                </>
              ) : (
                <>
                  {reg.myRegisteredTeams.map((team) => (
                    <div key={team.id} className="flex items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand-soft px-3 py-2.5">
                      <span className="min-w-0 truncate text-sm text-text">{team.name} is registered</span>
                      {t.status === 'registration' && (
                        <Button size="sm" variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'withdraw', teamId: team.id, teamName: team.name })} aria-label={`Withdraw ${team.name}`}>
                          Withdraw
                        </Button>
                      )}
                    </div>
                  ))}
                  {reg.allowed ? (
                    <>
                      {reg.eligibleTeams.length > 1 && (
                        <Select label="Team" value={chosenTeam} onChange={(e) => setTeamId(e.target.value)}>
                          {reg.eligibleTeams.map((team) => (
                            <option key={team.id} value={team.id}>
                              {team.name}
                            </option>
                          ))}
                        </Select>
                      )}
                      <Button fullWidth disabled={acting || !chosenTeam} onClick={() => user && chosenTeam && run(() => tournamentService.registerTeam(user, t.id, chosenTeam), { title: 'Team registered', description: 'The host has been told.' })}>
                        Register {reg.eligibleTeams.find((x) => x.id === chosenTeam)?.name ?? 'team'}
                      </Button>
                    </>
                  ) : (
                    reg.reason && <p className="text-sm text-text-muted">{reg.reason}</p>
                  )}
                </>
              )}
            </div>
          </Card>
        </aside>
      </div>

      {entering && (
        <ResultModal
          match={entering.match}
          roundName={entering.roundName}
          allowDraw={isLeague}
          onClose={() => setEntering(null)}
          onSubmit={async (a, b) => {
            if (!user) return;
            setState({ id, status: 'ready', tournament: await tournamentService.recordResult(user, t.id, entering.match.id, a, b) });
            toast({ title: 'Result saved', description: 'Both teams have been told.', tone: 'success' });
          }}
        />
      )}

      {scheduling && (
        <ScheduleModal
          match={scheduling.match}
          roundName={scheduling.roundName}
          startDate={t.startDate}
          endDate={t.endDate}
          onClose={() => setScheduling(null)}
          onSubmit={async (date, time) => {
            if (!user) return;
            setState({ id, status: 'ready', tournament: await tournamentService.scheduleGame(user, t.id, scheduling.match.id, date, time) });
            toast({ title: 'Game time saved', tone: 'success' });
          }}
        />
      )}

      <ConfirmDialog
        open={!!confirm}
        title={
          confirm?.kind === 'generate'
            ? isLeague
              ? 'Close registration and draw the fixtures?'
              : 'Close registration and draw the bracket?'
            : confirm?.kind === 'cancel'
              ? 'Cancel this tournament?'
              : `Withdraw ${confirm?.kind === 'withdraw' ? confirm.teamName : ''}?`
        }
        description={
          confirm?.kind === 'generate'
            ? isLeague
              ? `Fixtures will be drawn for the ${t.teamsCount} registered teams so everyone plays everyone once. After this, no team can join or leave. This can’t be undone.`
              : `The bracket will be drawn from the ${t.teamsCount} registered teams, seeded in the order they registered. After this, no team can join or leave. This can’t be undone.`
            : confirm?.kind === 'cancel'
              ? 'Every registered team captain will be told. Results already entered stay on record. This can’t be undone.'
              : 'Your team will be taken out of this tournament. You can register again while registration is open.'
        }
        confirmLabel={confirm?.kind === 'generate' ? (isLeague ? 'Draw fixtures' : 'Draw bracket') : confirm?.kind === 'cancel' ? 'Cancel tournament' : 'Withdraw team'}
        cancelLabel="Go back"
        danger={confirm?.kind === 'withdraw' || confirm?.kind === 'cancel'}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm || !user) return;
          if (confirm.kind === 'generate') return run(() => tournamentService.generateBracket(user, t.id), { title: isLeague ? 'Fixtures drawn' : 'Bracket drawn', description: 'Team captains have been told.' });
          if (confirm.kind === 'cancel') return run(() => tournamentService.cancel(user, t.id), { title: 'Tournament cancelled', description: 'Team captains have been told.' });
          if (confirm.kind === 'withdraw') return run(() => tournamentService.withdrawTeam(user, t.id, confirm.teamId), { title: 'Team withdrawn' });
        }}
      />
    </div>
  );
}
