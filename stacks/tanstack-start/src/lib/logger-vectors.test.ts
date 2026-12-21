import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { createOperationLogger, LOGGER_SOURCE, type OperationEntry } from './logger'

type Vectors = {
  source: string
  declared: { operations: string[]; errorCodes: string[] }
  cases: { name: string; entry: Record<string, unknown>; expect: Record<string, unknown> }[]
}

const vectors = JSON.parse(readFileSync(new URL('./logger-vectors.json', import.meta.url), 'utf8')) as Vectors

// The fixtures are JSON so any copy can replay them; {"$error": message} stands for a raw Error.
const revive = (_key: string, value: unknown) =>
  value && typeof value === 'object' && '$error' in value ? new Error(String(value.$error)) : value
const entryOf = (entry: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(entry), revive) as OperationEntry<string, string>

describe('operation logger vectors', () => {
  it('carry this logger’s source version', () => {
    expect(vectors.source).toBe(LOGGER_SOURCE)
  })

  it.each(vectors.cases)(
    'AC-2: WHEN $name reaches the operation interface THEN only the approved record is written',
    ({ entry, expect: record }) => {
      const lines: string[] = []
      const log = createOperationLogger(vectors.declared, (_level, line) => lines.push(line))
      log(entryOf(entry))
      expect(lines).toHaveLength(1)
      const { ts, ...rest } = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>
      expect(ts).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
      expect(rest).toStrictEqual(record)
      expect(lines[0]).not.toMatch(/canary/i)
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    },
  )
})
