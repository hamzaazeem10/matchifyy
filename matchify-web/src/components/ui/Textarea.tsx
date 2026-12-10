import { forwardRef, useId } from 'react';
import type { TextareaHTMLAttributes } from 'react';

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, hint, id, className = '', rows = 3, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
      <div>
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-text-muted">
          {label}
          {props.required && <span className="text-danger"> *</span>}
        </label>
        <textarea
          ref={ref}
          id={inputId}
          rows={rows}
          className={[
            'w-full resize-none rounded-xl border bg-surface-raised px-3.5 py-3 text-sm text-text placeholder:text-text-faint outline-none transition-[border-color,box-shadow]',
            error ? 'border-danger focus:border-danger' : 'border-border focus:border-brand focus:ring-4 focus:ring-brand/15',
            className,
          ].join(' ')}
          aria-invalid={!!error}
          aria-describedby={error ? `${inputId}-error` : undefined}
          {...props}
        />
        {error && (
          <p id={`${inputId}-error`} className="mt-1.5 text-xs text-danger">
            {error}
          </p>
        )}
        {hint && !error && <p className="mt-1.5 text-xs text-text-faint">{hint}</p>}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';
