import { useId } from 'react';
import { Check } from 'lucide-react';

export interface MultiSelectOption {
  id: string;
  label: string;
}

interface MultiSelectProps {
  label?: string;
  options: MultiSelectOption[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  required?: boolean;
}

export function MultiSelect({
  label,
  options,
  selectedIds,
  onChange,
  error,
  required,
}: MultiSelectProps) {
  const labelId = useId();

  function toggle(id: string) {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((s) => s !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  }

  return (
    <div>
      {label && (
        <p id={labelId} className="mb-1.5 block text-sm font-medium text-text-muted">
          {label}
          {required && <span className="text-danger"> *</span>}
        </p>
      )}
      <div role="group" aria-labelledby={label ? labelId : undefined} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = selectedIds.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              onClick={() => toggle(option.id)}
              className={[
                'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
                selected
                  ? 'border-selected bg-selected text-on-selected'
                  : 'border-border bg-surface-raised text-text-muted hover:text-text',
              ].join(' ')}
            >
              {selected && <Check size={13} />}
              {option.label}
            </button>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-xs text-danger">{error}</p>}
    </div>
  );
}
