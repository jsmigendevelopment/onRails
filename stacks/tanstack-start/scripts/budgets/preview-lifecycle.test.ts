import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { runCheckFixture } from '../checks/run-check-fixture.ts'
import { command, entry, withBuild } from './budget-build-fixture.ts'

type PreviewScenario =
  | 'occupied'
  | 'ipv6-occupied'
  | 'occupancy-timeout'
  | 'exited'
  | 'unrelated-response'
  | 'unreachable'
  | 'stalled'
  | 'stalled-html'
  | '503'
  | 'ready'
  | 'localhost-budget'

function runPreview(scenario: PreviewScenario = '503', port = 4391) {
  const preload = `
    import childProcess from 'node:child_process'
    import { EventEmitter } from 'node:events'
    import http from 'node:http'
    import { syncBuiltinESMExports } from 'node:module'
    import { PassThrough, Readable } from 'node:stream'
    const stop = () => process.stdout.write('stopped preview\\n')
    const scenario = ${JSON.stringify(scenario)}
    process.env.BUDGET_PORT = '${port}'
    const stdout = new PassThrough()
    const server = Object.assign(new EventEmitter(), { pid: 42, kill: stop, stdout })
    let boundAddress
    childProcess.spawn = (_command, args) => {
      const port = args[args.indexOf('--port') + 1]
      boundAddress = args[args.indexOf('--host') + 1]
      process.stdout.write('started preview\\n')
      if (scenario === 'exited') queueMicrotask(() => server.emit('exit', 1))
      else if (scenario === 'unrelated-response') setImmediate(() => server.emit('exit', 1))
      else if (scenario !== 'unreachable') {
        queueMicrotask(() => stdout.write('  ➜  \\x1b[1mLocal\\x1b[22m:   http://127.0.0.1:' + port + '/\\n'))
      }
      return server
    }
    process.kill = (pid, signal) => {
      if (pid !== -42 || signal !== 'SIGTERM') throw new Error('Unexpected cleanup')
      return stop()
    }
    let clock = 0
    Object.defineProperty(performance, 'now', { value: () => clock })
    globalThis.setTimeout = (resolve, delay) => {
      clock += delay
      if (clock > 61_000) throw new Error('Fixture exceeded the readiness deadline')
      return setImmediate(resolve)
    }
    AbortSignal.timeout = (delay) => {
      if (!Number.isFinite(delay) || delay <= 0 || delay >= 60_000) {
        throw new Error('Expected an individual fetch deadline')
      }
      const controller = new AbortController()
      setImmediate(() => controller.abort(new DOMException('probe timed out', 'TimeoutError')))
      return controller.signal
    }

    let attempts = 0
    globalThis.fetch = async (url, { signal, headers } = {}) => {
      attempts++
      if (headers) process.stdout.write('requested page HTML\\n')
      if (scenario === 'stalled-html' || (scenario === 'stalled' && attempts > 1) ||
          (scenario === 'occupancy-timeout' && attempts === 1)) {
        if (!signal && scenario === 'occupancy-timeout') return new Response(null, { status: 200 })
        if (!signal) process.exit(3)
        return new Promise((_, reject) => signal.addEventListener('abort', () => {
          if (scenario === 'stalled-html') return reject(new Error('aborted HTML fetch'))
          const probe = scenario === 'stalled' ? attempts - 1 : attempts
          if (probe <= 2) process.stdout.write('aborted fetch ' + probe + '\\n')
          reject(signal.reason)
        }, { once: true }))
      }
      if (scenario === 'occupied' || (scenario === '503' && attempts > 1)) {
        return new Response(null, { status: 503 })
      }
      if (scenario === 'ipv6-occupied' && new URL(url).hostname === 'localhost') {
        return new Response(null, { status: 200 })
      }
      if (attempts === 1 || scenario === 'exited' || scenario === 'unreachable') {
        const refused = Object.assign(new Error('No preview'), { code: 'ECONNREFUSED' })
        const cause = scenario === 'ready' ? new AggregateError([refused, refused]) : refused
        throw new TypeError('fetch failed', { cause })
      }
      const target = new URL(url)
      const html = scenario === 'localhost-budget' && headers && target.hostname === 'localhost' && target.pathname === '/'
        ? ${JSON.stringify(entry.replace('entry.js', 'large.js'))}
        : ${JSON.stringify(entry)}
      return new Response(html)
    }
    http.get = (options, receive) => {
      if (options.hostname !== boundAddress || Number(options.port || 80) !== ${port}) {
        throw new Error('Request missed the launched preview listener')
      }
      const request = new EventEmitter()
      const headers = options.headers.accept === 'text/html' ? options.headers : undefined
      if (headers) process.stdout.write('requested page HTML from launched preview listener\\n')
      globalThis.fetch('http://' + options.headers.host + options.path, { signal: options.signal, headers })
        .then(async (response) => {
          const body = Buffer.from(await response.arrayBuffer())
          receive(Object.assign(Readable.from([body]), { statusCode: response.status, headers: {} }))
        }, (error) => request.emit('error', error))
      return request
    }
    syncBuiltinESMExports()
  `
  const args = scenario === 'stalled-html' ? ['--url=http://localhost'] : []
  return withBuild((dir, assets) => {
    if (scenario === 'localhost-budget') {
      const source = Array.from({ length: 4320 }, (_, i) =>
        createHash('sha256').update(String(i)).digest('hex'),
      ).join('')
      writeFileSync(join(assets, 'large.js'), `/* ${source} */`)
    }
    return runCheckFixture(command, preload, dir, args)
  })
}

