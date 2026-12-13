import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  autoComplete?: 'current-password' | 'new-password';
  placeholder?: string;
  labelAction?: React.ReactNode;
}

export function PasswordInput({
  label,
  value,
  onChange,
  error,
  hint,
  autoComplete = 'current-password',
  placeholder = '••••••••',
  labelAction,
}: PasswordInputProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="block text-sm text-text-muted">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          className={[
            'h-10 w-full rounded-lg border bg-surface-raised pl-3 pr-10 text-sm text-text placeholder:text-text-faint outline-none transition-colors',
            error ? 'border-danger focus:border-danger focus:ring-4 focus:ring-danger/15' : 'border-border focus:border-brand focus:ring-4 focus:ring-brand/15',
          ].join(' ')}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-text-faint hover:text-text"
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-danger">
          {error}
        </p>
      )}
      {hint && !error && <p className="mt-1.5 text-xs text-text-faint">{hint}</p>}
    </div>
  );
}
