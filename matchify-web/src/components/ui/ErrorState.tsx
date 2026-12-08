import { AlertTriangle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface ErrorStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = 'We couldn\u2019t load this',
  description = 'Check your connection and try again.',
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-surface px-6 py-14 text-center"
    >
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface-raised">
        <AlertTriangle size={22} className="text-warning" />
      </span>
      <h3 className="mb-1 text-base text-text">{title}</h3>
      <p className="max-w-sm text-sm text-text-muted">{description}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-5" icon={<RotateCw size={15} />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
