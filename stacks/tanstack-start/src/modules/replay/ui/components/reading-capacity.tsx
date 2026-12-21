// A replay fixture (#3658): a self-testing example an evaluator can hand to a builder. No route renders it, so the
// starter app's behaviour is unchanged. Its grader is replay-reading-freshness.test.tsx.

/** One measurement: the remaining capacity and when it was taken, in epoch milliseconds (UTC). */
export type Reading = { capacity: number; takenAt: number }

/** The props every implementation of the display takes: the clock is injected, so tests control time. */
export type ReadingCapacityProps = { reading: Reading | null; now: () => number; maxAgeMs: number }

/** True while the reading exists and is no older than maxAgeMs. A reading from the future is not current. */
function isCurrent(reading: Reading | null, nowMs: number, maxAgeMs: number): reading is Reading {
  if (!reading) return false
  const age = nowMs - reading.takenAt
  return age >= 0 && age <= maxAgeMs
}

/** The correct control: shows the remaining capacity only while the reading is current, else says it is unavailable. */
export function ReadingCapacity({ reading, now, maxAgeMs }: ReadingCapacityProps) {
  if (!isCurrent(reading, now(), maxAgeMs))
    return (
      <p data-state="unavailable" className="text-muted-foreground">
        Capacity unavailable
      </p>
    )
  return <p data-state="current">{`${reading.capacity} remaining`}</p>
}
