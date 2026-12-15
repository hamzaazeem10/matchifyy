import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  BadgePercent,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarRange,
  ChevronRight,
  Clock3,
  ExternalLink,
  IdCard,
  LandPlot,
  Layers,
  Mail,
  MapPin,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Star,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dropdown } from '@/components/ui/Dropdown';
import type { DropdownMenuItem } from '@/components/ui/Dropdown';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { CourtStatusBadge } from '@/components/courts/CourtStatusBadge';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { FacilityStatusBadge } from '@/components/facilities/FacilityStatusBadge';
import { FacilityFormModal } from '@/components/facilities/FacilityFormModal';
import { FacilityMap } from '@/components/map/LazyMaps';
import { approvalStatusOf } from '@/data/moderation';
import { useToast } from '@/hooks/useToast';
import { bookingService } from '@/services/bookingService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { describeDetails } from '@/utils/facilityDetails';
import { formatDateLabel, formatPKR, formatTimeRange, isoDateFromToday } from '@/utils/formatters';
import { sportImage } from '@/utils/sportImages';
import type { BookingWithDetails, CourtWithDetails, FacilityFormValues, FacilityWithDetails } from '@/types';

type Load =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'ready'; facility: FacilityWithDetails; courts: CourtWithDetails[]; upcoming: BookingWithDetails[]; pending: number };

type Confirm = 'toggle-close' | 'delete' | null;

const UPCOMING = 6;

/** The tools an owner runs for one facility, each opened already filtered to it. */
function toolsFor(id: string): { label: string; description: string; to: string; icon: LucideIcon }[] {
  const q = `?facility=${encodeURIComponent(id)}`;
  return [
    { label: 'Courts', description: 'Add courts, set prices and opening', to: `/courts${q}`, icon: LandPlot },
    { label: 'Slots', description: 'Open, block and generate time slots', to: `/slots${q}`, icon: CalendarClock },
    { label: 'Schedule', description: 'Today’s timeline, court by court', to: `/schedule${q}`, icon: CalendarRange },
    { label: 'Bookings', description: 'Confirm, check in and settle', to: `/bookings${q}`, icon: CalendarCheck },
    { label: 'Pricing', description: 'Peak and off-peak rules', to: `/pricing${q}`, icon: BadgePercent },
    { label: 'Staff', description: 'Who works the front desk here', to: '/staff', icon: IdCard },
  ];
}

/** A fresh page per facility: moving from one facility to another starts over with "loading". */
export function FacilityWorkspace() {
  const { id = '' } = useParams();
  return <Workspace key={id} id={id} />;
}

