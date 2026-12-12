import { useEffect, useRef } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ChatWidget } from '@/components/ai/ChatWidget';
import { Logo } from '@/components/ui/Logo';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useAuth } from '@/hooks/useAuth';
import { AppLayout } from '@/layouts/AppLayout';

/**
 * The public venue pages (Discover and a venue's page). Signed in, they sit in the app as before; a visitor sees them
 * read-only in this simple frame, with sign-in and sign-up to hand. Booking (/book), accounts and everything else stay
 * behind sign-in in AppRoutes, and the API checks every request on its own.
 */
export function VenueLayout() {
  const { user } = useAuth();
  return user ? <AppLayout /> : <PublicLayout />;
}

function PublicLayout() {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  // After signing in, come back to this page (with its day or sort).
  const here = { from: `${location.pathname}${location.search}` };

  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [location.pathname]);

  // The tab title follows the page heading, as in the app (WCAG 2.4.2).
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const update = () => {
      const heading = main.querySelector('h1')?.textContent?.trim();
      const title = heading ? `${heading} · Matchify` : 'Matchify';
      if (document.title !== title) document.title = title;
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen app-canvas">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Link to="/" className="inline-flex h-11 items-center">
            <Logo size={30} />
            <span className="sr-only"> home</span>
          </Link>
          <nav aria-label="Account" className="flex items-center gap-1.5">
            <Link to="/discover" className="hidden h-11 items-center rounded-full px-3 text-sm font-medium text-text-muted hover:bg-surface-raised hover:text-text md:inline-flex">
              Venues
            </Link>
            <Link to="/explore" className="hidden h-11 items-center rounded-full px-3 text-sm font-medium text-text-muted hover:bg-surface-raised hover:text-text md:inline-flex">
              Explore
            </Link>
            <ThemeToggle />
            <Link to="/login" state={here} className="inline-flex h-11 items-center rounded-full px-3 text-sm font-medium text-text hover:bg-surface-raised sm:px-4">
              Sign in
            </Link>
            <Link to="/register" className="inline-flex h-11 items-center rounded-full bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
              Sign up
            </Link>
          </nav>
        </div>
      </header>
      <main ref={mainRef} className="mx-auto flex w-full max-w-6xl flex-col p-5 pb-24 lg:p-8 lg:pb-24">
        <Outlet />
      </main>
      <ChatWidget />
    </div>
  );
}
