import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type AppTheme = 'signature' | 'light' | 'dark';

export const APP_THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  shortLabel: string;
  description: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'signature',
    label: 'FIRST CLASS Signature',
    shortLabel: 'Signature',
    description: 'Midnight Navy, Champagne Gold & Warm Ivory flagship theme.',
    swatches: ['#14243B', '#C7A66A', '#F5F2EA'],
  },
  {
    id: 'light',
    label: 'Light / White',
    shortLabel: 'Light',
    description: 'Clean white surfaces with crisp neutral borders and deep navy type.',
    swatches: ['#FFFFFF', '#1E3A5F', '#F4F6F9'],
  },
  {
    id: 'dark',
    label: 'Dark',
    shortLabel: 'Dark',
    description: 'Deep charcoal & midnight navy surfaces with soft ivory typography.',
    swatches: ['#0E1726', '#152236', '#C7A66A'],
  },
];

const STORAGE_KEY = 'fc_theme';

export function isValidAppTheme(value: unknown): value is AppTheme {
  return value === 'signature' || value === 'light' || value === 'dark';
}

function readStoredTheme(): AppTheme {
  if (typeof window === 'undefined') return 'signature';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return isValidAppTheme(raw) ? raw : 'signature';
  } catch {
    return 'signature';
  }
}

function applyThemeToDocument(theme: AppTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

interface ThemeContextValue {
  theme: AppTheme;
  setTheme: (next: AppTheme) => void;
  hydrateAccountTheme: (accountTheme?: AppTheme | null) => void;
  registerPersistHandler: (fn: ((theme: AppTheme) => Promise<void>) | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(() => readStoredTheme());
  const [persistHandler, setPersistHandler] = useState<((next: AppTheme) => Promise<void>) | null>(null);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const setTheme = useCallback(
    (next: AppTheme) => {
      if (!isValidAppTheme(next)) return;
      setThemeState(next);
      applyThemeToDocument(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in restricted browsing modes.
      }
      if (persistHandler) {
        void persistHandler(next).catch((err) => {
          console.error('Could not persist theme preference to account:', err);
        });
      }
    },
    [persistHandler],
  );

  const hydrateAccountTheme = useCallback((accountTheme?: AppTheme | null) => {
    if (!isValidAppTheme(accountTheme)) return;
    setThemeState(accountTheme);
    applyThemeToDocument(accountTheme);
    try {
      window.localStorage.setItem(STORAGE_KEY, accountTheme);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const registerPersistHandler = useCallback(
    (fn: ((next: AppTheme) => Promise<void>) | null) => {
      setPersistHandler(() => fn);
    },
    [],
  );

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      hydrateAccountTheme,
      registerPersistHandler,
    }),
    [theme, setTheme, hydrateAccountTheme, registerPersistHandler],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
