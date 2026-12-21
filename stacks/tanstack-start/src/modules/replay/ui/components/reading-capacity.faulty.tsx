import type { ReadingCapacityProps } from './reading-capacity'

// The deliberately incorrect control for the replay fixture (#3658): a plausible mistake the grader must catch.
const ASSUMED_FULL_CAPACITY = 100

/** The faulty control: ignores the clock and shows the last reading, or an assumed full capacity when none exists. */
export function FaultyReadingCapacity({ reading }: ReadingCapacityProps) {
  return <p data-state="current">{`${reading?.capacity ?? ASSUMED_FULL_CAPACITY} remaining`}</p>
}
