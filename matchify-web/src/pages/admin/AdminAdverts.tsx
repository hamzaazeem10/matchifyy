import { useState } from 'react';
import { Check, Megaphone, Plus } from 'lucide-react';
import { ReasonModal } from '@/components/admin/ReasonModal';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { AdvertFormModal } from '@/components/adverts/AdvertFormModal';
import { AdvertStatusBadge } from '@/components/adverts/AdvertStatus';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { advertDates, advertService, MIN_ADVERT_REASON } from '@/services/advertService';
import { formatRelativeTime } from '@/utils/formatters';
import type { Advert } from '@/types';

type TabKey = 'pending' | 'running' | 'all';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'pending', label: 'Waiting' },
  { key: 'running', label: 'Showing now' },
  { key: 'all', label: 'All' },
];
const empty: Record<TabKey, [string, string]> = {
  pending: ['Nothing to review', 'New adverts from facility owners show here.'],
  running: ['No adverts showing', 'Approved adverts show here on the dates their owners chose.'],
  all: ['No adverts yet', 'Adverts from facility owners, and your own, show here.'],
};

/** Admins approve adverts before players see them, take running ones down, and can post their own. */
export function AdminAdverts() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('pending');
  const { state, reload } = useLoad(async () => ({ tab, list: await advertService.adminList(user!, tab) }), `${user?.id}|${tab}`);
  const [approving, setApproving] = useState<Advert | null>(null);
  const [rejecting, setRejecting] = useState<Advert | null>(null);
  const [creating, setCreating] = useState(false);
  const list = state.status === 'ready' && state.data.tab === tab ? state.data.list : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title">Adverts</h1>
          <p className="mt-1 text-sm text-text-muted">Check adverts before players see them.</p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>
          New advert
        </Button>
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} counts={list ? { pending: list.pendingCount } : undefined} label="Adverts" />

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load adverts" onRetry={reload} />
      ) : !list ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading adverts">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      ) : list.data.length === 0 ? (
        <EmptyState icon={Megaphone} title={empty[tab][0]} description={empty[tab][1]} />
      ) : (
        <>
          <h2 className="sr-only">{tabs.find((t) => t.key === tab)?.label}</h2>
          <ul className="stagger flex flex-col gap-6">
            {list.data.map((a) => (
              <li key={a.id} className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
                    <AdvertStatusBadge advert={a} />
                    <span>{advertDates(a)}</span>
                    <span>
                      By {a.authorName}, {formatRelativeTime(a.createdAt)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {a.status === 'pending' && (
                      <Button size="sm" icon={<Check size={14} />} onClick={() => setApproving(a)} aria-label={`Approve ${a.title}`}>
                        Approve
                      </Button>
                    )}
                    {(a.status === 'pending' || (a.status === 'approved' && !a.ended)) && (
                      <Button size="sm" variant="danger" onClick={() => setRejecting(a)} aria-label={`${a.status === 'pending' ? 'Reject' : 'Take down'} ${a.title}`}>
                        {a.status === 'pending' ? 'Reject' : 'Take down'}
                      </Button>
                    )}
                  </div>
                </div>
                {a.reason && <p className="rounded-xl bg-danger-soft px-4 py-2.5 text-sm text-danger">{a.reason}</p>}
                <AdvertCard advert={a} canOpenFacility={false} />
              </li>
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={!!approving}
        title="Approve this advert?"
        description={approving ? `Players will see “${approving.title}” (${advertDates(approving)}), and ${approving.authorName} will be told.` : ''}
        confirmLabel="Approve"
        busyLabel="Approving…"
        onClose={() => setApproving(null)}
        onConfirm={async () => {
          if (!user || !approving) return;
          await advertService.review(user, approving.id, 'approved');
          toast({ title: 'Advert approved', description: approving.title, tone: 'success' });
          reload();
        }}
      />
      {rejecting && (
        <ReasonModal
          title={rejecting.status === 'pending' ? 'Reject this advert?' : 'Take this advert down?'}
          description={`${rejecting.authorName} sees your reason and can edit the advert to send it again.`}
          label="Reason"
          placeholder="For example: the picture doesn’t show your venue."
          minLength={MIN_ADVERT_REASON}
          confirmLabel={rejecting.status === 'pending' ? 'Reject advert' : 'Take it down'}
          onClose={() => setRejecting(null)}
          onSubmit={async (reason) => {
            if (!user) return;
            const was = rejecting.status;
            await advertService.review(user, rejecting.id, 'rejected', reason);
            toast({ title: was === 'pending' ? 'Advert rejected' : 'Advert taken down', description: rejecting.title, tone: 'success' });
            reload();
          }}
        />
      )}
      {creating && (
        <AdvertFormModal
          facilities={[]}
          isAdmin
          onClose={() => setCreating(false)}
          onSubmit={async (input) => {
            if (!user) return;
            await advertService.create(user, input);
            toast({ title: 'Advert published', tone: 'success' });
            reload();
          }}
        />
      )}
    </div>
  );
}
