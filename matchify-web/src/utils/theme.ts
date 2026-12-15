/**
 * Light / dark theme. Light is the default; a choice made with the theme switch is kept in this browser (localStorage).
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

/** Light unless the person switched to dark themselves (the device's dark setting doesn't change it). */
const DEFAULT_THEME: Theme = 'light';

export function currentTheme(): Theme {
  const attr = document.documentElement.dataset.theme;
  return attr === 'dark' || attr === 'light' ? attr : stored() ?? DEFAULT_THEME;
}

function apply(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b0d07' : '#fff4ea');
}

/** Runs once before the app renders, so the first paint is already in the right theme. */
export function initTheme(): void {
  apply(stored() ?? DEFAULT_THEME);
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
