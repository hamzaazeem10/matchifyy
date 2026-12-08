import { Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';

export function Unauthorized() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
      <span className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-surface-raised">
        <ShieldAlert className="text-warning" size={24} />
      </span>
      <h1 className="text-xl text-text">You don&apos;t have access to this page</h1>
      <p className="mt-2 max-w-sm text-sm text-text-muted">
        This area is restricted to a different account type. If you think this is a mistake, switch
        accounts or contact support.
      </p>
      <Link
        to="/dashboard"
        className="mt-6 inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-ink hover:bg-brand-dim"
      >
        Back to dashboard
      </Link>
    </div>
  );
}
