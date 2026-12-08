import { Link, useNavigate } from 'react-router-dom';

export function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-ink px-6 text-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(41,182,115,0.10),transparent_60%)]"
      />
      <p className="font-display text-7xl font-extrabold tracking-tight text-brand sm:text-8xl">404</p>
      <h1 className="mt-4 text-2xl text-text">Out of bounds</h1>
      <p className="mt-2 max-w-md text-sm text-text-muted">
        The page you&apos;re looking for doesn&apos;t exist or has been moved. Let&apos;s get you back in the game.
      </p>
      <div className="mt-8 flex gap-3">
        <button
          onClick={() => navigate(-1)}
          className="h-10 rounded-lg border border-border bg-surface-raised px-5 text-sm text-text hover:bg-surface-hover"
        >
          Go back
        </button>
        <Link
          to="/"
          className="inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-ink hover:bg-brand-dim"
        >
          Back to Matchify
        </Link>
      </div>
    </div>
  );
}
