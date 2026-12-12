import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Last line of defence: a render crash shows a recoverable screen instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center app-canvas px-6 text-center">
        <span className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-surface-raised">
          <AlertTriangle className="text-warning" size={24} />
        </span>
        <h1 className="page-title">Something went wrong</h1>
        <p className="mt-2 max-w-sm text-sm text-text-muted">
          An unexpected error occurred. Reloading usually fixes it — your data is safe.
        </p>
        <button
          onClick={() => window.location.assign('/')}
          className="mt-6 h-10 rounded-lg bg-brand px-5 text-sm font-semibold text-on-brand hover:bg-brand-dim"
        >
          Reload Matchify
        </button>
      </div>
    );
  }
}
