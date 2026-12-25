import { chooseTheme, type ThemeSetting } from '../theme/theme'
import { useThemeSetting } from '../theme/useTheme'
import { Segmented } from './Segmented'

const SETTINGS: readonly { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/** The app's theme: the device's own, or one the reader fixes for this browser. */
export function ThemeControl({ legendHidden }: { legendHidden?: boolean }) {
  return (
    <Segmented
      legend="Theme"
      legendHidden={legendHidden}
      options={SETTINGS}
      value={useThemeSetting()}
      onChange={chooseTheme}
    />
  )
}
