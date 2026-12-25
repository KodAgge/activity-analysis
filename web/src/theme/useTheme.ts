import { useSyncExternalStore } from 'react'
import { cssVar } from '../charts/cssVar'
import { currentSetting, currentTheme, subscribeToTheme, type Theme, type ThemeSetting } from './theme'

/** The theme on screen, light while the page prints. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribeToTheme, currentTheme)
}

/** What the reader chose, which is not the theme on screen when it is System. */
export function useThemeSetting(): ThemeSetting {
  return useSyncExternalStore(subscribeToTheme, currentSetting)
}

type CssVar = typeof cssVar

/** One reader per theme: the same function, told apart by identity alone. */
const READERS: Readonly<Record<Theme, CssVar>> = {
  light: (name, element) => cssVar(name, element),
  dark: (name, element) => cssVar(name, element),
}

/**
 * `cssVar` for a component: a new function whenever the theme changes, so a
 * memo or an effect that lists it in its dependencies reads its colours
 * again. A canvas keeps the colour it was painted with, so one that calls
 * `cssVar` itself keeps the old theme's until something else rebuilds it;
 * `tests/theme.spec.ts` compares every canvas after a switch with the same
 * canvas loaded in that theme.
 */
export function useCssVar(): CssVar {
  return READERS[useTheme()]
}
