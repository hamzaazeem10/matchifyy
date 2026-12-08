import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotSuggestionItem } from '@/components/ai/SlotSuggestionItem';
import { aiService } from '@/services/aiService';
import type { SlotSuggestionsResult } from '@/types';

/** Open slots that fit the player's routine (the days, times and places they usually play). */
export function SmartSuggestions() {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; data: SlotSuggestionsResult }>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    aiService
      .slotSuggestions()
      .then((data) => active && setState({ status: 'ready', data }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, []);

  if (state.status === 'error') return null; // a suggestion is a bonus: never an error on the dashboard
  return (
    <Card aria-label="Suggested times">
      <CardHeader
        title="Suggested times"
        description="Open slots at the days, times and places you usually play"
        action={<Sparkles size={16} className="text-brand" aria-hidden="true" />}
      />
      {state.status === 'loading' ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : state.data.suggestions.length === 0 ? (
        <p className="text-sm text-text-muted">
          {state.data.hasRoutine
            ? 'Your usual times are all taken in the next week. '
            : 'Book a few times and we’ll suggest slots that fit your routine. '}
          <Link to="/discover" className="text-brand hover:underline">
            Find a court
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {state.data.suggestions.map((s) => (
            <SlotSuggestionItem key={s.slotId} s={s} kind="slot_suggestion" />
          ))}
        </ul>
      )}
    </Card>
  );
}
