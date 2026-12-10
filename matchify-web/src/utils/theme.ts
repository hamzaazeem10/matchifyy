/**
 * Light / dark theme. The choice is kept in this browser (localStorage); with no choice yet, the device setting decides.
 * The theme is the `data-theme` attribute on <html>: every colour token in index.css switches on it.
 */
export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'matchify.theme';
const listeners = new Set<(theme: Theme) => void>();

function stored(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function currentTheme(): Theme {
  const attr = document.documentElement.dataset.theme;
  return attr === 'dark' || attr === 'light' ? attr : stored() ?? systemTheme();
}

function apply(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b0d07' : '#efeee7');
}

/** Runs once before the app renders, so the first paint is already in the right theme. */
export function initTheme(): void {
  apply(stored() ?? systemTheme());
  // Follow the device while the user hasn't picked a theme themselves.
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', (e) => {
    if (stored()) return;
    const next: Theme = e.matches ? 'dark' : 'light';
    apply(next);
    listeners.forEach((l) => l(next));
  });
}

export function setTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  apply(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode: the choice lasts for this page only
  }
  listeners.forEach((l) => l(theme));
  window.setTimeout(() => root.classList.remove('theme-switching'), 300);
}

export function onThemeChange(listener: (theme: Theme) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