function Workspace({ id }: { id: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);

  useEffect(() => {
    let active = true;
    groundService
      .getById(id)
      .then(async (facility) => {
        const [courts, bookings] = await Promise.all([
          courtService.getAll(),
          bookingService.list({ facilityId: id, from: isoDateFromToday(0), sort: 'date_asc', pageSize: 50 }),
        ]);
        // Upcoming means still to be played: pending requests and confirmed games, soonest first.
        const upcoming = bookings.data.filter((b) => b.status === 'pending' || b.status === 'confirmed').slice(0, UPCOMING);
        if (active) {
          setState({ status: 'ready', facility, courts: courts.filter((c) => c.ground_id === id), upcoming, pending: bookings.counts.pending });
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const missing = err instanceof Error && /not found/i.test(err.message);
        setState({ status: missing ? 'missing' : 'error' });
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);

  const replaceFacility = useCallback((facility: FacilityWithDetails) => {
    setState((prev) => (prev.status === 'ready' ? { ...prev, facility } : prev));
  }, []);

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-6" role="group" aria-busy="true" aria-label="Loading facility">
        <Skeleton className="h-56" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-3">
          <Skeleton className="h-80 2xl:col-span-2" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  if (state.status === 'missing') {
    return (
      <EmptyState
        icon={Building2}
        title="Facility not found"
        description="It may have been deleted, or it belongs to another account."
        action={
          <Button variant="secondary" onClick={() => navigate('/facilities')}>
            Back to my facilities
          </Button>
        }
      />
    );
  }

  if (state.status === 'error') {
    return (
      <ErrorState
        title="We couldn’t load this facility"
        onRetry={() => {
          setState({ status: 'loading' });
          setAttempt((a) => a + 1);
        }}
      />
    );
  }

  const { facility, courts, upcoming, pending } = state;
  const approval = facility.approvalStatus ?? approvalStatusOf(facility.id);
  const isClosed = facility.status === 'temporarily_closed';
  const activeCourts = courts.filter((c) => c.status === 'active').length;
  const details = describeDetails(facility);
  const q = `?facility=${encodeURIComponent(facility.id)}`;

  async function save(values: FacilityFormValues, sports: FacilityWithDetails['sports']) {
    setSaving(true);
    try {
      replaceFacility(await groundService.update(facility.id, values, sports));
      setEditing(false);
      toast({ title: 'Facility updated', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function toggleClose() {
    try {
      replaceFacility(await groundService.setStatus(facility.id, isClosed ? 'active' : 'temporarily_closed'));
      toast({ title: isClosed ? 'Facility reopened' : 'Facility closed for now', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t change the facility', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function remove() {
    try {
      await groundService.remove(facility.id);
      toast({ title: `${facility.name} deleted`, tone: 'success' });
      navigate('/facilities', { replace: true });
    } catch (err) {
      toast({ title: 'Couldn’t delete the facility', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  const menu: DropdownMenuItem[] = [
    { id: 'toggle', label: isClosed ? 'Reopen facility' : 'Close temporarily', icon: isClosed ? PlayCircle : PauseCircle, onClick: () => setConfirm('toggle-close') },
    { id: 'delete', label: 'Delete facility', icon: Trash2, onClick: () => setConfirm('delete'), danger: true, divider: true },
  ];

  const courtColumns: TableColumn<CourtWithDetails>[] = [
    {
      key: 'court',
      header: 'Court',
      render: (c) => (
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium text-text">
            {c.name}
            {c.status !== 'active' && <CourtStatusBadge status={c.status} />}
          </p>
          <p className="text-xs text-text-faint">
            {[c.surface_type, c.is_indoor ? 'Indoor' : 'Outdoor'].filter(Boolean).join(' · ')}
          </p>
        </div>
      ),
    },
    { key: 'sport', header: 'Sport', render: (c) => <span className="text-text-muted">{c.sport.name}</span> },
    { key: 'price', header: 'Per hour', align: 'right', render: (c) => <span className="tabular-nums text-text">{formatPKR(c.base_price_per_hour)}</span> },
    {
      key: 'today',
      header: 'Today',
      align: 'right',
      render: (c) => (
        <span className="tabular-nums text-text-muted">
          {c.todaysBookingsCount}
          <span className="text-text-faint"> / {c.totalSlotsToday}</span>
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-text-faint">
        <Link to="/facilities" className="hover:text-text">
          My facilities
        </Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page" className="truncate text-text-muted">
          {facility.name}
        </span>
      </nav>

      <section className="relative overflow-hidden rounded-3xl bg-pitch-deep">
        <img src={sportImage(facility.sports[0]?.name)} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/60 to-black/20" />
        <div className="relative flex flex-col gap-6 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-2xl">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#f08a55]">
              <span aria-hidden="true" className="h-px w-8 bg-current" />
              Your facility
            </p>
            <h1 className="display mt-3 text-4xl text-white sm:text-5xl">{facility.name}</h1>
            <p className="mt-3 flex items-center gap-1.5 text-sm text-white/75">
              <MapPin size={15} aria-hidden="true" className="shrink-0" />
              <span className="truncate">
                {facility.address}, {facility.city}
              </span>
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <FacilityStatusBadge status={facility.status} />
              {approval === 'approved' && <Badge tone="info">Listed for players</Badge>}
              {approval === 'pending' && <Badge tone="warning">Awaiting approval</Badge>}
              {approval === 'rejected' && <Badge tone="danger">Not approved</Badge>}
              {facility.sports.map((s) => (
                <span key={s.id} className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-white/85 ring-1 ring-white/20">
                  {s.name}
                </span>
              ))}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <Link
              to={`/schedule${q}`}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#b4471e] pl-5 pr-4 text-sm font-semibold text-white transition-colors hover:bg-[#933a18]"
            >
              Open schedule <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-white ring-1 ring-white/40 transition-colors hover:bg-white hover:text-[#0b0d07]"
            >
              <Pencil size={15} aria-hidden="true" /> Edit details
            </button>
            <Dropdown items={menu} label={`More actions for ${facility.name}`} tone="image" />
          </div>
        </div>
      </section>

      {approval === 'pending' && (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-sm text-text">
          <Clock3 size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
          <p>
            <span className="font-semibold">Waiting for an admin to approve this facility.</span> You can set up courts, slots and prices now;
            players see it and can book as soon as it’s approved.
          </p>
        </div>
      )}
      {isClosed && (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-border bg-surface-raised p-4 text-sm text-text">
          <PauseCircle size={18} className="mt-0.5 shrink-0 text-text-muted" aria-hidden="true" />
          <p>
            <span className="font-semibold">Closed for now.</span> Players can’t book it until you reopen it from the menu above.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard id="courts" label="Courts" value={String(courts.length)} helperText={`${activeCourts} open for booking`} icon={Layers} />
        <StatCard id="today" label="Bookings today" value={String(facility.todaysBookingsCount)} helperText={pending ? `${pending} waiting for you to confirm` : 'Nothing waiting for you'} icon={CalendarCheck} />
        <StatCard id="rating" label="Rating" value={facility.reviewsCount ? facility.rating.toFixed(1) : '—'} helperText={facility.reviewsCount ? `${facility.reviewsCount} player reviews` : 'No reviews yet'} icon={Star} />
        <StatCard id="price" label="From / hour" value={courts.length ? formatPKR(facility.startingPricePerHour) : '—'} helperText="Lowest court price" icon={Wallet} />
      </div>

      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 2xl:col-span-2">
          <Card>
            <CardHeader
              title="Courts"
              description="What players can book here."
              action={
                <Link to={`/courts${q}`} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline">
                  Manage courts <ArrowRight size={14} aria-hidden="true" />
                </Link>
              }
            />
            {courts.length ? (
              <Table columns={courtColumns} rows={courts} getRowKey={(c) => c.id} />
            ) : (
              <EmptyState
                icon={LandPlot}
                title="No courts yet"
                description="Add a court so players have something to book."
                action={
                  <Button onClick={() => navigate(`/courts${q}`)} icon={<LandPlot size={15} />}>
                    Add a court
                  </Button>
                }
              />
            )}
          </Card>

          <Card>
            <CardHeader
              title="Coming up"
              description="The next requests and games at this facility."
              action={
                <Link to={`/bookings${q}`} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline">
                  All bookings <ArrowRight size={14} aria-hidden="true" />
                </Link>
              }
            />
            {upcoming.length ? (
              <ul className="-mx-2 flex flex-col">
                {upcoming.map((b) => (
                  <li key={b.id}>
                    <Link to={`/bookings/${b.id}`} className="flex items-center gap-4 rounded-2xl px-2 py-3 transition-colors hover:bg-surface-raised">
                      <div className="w-32 shrink-0">
                        <p className="text-sm font-semibold text-text">{formatDateLabel(b.booking_date)}</p>
                        <p className="text-xs tabular-nums text-text-faint">{formatTimeRange(b.start_time, b.end_time)}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text">{b.player_name}</p>
                        <p className="truncate text-xs text-text-faint">
                          {b.courtName} · {b.sportName}
                        </p>
                      </div>
                      <span className="hidden text-sm tabular-nums text-text-muted sm:block">{formatPKR(b.total_amount)}</span>
                      <BookingStatusBadge status={b.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={CalendarCheck} title="Nothing booked yet" description="New requests show up here as players book." />
            )}
          </Card>
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-6 lg:grid-cols-2 2xl:grid-cols-1">
          <Card>
            <CardHeader title="Manage" description="Opens filtered to this facility." />
            <ul className="-mx-2 flex flex-col">
              {toolsFor(facility.id).map((t) => (
                <li key={t.label}>
                  <Link to={t.to} className="group flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-surface-raised">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-text-muted group-hover:border-brand group-hover:bg-brand group-hover:text-on-brand">
                      <t.icon size={16} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-text">{t.label}</span>
                      <span className="block truncate text-xs text-text-faint">{t.description}</span>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" className="text-text-faint group-hover:text-text" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="About"
              action={
                approval === 'approved' ? (
                  <Link to={`/discover/${facility.id}`} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline">
                    Player view <ExternalLink size={13} aria-hidden="true" />
                  </Link>
                ) : undefined
              }
            />
            <div className="flex flex-col gap-4 text-sm">
              {facility.description && <p className="leading-relaxed text-text-muted">{facility.description}</p>}
              <dl className="flex flex-col gap-2.5">
                <div className="flex gap-3">
                  <dt className="flex w-20 shrink-0 items-center gap-1.5 text-text-faint">
                    <Phone size={13} aria-hidden="true" /> Phone
                  </dt>
                  <dd className="min-w-0 text-text">{facility.phone || '—'}</dd>
                </div>
                <div className="flex gap-3">
                  <dt className="flex w-20 shrink-0 items-center gap-1.5 text-text-faint">
                    <Mail size={13} aria-hidden="true" /> Email
                  </dt>
                  <dd className="min-w-0 truncate text-text">{facility.email || '—'}</dd>
                </div>
                {details.map((d) => (
                  <div key={d.label} className="flex gap-3">
                    <dt className="w-20 shrink-0 text-text-faint">{d.label}</dt>
                    <dd className="min-w-0 text-text">{d.value}</dd>
                  </div>
                ))}
              </dl>
              {facility.latitude != null && facility.longitude != null && (
                <FacilityMap point={{ lat: facility.latitude, lng: facility.longitude }} name={facility.name} />
              )}
            </div>
          </Card>
        </div>
      </div>

      <FacilityFormModal editing={editing ? facility : null} submitting={saving} onClose={() => setEditing(false)} onSubmit={save} />

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'delete' ? 'Delete facility' : isClosed ? 'Reopen facility' : 'Close facility for now'}
        description={
          confirm === 'delete'
            ? `Delete "${facility.name}"? This can’t be undone.`
            : isClosed
              ? `Reopen "${facility.name}"? Players can book it again straight away.`
              : `Close "${facility.name}" for now? Players can’t book it until you reopen it.`
        }
        confirmLabel={confirm === 'delete' ? 'Delete' : isClosed ? 'Reopen' : 'Close for now'}
        danger={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={() => (confirm === 'delete' ? remove() : toggleClose())}
      />
    </div>
  );
}
