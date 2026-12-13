import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { MIN_SEARCH_LENGTH, SEARCH_GROUP_ORDER, searchService } from '@/services/searchService';
import type { SearchResult } from '@/services/searchService';

/** Mounted only while open, so it always starts empty. Results are plain links: Tab, or the arrow keys, move between them. */
export function SearchOverlay({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [loaded, setLoaded] = useState<{ query: string; results: SearchResult[] } | null>(null);
  const [error, setError] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    searchService
      .search(debounced, user)
      .then((results) => {
        if (!active) return;
        setLoaded({ query: debounced, results });
        setError(false);
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [user, debounced]);

  // Results count only when they are for exactly what's in the box. While the debounce is still waiting, the previous
  // query's results (often the quick links) would otherwise stay on screen and be swapped out under the keyboard focus.
  const current = loaded?.query === debounced && debounced === query ? loaded.results : null;
  const searching = query.trim().length >= MIN_SEARCH_LENGTH;
  const groups = SEARCH_GROUP_ORDER.map((g) => ({ group: g, items: (current ?? []).filter((r) => r.group === g) })).filter((g) => g.items.length > 0);

  function links(): HTMLAnchorElement[] {
    return Array.from(listRef.current?.querySelectorAll<HTMLAnchorElement>('a') ?? []);
  }
  function move(from: Element | null, delta: 1 | -1) {
    const all = links();
    const index = from ? all.indexOf(from as HTMLAnchorElement) : -1;
    const next = index + delta;
    if (next < 0) inputRef.current?.focus();
    else all[Math.min(next, all.length - 1)]?.focus();
  }

  return (
    <Modal open onClose={onClose} title="Search Matchify" description="Find facilities, matches, teams, players and pages. Tip: Ctrl+K opens this from anywhere." size="lg">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          ref={inputRef}
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(null, 1);
            }
          }}
          placeholder="Search…"
          aria-label="Search Matchify"
          className="h-11 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div
        ref={listRef}
        className="mt-4 max-h-[22rem] overflow-y-auto"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(document.activeElement, e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      >
        <p className="sr-only" role="status">
          {error ? 'Search is unavailable.' : current ? `${current.length} ${current.length === 1 ? 'result' : 'results'}` : 'Searching'}
        </p>
        {error ? (
          <p role="alert" className="py-8 text-center text-sm text-danger">
            We couldn’t search right now. Please try again.
          </p>
        ) : !current ? (
          <p className="py-8 text-center text-sm text-text-muted">Searching…</p>
        ) : searching && current.length === 0 ? (
          <p className="py-8 text-center text-sm text-text-muted">Nothing found for “{debounced.trim()}”. Try a different word.</p>
        ) : (
          groups.map(({ group, items }) => (
            <section key={group} aria-label={group} className="mb-4 last:mb-0">
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-faint">{!searching && group === 'Pages' ? 'Quick links' : group}</h3>
              <ul>
                {items.map((r) => (
                  <li key={`${r.group}-${r.id}`}>
                    <Link to={r.path} onClick={onClose} className="flex flex-col rounded-lg px-3 py-2 hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:outline-brand">
                      <span className="text-sm text-text">{r.title}</span>
                      {r.subtitle && <span className="text-xs text-text-muted">{r.subtitle}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Modal>
  );
}
