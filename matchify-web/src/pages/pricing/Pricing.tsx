import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BadgePercent, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Switch } from '@/components/ui/Switch';
import { PricingRuleModal } from '@/components/pricing/PricingRuleModal';
import { useToast } from '@/hooks/useToast';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { describeAdjustment, describeDays, pricingService } from '@/services/pricingService';
import { formatTime12 } from '@/utils/formatters';
import type { CourtWithDetails, FacilityWithDetails, PricingRule, PricingRuleInput } from '@/types';

const hours = (r: PricingRule) => `${formatTime12(r.startTime)} – ${r.endTime === '24:00' ? 'closing' : formatTime12(r.endTime)}`;
const dated = (r: PricingRule) =>
  r.validFrom && r.validTo ? `${r.validFrom} to ${r.validTo}` : r.validFrom ? `from ${r.validFrom}` : r.validTo ? `until ${r.validTo}` : null;

export function Pricing() {
  const toast = useToast();
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [rules, setRules] = useState<PricingRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const [facilityId, setFacilityId] = useState(() => searchParams.get('facility') ?? 'all');
  const [editing, setEditing] = useState<PricingRule | 'new' | null>(null);
  const [removing, setRemoving] = useState<PricingRule | null>(null);
  const [applying, setApplying] = useState<FacilityWithDetails | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);
  const load = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([groundService.getAll(), courtService.getAll(), pricingService.list()])
      .then(([f, c, r]) => {
        if (!active) return;
        setFacilities(f);
        setCourts(c);
        setRules(r);
      })
      .catch((err: unknown) => active && setError(err instanceof Error ? err.message : 'Something went wrong.'));
    return () => {
      active = false;
    };
  }, [attempt]);

  const shown = useMemo(() => (rules ?? []).filter((r) => facilityId === 'all' || r.facilityId === facilityId), [rules, facilityId]);
  const groups = useMemo(() => {
    const ids = facilityId === 'all' ? facilities.map((f) => f.id) : [facilityId];
    return ids
      .map((id) => ({ facility: facilities.find((f) => f.id === id)!, rules: shown.filter((r) => r.facilityId === id) }))
      .filter((g) => g.facility && (g.rules.length > 0 || facilityId !== 'all'));
  }, [facilities, shown, facilityId]);

  async function save(input: PricingRuleInput) {
    const saved = editing && editing !== 'new' ? await pricingService.update(editing.id, input) : await pricingService.create(input);
    setRules((prev) => {
      const list = prev ?? [];
      return list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved];
    });
    setEditing(null);
    toast({
      title: editing === 'new' ? 'Pricing rule added' : 'Pricing rule saved',
      description: 'New slots in these hours get this price. Use “Apply to open slots” to update slots you’ve already created.',
      tone: 'success',
    });
  }

  async function toggle(rule: PricingRule, active: boolean) {
    setBusy(rule.id);
    try {
      const saved = await pricingService.setActive(rule.id, active);
      setRules((prev) => (prev ?? []).map((r) => (r.id === saved.id ? saved : r)));
    } catch (err) {
      toast({ title: 'Couldn’t change the rule', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function remove(rule: PricingRule) {
    setRemoving(null);
    try {
      await pricingService.remove(rule.id);
      setRules((prev) => (prev ?? []).filter((r) => r.id !== rule.id));
      toast({ title: 'Pricing rule removed', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t remove the rule', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function apply(facility: FacilityWithDetails) {
    setApplying(null);
    setBusy(`apply_${facility.id}`);
    try {
      const { updated } = await pricingService.apply(facility.id);
      toast({
        title: updated === 0 ? 'Open slots already match your rules' : `${updated} open ${updated === 1 ? 'slot' : 'slots'} re-priced`,
        description: `At ${facility.name}. Booked slots keep the price the player paid.`,
        tone: 'success',
      });
      setRules(await pricingService.list());
    } catch (err) {
      toast({ title: 'Couldn’t apply the rules', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Pricing</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            Peak and off-peak prices. A rule changes the price of slots that start in its hours, on its days — for the whole facility or one court.
            Booked slots never change.
          </p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setEditing('new')} disabled={facilities.length === 0}>
          Add rule
        </Button>
      </div>

      {facilities.length > 1 && (
        <div className="max-w-xs">
          <Select label="Facility" value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>
            <option value="all">All facilities</option>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {error ? (
        <ErrorState title="We couldn't load your pricing rules" description={error} onRetry={load} />
      ) : !rules ? (
        <Skeleton className="h-64 w-full rounded-2xl" aria-label="Loading pricing rules" />
      ) : facilities.length === 0 ? (
        <EmptyState icon={BadgePercent} title="Add a facility first" description="Pricing rules belong to a facility. Add one under Facilities, then come back." />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={BadgePercent}
          title="No pricing rules yet"
          description="Every slot uses the price you set when creating it. Add a rule to charge more on busy evenings and weekends, or less at quiet times."
          action={<Button onClick={() => setEditing('new')}>Add your first rule</Button>}
        />
      ) : (
        groups.map(({ facility, rules: list }) => (
          <Card key={facility.id} padding="none">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="text-[15px] text-text">{facility.name}</h2>
              <Button
                size="sm"
                variant="secondary"
                icon={<RefreshCw size={14} />}
                onClick={() => setApplying(facility)}
                disabled={busy === `apply_${facility.id}`}
              >
                {busy === `apply_${facility.id}` ? 'Applying…' : 'Apply to open slots'}
              </Button>
            </div>
            {list.length === 0 ? (
              <p className="px-5 py-6 text-sm text-text-muted">No rules for this facility. Slots use their normal price.</p>
            ) : (
              <ul className="divide-y divide-border">
                {list.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                    <div className="min-w-[14rem] flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm text-text">
                        {r.name}
                        <Badge tone={r.adjustType === 'percent' && r.adjustValue < 0 ? 'info' : 'brand'}>{describeAdjustment(r)}</Badge>
                        {!r.active && <Badge>Off</Badge>}
                      </p>
                      <p className="mt-1 text-xs text-text-muted">
                        {describeDays(r.days)} · {hours(r)} · {r.courtName ? `${r.courtName} only` : 'All courts'}
                        {dated(r) ? ` · ${dated(r)}` : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-text-faint">
                        {r.openSlots === 0 ? 'No open slots use it yet' : `${r.openSlots} open upcoming ${r.openSlots === 1 ? 'slot uses' : 'slots use'} this price`}
                      </p>
                    </div>
                    <Switch checked={r.active} onChange={(v) => toggle(r, v)} label={`${r.name} is on`} hideLabel disabled={busy === r.id} />
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setRemoving(r)} aria-label={`Remove ${r.name}`}>
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))
      )}

      {editing && (
        <PricingRuleModal
          open
          rule={editing === 'new' ? undefined : editing}
          facilities={facilities}
          courts={courts}
          defaultFacilityId={facilityId !== 'all' ? facilityId : undefined}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title="Remove this pricing rule?"
        description={`New slots won’t use “${removing?.name}” any more. Slots already priced by it keep their price until you apply your rules to open slots.`}
        confirmLabel="Remove rule"
        danger
        onConfirm={() => removing && remove(removing)}
        onClose={() => setRemoving(null)}
      />
      <ConfirmDialog
        open={!!applying}
        title="Apply your rules to open slots?"
        description={`Every open, upcoming slot at ${applying?.name ?? ''} gets the price your rules give it now — including slots you priced by hand. Booked and blocked slots don’t change.`}
        confirmLabel="Apply rules"
        onConfirm={() => applying && apply(applying)}
        onClose={() => setApplying(null)}
      />
    </div>
  );
}
