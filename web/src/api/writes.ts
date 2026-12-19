import { createContext } from 'react'

/**
 * Whether the page can write to the server, which today means setting and
 * removing a run's perceived effort. The app can, so this is true by
 * default; the plan snapshot, the Plan view answered from responses
 * embedded in one HTML file, cannot, and sets it false around the view, so
 * the effort controls neither draw nor ask for the efforts there. The
 * snapshot also never carries the athlete log, which is health data
 * (`athlete_log.py`).
 */
export const WritesContext = createContext(true)
