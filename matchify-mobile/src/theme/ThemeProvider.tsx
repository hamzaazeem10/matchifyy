import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SystemUI from 'expo-system-ui';
import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { useColorScheme } from 'react-native';
import { dark, light, type Colors } from './tokens';

/** Light is the default; "system" (follow the phone) and "dark" are there for people who pick them in settings. */
export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'matchify.theme';

interface ThemeValue {
  colors: Colors;
  isDark: boolean;
  choice: ThemeChoice;
  setChoice: (choice: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeValue>({ colors: light, isDark: false, choice: 'light', setChoice: () => undefined });

export function ThemeProvider({ children }: PropsWithChildren) {
  const system = useColorScheme();
  const [choice, setChoiceState] = useState<ThemeChoice>('light');

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((saved) => {
        if (saved === 'light' || saved === 'dark' || saved === 'system') setChoiceState(saved);
      })
      .catch(() => undefined);
  }, []);

  const setChoice = useCallback((next: ThemeChoice) => {
    setChoiceState(next);
    AsyncStorage.setItem(KEY, next).catch(() => undefined);
  }, []);

  const isDark = choice === 'system' ? system === 'dark' : choice === 'dark';
  const colors = isDark ? dark : light;

  useEffect(() => {
    // The window behind the app, seen for a moment while the keyboard or a screen moves.
    SystemUI.setBackgroundColorAsync(colors.ink).catch(() => undefined);
  }, [colors]);

  const value = useMemo(() => ({ colors, isDark, choice, setChoice }), [colors, isDark, choice, setChoice]);
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export const useTheme = () => use(ThemeContext);
