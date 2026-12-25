import { Link } from '@tanstack/react-router'
import type { components } from '../api/schema'
import { duration, formatDecoupling, heartRate, pace } from '../format'
import { AboutHeading } from './About'
import { durabilityReading } from './decouplingMath'
import styles from './Decoupling.module.css'

type DecouplingOut = components['schemas']['DecouplingOut']

/**
 * One run's aerobic decoupling, the activity page's section of that name;
 * docs/reference/frontend.md, "The decoupling section shows the halves
 * beside the number".
 *
 * The halves are always shown beside the number, because the number alone
 * cannot say which of pace and heart rate moved. A run outside the
 * population the 5% line is read over carries the API's reason as visible
 * text in place of the reading: it is what makes the number honest, so by
 * docs/reference/frontend.md's rule it stays in the open.
 */
export function Decoupling({ decoupling, className }: { decoupling: DecouplingOut; className?: string }) {
  const from = decoupling.compared_from_t_s
  return (
    <section className={className} aria-labelledby="section-decoupling">
      <div className={styles.head}>
        <AboutHeading
          id="section-decoupling"
          text={
            <p>
              {from === null ? 'Heart rate' : `After the first ${duration(from)}, heart rate`} against pace in the first
              half and the second.
            </p>
          }
        >
          Aerobic decoupling
        </AboutHeading>
        <p className={styles.value}>{formatDecoupling(decoupling.decoupling_pct)}</p>
      </div>
      <table className={styles.halves}>
        <thead>
          <tr>
            <td />
            <th scope="col">First half</th>
            <th scope="col">Second half</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Pace</th>
            <td>{pace(decoupling.first_half_speed_mps)}</td>
            <td>{pace(decoupling.second_half_speed_mps)}</td>
          </tr>
          <tr>
            <th scope="row">Heart rate</th>
            <td>{heartRate(decoupling.first_half_hr_bpm)}</td>
            <td>{heartRate(decoupling.second_half_hr_bpm)}</td>
          </tr>
        </tbody>
      </table>
      <p className={styles.reading}>
        {decoupling.outside_population_reason ?? (
          <>
            {durabilityReading(decoupling.decoupling_pct)}
            {/* The separator and the link wrap together, so a narrow screen
                never leaves `Trend` alone on a line under a dangling dot. */}
            <span className={styles.trend}>
              <span aria-hidden="true"> · </span>
              <Link to="/trends" hash="decoupling">
                Decoupling trend
              </Link>
            </span>
          </>
        )}
      </p>
    </section>
  )
}
