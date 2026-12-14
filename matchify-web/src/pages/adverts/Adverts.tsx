import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Megaphone, Plus } from 'lucide-react';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { AdvertFormModal } from '@/components/adverts/AdvertFormModal';
import { AdvertStatusBadge } from '@/components/adverts/AdvertStatus';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { advertDates, advertService, MAX_OPEN_ADVERTS } from '@/services/advertService';
import { groundService } from '@/services/groundService';
import type { Advert, AdvertInput } from '@/types';

/** A venue owner's adverts: write one, see where each stands, edit or withdraw it. */
export function Adverts() {
  const { user } = useAuth();
  const toast = useToast();
  const { state, reload } = useLoad(async () => {
    const [adverts, grounds] = await Promise.all([advertService.mine(user!), groundService.getAll()]);
    // Only approved venues can be advertised. Demo mode keeps approvals elsewhere, so a missing status counts as approved.
    return { adverts, facilities: grounds.filter((g) => (g.approvalStatus ?? 'approved') === 'approved').map((g) => ({ id: g.id, name: g.name })) };
  }, user?.id ?? '');
  const [editing, setEditing] = useState<Advert | 'new' | null>(null);
  const [withdrawing, setWithdrawing] = useState<Advert | null>(null);

  const adverts = state.status === 'ready' ? state.data.adverts : [];
  const facilities = state.status === 'ready' ? state.data.facilities : [];
  const open = adverts.filter((a) => (a.status === 'pending' || a.status === 'approved') && !a.ended).length;
  const full = open >= MAX_OPEN_ADVERTS;

  async function save(input: AdvertInput) {
    if (!user) return;
    if (editing && editing !== 'new') await advertService.update(user, editing.id, input);
    else await advertService.create(user, input);
    toast({ title: 'Sent for approval', description: 'You’ll be told as soon as an admin has looked at it.', tone: 'success' });
    reload();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Adverts</h1>
          <p className="mt-1 text-sm text-text-muted">Tell players about offers, coaching and news at your facilities. An admin checks each advert first.</p>
        </div>
        {facilities.length > 0 && (
          <Button icon={<Plus size={16} />} disabled={full} onClick={() => setEditing('new')}>
            New advert
          </Button>
        )}
      </div>
      {full && (
        <p role="note" className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          You have {MAX_OPEN_ADVERTS} adverts waiting or running, which is the most at once. Withdraw one to add another.
        </p>
      )}

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load your adverts" onRetry={reload} />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading adverts">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      ) : facilities.length === 0 && adverts.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="Add a facility first"
          description="You can advertise a facility once an admin has approved it."
          action={
            <Link to="/facilities" className="text-sm font-medium text-brand hover:underline">
              Go to Facilities
            </Link>
          }
        />
      ) : adverts.length === 0 ? (
        <EmptyState icon={Megaphone} title="No adverts yet" description="Write your first one. Players see it on their dashboard and on Discover once it’s approved." action={<Button onClick={() => setEditing('new')}>Write an advert</Button>} />
      ) : (
        <>
          <h2 className="sr-only">Your adverts</h2>
          <ul className="stagger flex flex-col gap-6">
            {adverts.map((a) => (
              <li key={a.id} className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <AdvertStatusBadge advert={a} />
                    <span className="text-xs text-text-muted">{advertDates(a)}</span>
                  </div>
                  {a.status !== 'withdrawn' && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(a)} aria-label={`Edit ${a.title}`}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setWithdrawing(a)} aria-label={`Withdraw ${a.title}`}>
                        Withdraw
                      </Button>
                    </div>
                  )}
                </div>
                {a.reason && (
                  <p className="rounded-xl bg-danger-soft px-4 py-2.5 text-sm text-danger">
                    <span className="font-semibold">Admin’s reason:</span> {a.reason}
                  </p>
                )}
                <AdvertCard advert={a} canOpenFacility={false} />
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && <AdvertFormModal advert={editing === 'new' ? undefined : editing} facilities={facilities} isAdmin={false} onSubmit={save} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!withdrawing}
        title="Withdraw this advert?"
        description={withdrawing ? `Players won’t see “${withdrawing.title}” any more. You can’t bring it back, but you can write a new one.` : ''}
        confirmLabel="Withdraw"
        busyLabel="Withdrawing…"
        cancelLabel="Keep it"
        danger
        onClose={() => setWithdrawing(null)}
        onConfirm={async () => {
          if (!user || !withdrawing) return;
          await advertService.withdraw(user, withdrawing.id);
          toast({ title: 'Advert withdrawn', tone: 'success' });
          reload();
        }}
      />
    </div>
  );
}
