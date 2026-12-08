import { useState } from 'react';
import type { FormEvent } from 'react';
import { Info } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { settingsService } from '@/services/settingsService';
import { sportsCatalog } from '@/data/sportsData';
import { SKILL_LEVELS } from '@/types';
import type { PlayerSkill, SkillLevel } from '@/types';

/** sportId -> level, or '' for "I don't play this". */
type Levels = Record<string, SkillLevel | ''>;

const toLevels = (skills: PlayerSkill[]): Levels => Object.fromEntries(sportsCatalog.map((s) => [s.id, skills.find((k) => k.sportId === s.id)?.level ?? '']));

function SportsForm({ initial, onDirtyChange }: { initial: Levels; onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const form = useSettingsForm<Levels>(initial, onDirtyChange);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setServerError(null);
    try {
      const chosen = Object.entries(form.values)
        .filter((entry): entry is [string, SkillLevel] => entry[1] !== '')
        .map(([sportId, level]) => ({ sportId, level }));
      form.markSaved(toLevels(await settingsService.saveMySports(user, chosen)));
      toast({ title: 'Sports saved', description: 'Your profile shows them now.', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {sportsCatalog.map((sport) => (
          <Select
            key={sport.id}
            label={sport.name}
            value={form.values[sport.id] ?? ''}
            onChange={(e) => {
              form.update({ [sport.id]: e.target.value as SkillLevel | '' });
              setServerError(null);
            }}
          >
            <option value="">I don’t play this</option>
            {SKILL_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </Select>
        ))}
      </div>
      <p className="flex items-start gap-2 text-xs text-text-faint">
        <Info size={14} className="mt-0.5 shrink-0" />
        Your sports and levels appear on your profile and help organisers and Matchify suggest games at the right level.
      </p>
      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <SaveBar dirty={form.dirty} saving={saving} onDiscard={() => { form.discard(); setServerError(null); }} />
    </form>
  );
}

export function SportsSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const { state, reload } = useLoad(async () => toLevels(await settingsService.getMySports(user as NonNullable<typeof user>)), user?.id ?? '');
  return (
    <Card>
      <CardHeader title="Sports" description="The sports you play and your level in each." />
      <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your sports">
        {(levels) => <SportsForm initial={levels} onDirtyChange={onDirtyChange} />}
      </SectionLoader>
    </Card>
  );
}
