import { useEffect, useState } from 'react';
import { SlotSuggestionItem } from '@/components/ai/SlotSuggestionItem';
import { aiService } from '@/services/aiService';
import type { SlotSuggestion } from '@/types';

/** When the slot a player wanted was taken: the closest alternatives (another time, another court, a facility nearby). */
export function SlotAlternatives({ slotId }: { slotId: string }) {
  const [list, setList] = useState<{ slotId: string; items: SlotSuggestion[] } | null>(null);

  useEffect(() => {
    let active = true;
    aiService
      .alternatives(slotId)
      .then((items) => active && setList({ slotId, items }))
      .catch(() => active && setList({ slotId, items: [] }));
    return () => {
      active = false;
    };
  }, [slotId]);

  if (!list || list.slotId !== slotId || list.items.length === 0) return null;
  return (
    <section aria-label="Alternatives" className="rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-[15px] text-text">Try one of these instead</h2>
      <p className="mb-4 mt-0.5 text-sm text-text-muted">The closest open times to the one you wanted.</p>
      <ul className="flex flex-col divide-y divide-border">
        {list.items.map((s) => (
          <SlotSuggestionItem key={s.slotId} s={s} kind="alternative" />
        ))}
      </ul>
    </section>
  );
}
