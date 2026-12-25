import { Link } from '@tanstack/react-router'
import { CardStack, CardStackHead, CardSurface } from '../components/Card'
import { Status } from '../components/Status'
import styles from './NotFound.module.css'

/** An address no view has: said under a title, with a way on. */
export function NotFound() {
  return (
    <CardStack>
      <CardStackHead>
        <h1>Page not found</h1>
      </CardStackHead>
      <CardSurface>
        <Status>
          Nothing is at this address. <Link to="/" className={styles.link}>Go to Overview</Link>
        </Status>
      </CardSurface>
    </CardStack>
  )
}
