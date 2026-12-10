import { forwardRef, useId } from 'react';
import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes, ReactNode } from 'react';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  children: ReactNode;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, id, className = '', children, ...props }, ref) => {
    const generatedId = useId();
    const selectId = id ?? generatedId;

    return (
      <div>
        {label && (
          <label htmlFor={selectId} className="mb-1.5 block text-sm font-medium text-text-muted">
            {label}
            {props.required && <span className="text-danger"> *</span>}
          </label>
        )}
        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            className={[
              'h-11 w-full appearance-none rounded-xl border bg-surface-raised px-3.5 pr-9 text-sm text-text outline-none transition-[border-color,box-shadow]',
              error ? 'border-danger focus:border-danger' : 'border-border focus:border-brand focus:ring-4 focus:ring-brand/15',
              className,
            ].join(' ')}
            aria-invalid={!!error}
            {...props}
          >
            {children}
          </select>
          <ChevronDown
            size={15}
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-faint"
          />
        </div>
        {error && <p className="mt-1.5 text-xs text-danger">{error}</p>}
      </div>
    );
  }
);

Select.displayName = 'Select';
