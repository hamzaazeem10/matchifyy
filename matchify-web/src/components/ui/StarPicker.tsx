import { useId } from 'react';
import { Star } from 'lucide-react';

interface StarPickerProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  error?: string;
}

/** Native radio inputs under the stars, so it works with arrow keys and screen readers without extra code. */
export function StarPicker({ value, onChange, label, error }: StarPickerProps) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm text-text-muted">{label}</legend>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer rounded-md p-0.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
            <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} />
            <Star size={28} aria-hidden="true" fill={n <= value ? 'currentColor' : 'none'} className={n <= value ? 'text-warning' : 'text-border-strong hover:text-warning/60'} />
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}
