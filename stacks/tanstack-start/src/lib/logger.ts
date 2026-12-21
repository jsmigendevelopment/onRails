type Level = 'debug' | 'info' | 'warn' | 'error'
type Fields = Record<string, unknown>

/** Where a finished JSON line goes. The default is the console, which Workers Logs collects. */
export type Sink = (level: Level, line: string) => void

/** Names this logger's source version; its fixtures (`logger-vectors.json`) carry the same value. */
export const LOGGER_SOURCE = 'onrails/tanstack-start/logger@1'

// Keys whose values never reach a log line. Opt a field in by giving it a name that isn't here.
const SECRET = /token|secret|password|passwd|cookie|authorization|api[-_]?key|session|email/i

function clean(value: unknown, depth = 0): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack }
  if (depth > 4 || typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET.test(k) ? '[redacted]' : clean(v, depth + 1)]),
  )
}

// The one place that may call console: Workers Logs collects each JSON line.
const consoleSink: Sink = (level, line) => console[level](line)

/** A logger like `logger` that writes each line to `sink` instead of the console. */
export function createLogger(sink: Sink = consoleSink) {
  const write = (level: Level, event: string, fields: Fields = {}) =>
    sink(level, JSON.stringify({ ts: new Date().toISOString(), level, event, ...(clean(fields) as Fields) }))
  return {
    debug: (event: string, fields?: Fields) => write('debug', event, fields),
    info: (event: string, fields?: Fields) => write('info', event, fields),
    warn: (event: string, fields?: Fields) => write('warn', event, fields),
    error: (event: string, fields?: Fields) => write('error', event, fields),
  }
}

/**
 * The app's only logger: one JSON line per event, `event` an `object_action` name, secrets
 * masked by key. Log an error once, where it is caught.
 */
export const logger = createLogger()

const OUTCOMES = ['ok', 'refused', 'failed', 'timeout'] as const
type Outcome = (typeof OUTCOMES)[number]
const LEVEL: Record<Outcome, Level> = { ok: 'info', refused: 'warn', failed: 'error', timeout: 'error' }

/** One finished operation. Nothing else is accepted: no payload, no raw error, no extra keys. */
export type OperationEntry<Op extends string, Code extends string> = {
  operation: Op
  outcome: Outcome
  durationMs: number
  errorCode?: Code
}

// A declared name passes through; anything else, whatever its type, becomes the fallback.
const pick = <T extends string, F extends string>(names: readonly T[], value: unknown, fallback: F): T | F =>
  names.find((name) => name === value) ?? fallback

/**
 * Operation diagnostics with no application content: the host declares its operation names and
 * error codes up front, and each record holds only those, the outcome and the duration. Anything
 * undeclared is written as `unknown`, so a stray value can never reach the line.
 */
export function createOperationLogger<const Op extends string, const Code extends string = never>(
  declared: { operations: readonly Op[]; errorCodes?: readonly Code[] },
  sink: Sink = consoleSink,
) {
  const codes = declared.errorCodes ?? []
  return (entry: OperationEntry<Op, Code>) => {
    const outcome = pick(OUTCOMES, entry.outcome, 'unknown')
    const level = outcome === 'unknown' ? 'error' : LEVEL[outcome]
    const ms = entry.durationMs
    const record: Fields = {
      ts: new Date().toISOString(),
      level,
      event: 'operation',
      operation: pick(declared.operations, entry.operation, 'unknown'),
      outcome,
      duration_ms: typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null,
    }
    if (entry.errorCode !== undefined) record.error_code = pick(codes, entry.errorCode, 'unknown')
    sink(level, JSON.stringify(record))
  }
}