function expectRefusal(result: ReturnType<typeof runCheckFixture>, diagnostic: string) {
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(diagnostic)
}

it('gives up and stops a preview that keeps returning HTTP 503', () => {
  const result = runPreview()
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('vite preview did not answer')
  expect(result.output).toContain('stopped preview')
})

it('aborts stalled readiness fetches before giving up and stopping the preview', () => {
  const result = runPreview('stalled')
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('aborted fetch 1')
  expect(result.output).toContain('aborted fetch 2')
  expect(result.output).toContain('vite preview did not answer')
  expect(result.output).toContain('stopped preview')
})

it('refuses a timed-out occupancy probe before starting a preview or fetching pages', () => {
  const result = runPreview('occupancy-timeout')
  expectRefusal(result, 'Could not confirm port')
  expect(result.output).toContain('aborted fetch 1')
  expect(result.output).not.toContain('started preview')
  expect(result.output).not.toContain('requested page HTML')
})

it('refuses an unrelated HTTP response before the launched preview confirms its bind', () => {
  const result = runPreview('unrelated-response')
  expectRefusal(result, 'vite preview could not start')
  expect(result.output).toContain('started preview')
  expect(result.output).toContain('stopped preview')
  expect(result.output).not.toContain('requested page HTML')
})

it('measures pages after the launched preview reports its bound URL and responds', () => {
  const result = runPreview('ready')
  expect(result.status, result.output).toBe(0)
  expect(result.output).toContain('requested page HTML')
  expect(result.output).toContain('stopped preview')
})

it('aborts a stalled HTML fetch even when the preview URL is supplied', () => {
  expectRefusal(runPreview('stalled-html'), 'aborted HTML fetch')
})

// These preview startup conditions were refused by the budget command at base 0d35eb18.
describe('budget preview preserves the base refusals', () => {
  const cases: [string, PreviewScenario, string][] = [
    ['a response from an occupied preview port', 'occupied', 'already answers'],
    ['an occupied preview port on IPv6 loopback', 'ipv6-occupied', 'already answers'],
    ['a slow response from an occupied preview port', 'occupancy-timeout', 'port'],
    ['a preview that exits during startup', 'exited', 'vite preview could not start'],
    ['a preview that never answers', 'unreachable', 'vite preview did not answer'],
  ]
  it.each(cases)('still rejects %s', (_name, scenario, diagnostic) => {
    expectRefusal(runPreview(scenario), diagnostic)
  })

  it.each([4391, 80])(
    'still rejects an oversized entry served under the localhost authority on port %s',
    (port) => {
      const result = runPreview('localhost-budget', port)
      expectRefusal(result, 'FAIL / initial JS')
      expect(result.output).toContain('requested page HTML from launched preview listener')
      expect(result.output).toContain('stopped preview')
    },
  )
})
