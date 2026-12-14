import type { ReactNode } from 'react';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';

interface SectionLoaderProps<T> {
  state: { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: T };
  onRetry: () => void;
  children: (data: T) => ReactNode;
  errorTitle: string;
}

/** Skeleton while loading, a retryable error if it fails, otherwise the section. */
export function SectionLoader<T>({ state, onRetry, children, errorTitle }: SectionLoaderProps<T>) {
  if (state.status === 'error') return <ErrorState title={errorTitle} onRetry={onRetry} />;
  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading settings">
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  }
  return <>{children(state.data)}</>;
}
