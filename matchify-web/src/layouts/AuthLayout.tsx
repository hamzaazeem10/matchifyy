import { Link, Outlet } from 'react-router-dom';

export function AuthLayout() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-ink px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(41,182,115,0.10),transparent_55%)]"
      />
      <main className="relative w-full max-w-md">
        <Link to="/" className="mb-8 flex items-center justify-center gap-2.5">
          <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-md bg-brand text-sm font-bold text-ink">
            M
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-text">
            Matchify<span className="sr-only"> home</span>
          </span>
        </Link>
        <div className="animate-fade-up rounded-2xl border border-border bg-surface p-7 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset]">
          <Outlet />
        </div>
        <p className="mt-6 text-center text-xs text-text-faint">Find. Play. Compete.</p>
      </main>
    </div>
  );
}
