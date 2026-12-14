import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { MobileSidebar } from '@/components/layout/MobileSidebar';
import { NotificationsProvider } from '@/context/NotificationsProvider';
import { ChatWidget } from '@/components/ai/ChatWidget';
import { useAuth } from '@/hooks/useAuth';
import { VerifyEmailBanner } from '@/components/auth/VerifyEmailBanner';

const COLLAPSE_KEY = 'matchify_sidebar_collapsed';

export function AppLayout() {
  const { user } = useAuth();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');

  // <main> is the scroll container, so opening a new page must scroll it back to the top.
  useEffect(() => {
    mainRef.current?.scrollTo?.(0, 0);
  }, [location.pathname]);

  // Each page's browser-tab title follows its heading ("Bookings · Matchify"), so tabs, history and screen readers
  // can tell pages apart (WCAG 2.4.2).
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
  }, [user]);

  if (!user) return null;

  function toggleCollapsed() {
    setCollapsed((prev) => {
      localStorage.setItem(COLLAPSE_KEY, prev ? '0' : '1');
      return !prev;
    });
  }

  return (
    <NotificationsProvider role={user.role}>
      <div className="flex h-screen overflow-hidden app-canvas">
        <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} />
        <MobileSidebar open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />

        <div className="flex min-w-0 flex-1 flex-col">
          <Header onMenuClick={() => setMobileNavOpen(true)} />
          <main ref={mainRef} className="isolate flex flex-1 flex-col overflow-y-auto p-5 pb-24 lg:p-8 lg:pb-24">
            <VerifyEmailBanner />
            <div key={location.pathname.split('/')[1]} className="animate-fade-up flex flex-1 flex-col">
              <Outlet />
            </div>
          </main>
        </div>
        <ChatWidget />
      </div>
    </NotificationsProvider>
  );
}
