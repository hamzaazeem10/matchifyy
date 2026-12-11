import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { aiService } from '@/services/aiService';
import type { SavedTeams } from '@/types';

/** The organizer's confirmed teams, for everyone in the match. Hidden until teams are saved. */
export function SavedTeamsCard({ matchId, refreshKey }: { matchId: string; refreshKey?: string }) {
  const [data, setData] = useState<SavedTeams | null>(null);
  useEffect(() => {
    let active = true;
    aiService
      .matchTeams(matchId)
      .then((t) => active && setData(t))
      .catch(() => active && setData(null));
    return () => {
      active = false;
    };
  }, [matchId, refreshKey]);

  if (!data?.teams) return null;
  return (
    <Card aria-label="Teams">
      <CardHeader title="Teams" description={`Set by the organizer on ${new Date(data.savedAt!).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })}`} action={<Users size={16} className="text-brand" aria-hidden="true" />} />
      <div className="grid gap-3 sm:grid-cols-2">
        {data.teams.map((t) => (
          <div key={t.name} className="rounded-2xl bg-surface-raised p-3">
            <p className="mb-1.5 font-display text-sm font-semibold uppercase text-text">{t.name}</p>
            <ul className="text-sm text-text">
              {t.players.map((p) => <li key={p.userId}>{p.name}</li>)}
            </ul>
          </div>
        ))}
      </div>
      {data.outOfDate && (
        <p className="mt-3 text-xs text-warning">
          Not on a team yet (joined after the teams were set): {data.unassigned.map((p) => p.name).join(', ')}.
        </p>
      )}
    </Card>
  );
}
