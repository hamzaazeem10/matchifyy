import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface SaveBarProps {
  dirty: boolean;
  saving: boolean;
  onDiscard: () => void;
  saveLabel?: string;
}

/** Footer for a settings form. Submit is the form's own submit button. */
export function SaveBar({ dirty, saving, onDiscard, saveLabel = 'Save changes' }: SaveBarProps) {
  return (
    <div className="mt-6 flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
      <p className={['text-xs', dirty ? 'text-warning' : 'text-text-faint'].join(' ')} aria-live="polite">
        {dirty ? 'You have unsaved changes.' : 'No changes to save.'}
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={!dirty || saving} onClick={onDiscard}>
          Discard
        </Button>
        <Button type="submit" disabled={!dirty || saving}>
          {saving ? (
            <>
              <Loader2 size={15} className="animate-spin" /> Saving…
            </>
          ) : (
            saveLabel
          )}
        </Button>
      </div>
    </div>
  );
}
