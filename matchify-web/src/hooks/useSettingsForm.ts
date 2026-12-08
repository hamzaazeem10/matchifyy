import { useState } from 'react';

const differs = <T,>(a: T, b: T) => JSON.stringify(a) !== JSON.stringify(b);

/**
 * Form state for a settings section: tracks the last-saved values so the UI knows whether there are
 * unsaved changes, and tells the page (so it can warn before the user navigates away).
 */
export function useSettingsForm<T extends object>(initial: T, onDirtyChange: (dirty: boolean) => void) {
  const [values, setValues] = useState<T>(initial);
  const [saved, setSaved] = useState<T>(initial);
  const dirty = differs(values, saved);

  return {
    values,
    dirty,
    update(patch: Partial<T>) {
      const next = { ...values, ...patch };
      setValues(next);
      onDirtyChange(differs(next, saved));
    },
    replace(next: T) {
      setValues(next);
      onDirtyChange(differs(next, saved));
    },
    markSaved(next: T) {
      setSaved(next);
      setValues(next);
      onDirtyChange(false);
    },
    discard() {
      setValues(saved);
      onDirtyChange(false);
    },
  };
}
