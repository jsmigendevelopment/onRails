import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLogger, createOperationLogger, type Sink } from './logger'

const NOW = new Date('2026-12-21T10:00:00.000Z')

function fakeSink() {
  const calls: { level: string; line: string }[] = []
  const sink: Sink = (level, line) => calls.push({ level, line })
  return { sink, calls, records: () => calls.map(({ line }) => JSON.parse(line) as Record<string, unknown>) }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('operation logger', () => {
  it('AC-1: WHEN a host supplies a sink and logs an operation THEN exactly one JSON record holds the timestamp, level, event and permitted fields', () => {
    vi.useFakeTimers({ now: NOW })
    const consoleCalls = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    )
    const out = fakeSink()
    const log = createOperationLogger(
      { operations: ['note_create'], errorCodes: ['db_unavailable'] },
      out.sink,
    )

    log({ operation: 'note_create', outcome: 'failed', durationMs: 41.6, errorCode: 'db_unavailable' })

    expect(out.calls).toHaveLength(1)
    expect(out.calls[0]?.level).toBe('error')
    expect(out.records()[0]).toStrictEqual({
      ts: NOW.toISOString(),
      level: 'error',
      event: 'operation',
      operation: 'note_create',
      outcome: 'failed',
      duration_ms: 42,
      error_code: 'db_unavailable',
    })
    for (const spy of consoleCalls) expect(spy).not.toHaveBeenCalled()
  })

  it('AC-1: WHEN an operation succeeds without an error code THEN the record still carries its timing and no error code', () => {
    vi.useFakeTimers({ now: NOW })
    const out = fakeSink()
    createOperationLogger(
      { operations: ['note_create'] },
      out.sink,
    )({ operation: 'note_create', outcome: 'ok', durationMs: 0 })
    expect(out.records()).toStrictEqual([
      {
        ts: NOW.toISOString(),
        level: 'info',
        event: 'operation',
        operation: 'note_create',
        outcome: 'ok',
        duration_ms: 0,
      },
    ])
  })

  it('AC-1: WHEN no sink is given THEN the line goes to the console, as the app logger’s do', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    createOperationLogger({ operations: ['note_delete'] })({
      operation: 'note_delete',
      outcome: 'refused',
      durationMs: 3,
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(spy.mock.calls[0]?.[0]))).toMatchObject({
      level: 'warn',
      operation: 'note_delete',
    })
  })

  it('AC-1: WHEN the app logger is given a sink THEN its lines go there with the usual fields', () => {
    vi.useFakeTimers({ now: NOW })
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const out = fakeSink()
    createLogger(out.sink).info('note_created', { request_id: 'r1', token: 't' })
    expect(out.records()).toStrictEqual([
      { ts: NOW.toISOString(), level: 'info', event: 'note_created', request_id: 'r1', token: '[redacted]' },
    ])
    expect(spy).not.toHaveBeenCalled()
  })
})
