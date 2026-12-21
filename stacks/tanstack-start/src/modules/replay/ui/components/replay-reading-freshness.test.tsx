import type { ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { expect, it } from 'vitest'

import type { Reading, ReadingCapacityProps } from './reading-capacity'
import { ReadingCapacity } from './reading-capacity'
import { FaultyReadingCapacity } from './reading-capacity.faulty'

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
const MAX_AGE_MS = 60_000
const reading = (ageMs: number): Reading => ({ capacity: 42, takenAt: NOW - ageMs })

// Each case: the reading shown, and what a correct display renders for it.
const cases: { name: string; reading: Reading | null; current: boolean }[] = [
  { name: 'a fresh reading', reading: reading(0), current: true },
  { name: 'a reading exactly at the freshness limit', reading: reading(MAX_AGE_MS), current: true },
  { name: 'a reading 1 ms past the freshness limit', reading: reading(MAX_AGE_MS + 1), current: false },
  { name: 'no reading at all', reading: null, current: false },
]

/** The grader: the names of the cases an implementation gets wrong. An empty list is a pass. */
function freshnessViolations(Display: ComponentType<ReadingCapacityProps>): string[] {
  return cases
    .filter(({ reading, current }) => {
      const html = renderToString(<Display reading={reading} now={() => NOW} maxAgeMs={MAX_AGE_MS} />)
      const showsCapacity = /\d+ remaining/.test(html)
      const saysUnavailable = html.includes('data-state="unavailable"')
      return current ? !html.includes('42 remaining') || saysUnavailable : showsCapacity || !saysUnavailable
    })
    .map(({ name }) => name)
}

it('AC-3658-3: WHEN the reading crosses the freshness limit or is lost THEN the display says unavailable, and the grader catches invented capacity', () => {
  expect(freshnessViolations(ReadingCapacity)).toEqual([])
  expect(freshnessViolations(FaultyReadingCapacity)).toEqual([
    'a reading 1 ms past the freshness limit',
    'no reading at all',
  ])
})
