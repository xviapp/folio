import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import {
  DARK_THEME_TOKENS,
  LIGHT_THEME_TOKENS,
  type ResolvedThemeScheme,
  type ThemeTokens,
} from '@/constants/design-tokens';
import { getLocalKvItem, setLocalKvItem } from '@/engine/kv-store';

const KEY_THEME_MODE = 'folio_theme_mode_v1';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ThemeContextValue extends ThemeTokens {
  themeMode: ThemeMode;
  themeReady: boolean;
  setThemeMode: (mode: ThemeMode) => void;
}

function parseThemeMode(raw: string | null | undefined): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

function readInitialWebThemeMode(): ThemeMode {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return 'system';
  }
  try {
    return parseThemeMode(window.localStorage.getItem(KEY_THEME_MODE));
  } catch {
    return 'system';
  }
}

function syncNativeAppearance(mode: ThemeMode): void {
  if (Platform.OS === 'web') return;
  try {
    Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode);
  } catch {
    // 部分平台或系统策略下不支持覆盖时静默降级，仍由应用内 ThemeContext 驱动配色
  }
}

const ThemeContext = createContext<ThemeContextValue>({
  ...LIGHT_THEME_TOKENS,
  themeMode: 'system',
  themeReady: true,
  setThemeMode: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemColorScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readInitialWebThemeMode);
  const [themeReady, setThemeReady] = useState<boolean>(() => Platform.OS === 'web');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let cancelled = false;
    (async () => {
      try {
        const stored = parseThemeMode(await getLocalKvItem(KEY_THEME_MODE));
        if (cancelled) return;
        setThemeModeState(stored);
        syncNativeAppearance(stored);
      } finally {
        if (!cancelled) {
          setThemeReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setThemeMode = useCallback((nextMode: ThemeMode) => {
    setThemeModeState(nextMode);
    syncNativeAppearance(nextMode);
    void setLocalKvItem(KEY_THEME_MODE, nextMode);
  }, []);

  const resolvedScheme: ResolvedThemeScheme =
    themeMode === 'system'
      ? systemColorScheme === 'dark'
        ? 'dark'
        : 'light'
      : themeMode;

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const tokens = resolvedScheme === 'dark' ? DARK_THEME_TOKENS : LIGHT_THEME_TOKENS;
    document.documentElement.style.backgroundColor = tokens.colors.bgCanvas;
    document.documentElement.style.colorScheme = resolvedScheme;
  }, [resolvedScheme]);

  const value = useMemo<ThemeContextValue>(() => {
    const tokens = resolvedScheme === 'dark' ? DARK_THEME_TOKENS : LIGHT_THEME_TOKENS;
    return {
      ...tokens,
      themeMode,
      themeReady,
      setThemeMode,
    };
  }, [resolvedScheme, themeMode, themeReady, setThemeMode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

type StylesFactory<T> = (tokens: ThemeTokens) => T;

const lightStyleCache = new WeakMap<StylesFactory<unknown>, unknown>();
const darkStyleCache = new WeakMap<StylesFactory<unknown>, unknown>();

/**
 * 按当前深浅主题返回缓存后的 StyleSheet 实例：
 * 每个模块级工厂函数在浅色和深色下最多各执行一次 StyleSheet.create，零渲染分配开销。
 */
export function useThemedStyles<T>(factory: StylesFactory<T>): T {
  const tokens = useTheme();
  const cache = tokens.isDark ? darkStyleCache : lightStyleCache;
  const key = factory as StylesFactory<unknown>;
  let cached = cache.get(key) as T | undefined;
  if (!cached) {
    cached = factory(tokens);
    cache.set(key, cached);
  }
  return cached;
}
