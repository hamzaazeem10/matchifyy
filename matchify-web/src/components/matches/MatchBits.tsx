import { Badge } from '@/components/ui/Badge';
import type { SkillLevel } from '@/types';

const skillTone: Record<SkillLevel, 'info' | 'brand' | 'warning'> = { Beginner: 'info', Intermediate: 'brand', Advanced: 'warning' };

export function SkillBadge({ level }: { level: SkillLevel }) {
  return <Badge tone={skillTone[level]}>{level}</Badge>;
}

export function PlayersProgress({ count, max }: { count: number; max: number }) {
  const percent = Math.round((count / max) * 100);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs text-text-muted">
        <span>
          {count} / {max} players
        </span>
      </div>
      <div role="progressbar" aria-label="Players joined" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
