import { useEffect, useState } from 'react';
import { HeartPulse } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { aiService } from '@/services/aiService';
import { injuryTone } from '@/utils/ai';
import type { InjuryLevel, InjuryRisk } from '@/types';

const NOTE = 'A guide from how often you play, not medical advice. It never stops you booking.';

function useInjuryRisk(slotId?: string) {
  const [risk, setRisk] = useState<{ key: string; data: InjuryRisk | null } | null>(null);
  const key = slotId ?? '';
  useEffect(() => {
    let active = true;
    aiService
      .injuryRisk(slotId)
      .then((data) => active && setRisk({ key, data }))
      .catch(() => active && setRisk({ key, data: null }));
    return () => {
      active = false;
    };
  }, [slotId, key]);
  return risk?.key === key ? risk.data : null;
}

/** The player's own training load this week (only they see it). */
export function InjuryRiskCard() {
  const risk = useInjuryRisk();
  if (!risk) return null;
  return (
    <Card aria-label="Training load">
      <CardHeader title="Training load" description="Your sessions in the last 7 days" action={<Badge tone={injuryTone(risk.level)} dot>{risk.level}</Badge>} />
      <p className="text-sm text-text">
        {risk.week.sessions} {risk.week.sessions === 1 ? 'session' : 'sessions'}, {risk.week.hours} {risk.week.hours === 1 ? 'hour' : 'hours'}
        {risk.week.sports.length ? ` · ${risk.week.sports.join(', ')}` : ''}
      </p>
      {risk.advice && <p className="mt-2 text-sm text-text-muted">{risk.advice}</p>}
      {risk.signals.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-text-muted">
          {risk.signals.map((s) => (
            <li key={s.code}>{s.text}</li>
          ))}
        </ul>
      )}
      <p className="mt-3 flex items-center gap-1.5 text-xs text-text-faint">
        <HeartPulse size={12} aria-hidden="true" /> {NOTE}
      </p>
    </Card>
  );
}

/**
 * Before booking: how this session changes the player's week. Moderate and High show advice; Critical asks the player to
 * confirm they still want to book (they always can).
 */
export function InjuryAdvisory({ slotId, acknowledged, onAcknowledge, onLevel }: { slotId: string; acknowledged: boolean; onAcknowledge: (v: boolean) => void; onLevel?: (level: InjuryLevel) => void }) {
  const risk = useInjuryRisk(slotId);
  useEffect(() => {
    if (risk) onLevel?.(risk.level);
  }, [risk, onLevel]);
  if (!risk || risk.level === 'Low') return null;
  const critical = risk.level === 'Critical';
  return (
    <div role="note" aria-label="Rest advice" className={['rounded-xl border px-4 py-3', critical ? 'border-danger/30 bg-danger-soft' : 'border-warning/30 bg-warning-soft'].join(' ')}>
      <p className={['flex items-center gap-2 text-sm font-medium', critical ? 'text-danger' : 'text-warning'].join(' ')}>
        <HeartPulse size={15} aria-hidden="true" /> {risk.level} training load with this session
      </p>
      <p className="mt-1 text-sm text-text">{risk.advice}</p>
      <p className="mt-1 text-xs text-text-muted">
        This week: {risk.week.sessions} sessions, {risk.week.hours} hours{risk.signals.length ? `; ${risk.signals.map((s) => s.text).join(', ')}` : ''}. {NOTE}
      </p>
      {critical && (
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-text">
          <input type="checkbox" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]" />
          I’ve read this and still want to book.
        </label>
      )}
    </div>
  );
}
