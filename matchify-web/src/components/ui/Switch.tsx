import { useId } from 'react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Hide the visible label (e.g. inside a table cell that already has a column header). */
  hideLabel?: boolean;
}

export function Switch({ checked, onChange, label, description, disabled, hideLabel }: SwitchProps) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      {!hideLabel && (
        <label htmlFor={id} className={['min-w-0 cursor-pointer', disabled ? 'cursor-not-allowed opacity-60' : ''].join(' ')}>
          <span className="block text-sm text-text">{label}</span>
          {description && <span className="mt-0.5 block text-xs text-text-muted">{description}</span>}
        </label>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={hideLabel ? label : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={[
          'relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'border-brand bg-brand' : 'border-border bg-surface-raised',
        ].join(' ')}
      >
        {/* left-0: without it an absolutely placed knob sits where the button centres its content, outside the track. */}
        <span className={['absolute left-0 top-0.5 h-5 w-5 rounded-full transition-transform', checked ? 'translate-x-[1.375rem] bg-ink' : 'translate-x-0.5 bg-text not-dark:bg-text-faint'].join(' ')} />
      </button>
    </div>
  );
}
