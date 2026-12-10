import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { currentTheme, onThemeChange, setTheme, type Theme } from '@/utils/theme';

/** Sun / moon switch between the light and dark themes. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setLocal] = useState<Theme>(() => currentTheme());
  useEffect(() => onThemeChange(setLocal), []);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={[
        'inline-flex h-9 w-9 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-surface-raised hover:text-text',
        className,
      ].join(' ')}
    >
      {theme === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </button>
  );
}
