import type { ReactNode } from 'react'

/**
 * The app's line icons, one set: beside a figure's label (`Stat`), beside
 * the plan's race day and week counts and in its `Save or print` menu. Drawn on a
 * 24-unit grid in the stroke style of the shell's own navigation icons
 * (`AppShell.tsx`): `currentColor`, 1.75 wide, round ends. Decorative
 * only, so hidden from a screen reader: the text beside each says what it
 * is, and no icon stands in place of a label.
 */
export type IconName =
  | 'flag'
  | 'pace'
  | 'page'
  | 'pages'
  | 'week'
  | 'copy'
  | 'distance'
  | 'time'
  | 'heartRate'
  | 'cadence'
  | 'ascent'
  | 'streak'
  | 'longest'
  | 'done'
  | 'up'
  | 'down'
  | 'level'

const PATHS: Readonly<Record<IconName, ReactNode>> = {
  // The race's day: a finish flag.
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 4h12.5l-2.5 4 2.5 4H5" />
    </>
  ),
  // The target pace: a stopwatch.
  pace: (
    <>
      <circle cx="12" cy="13.5" r="7" />
      <path d="M12 13.5V10M10 3h4M12 3v3.5M18.5 7l1.5-1.5" />
    </>
  ),
  // The page as shown: one sheet.
  page: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  // Every session: a stack of sheets.
  pages: (
    <>
      <path d="M15 6H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9Z" />
      <path d="M9 2.5h7l5 5V17" />
      <path d="M10 14h4M10 18h4" />
    </>
  ),
  // The next week: a calendar page.
  week: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17.25h2" />
    </>
  ),
  // The week as text: two overlapping sheets.
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>
  ),
  // Distance run: a running shoe, toe to the right.
  distance: (
    <>
      <path d="M3 7.5c1.6 1.2 3.6 1.2 5-.5l1-1 4.6 5.2c.7.8 1.6 1.3 2.7 1.5l2.2.5c1.5.3 2.5 1.5 2.5 3v1.3H3Z" />
      <path d="M3 14.2h18M11 8.2 9.4 9.7M13 10.5l-1.6 1.5" />
    </>
  ),
  // A duration: a clock face, beside the stopwatch of a pace.
  time: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  heartRate: (
    <path d="M12 20 4.6 12.6a4.7 4.7 0 0 1 0-6.7 4.7 4.7 0 0 1 6.7 0l.7.7.7-.7a4.7 4.7 0 0 1 6.7 0 4.7 4.7 0 0 1 0 6.7Z" />
  ),
  // Steps: two footprints, one ahead of the other.
  cadence: (
    <>
      <path d="M5 12.5c-1-2-1.5-3.5-1.5-5 0-2.2 1.2-4 2.9-4s2.8 1.7 2.8 3.8c0 1.7-.5 3-.7 4.7Z" />
      <path d="M5.4 15.5l3.2-.5c.3 1.9-.2 3-1.3 3.2s-1.9-.8-1.9-2.7Z" />
      <path d="M19 15.5c1-2 1.5-3.5 1.5-5 0-2.2-1.2-4-2.9-4s-2.8 1.7-2.8 3.8c0 1.7.5 3 .7 4.7Z" />
      <path d="M18.6 18.5l-3.2-.5c-.3 1.9.2 3 1.3 3.2s1.9-.8 1.9-2.7Z" />
    </>
  ),
  // Metres climbed: two peaks.
  ascent: <path d="M2.5 19 9 7l4 7 2.5-4 6 9Z" />,
  // Weeks in a row: a flame.
  streak: (
    <path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-2.6 1.5-4.3 2.7-5.9.5 1.3 1.2 2 2.1 2.3C10 7.8 11 5 13.5 3c.2 3 1.5 4.5 2.9 6.2 1.2 1.5 2.1 3.2 2.1 5.6 0 3.6-2.6 6.2-6.5 6.2Z" />
  ),
  // The longest streak: a cup.
  longest: (
    <>
      <path d="M7.5 4h9v5.5a4.5 4.5 0 0 1-9 0Z" />
      <path d="M7.5 5.5h-3c0 3 1 4.5 3.3 5M16.5 5.5h3c0 3-1 4.5-3.3 5M12 14v5.5M8.5 20h7" />
    </>
  ),
  // Sessions done: a ticked circle.
  done: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8 12.3 2.8 2.8 5.2-5.6" />
    </>
  ),
  // Which way a figure moved.
  up: <path d="M12 19.5v-15M5.5 11 12 4.5l6.5 6.5" />,
  down: <path d="M12 4.5v15M5.5 13l6.5 6.5 6.5-6.5" />,
  level: <path d="M4 12h16" />,
}

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
