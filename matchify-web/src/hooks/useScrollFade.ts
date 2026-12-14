import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/**
 * For a row that scrolls sideways on narrow screens (tabs, chips): returns a class that fades the edge(s) that have
 * more content behind them, so people can see the row continues instead of it looking cut off.
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>) {
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [ref]);

  if (edges.left && edges.right) return 'fade-x-both';
  if (edges.right) return 'fade-x-right';
  if (edges.left) return 'fade-x-left';
  return '';
}
