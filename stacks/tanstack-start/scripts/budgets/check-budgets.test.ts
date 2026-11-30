import { createHash } from 'node:crypto'
import { renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { runCheckFixture } from '../checks/run-check-fixture.ts'
import { command, entry, withBuild } from './budget-build-fixture.ts'

function runBudgets({
  stylesheet = false,
  hrefQuote = "'",
  stylesheetFile = 'large.css',
  status = 200,
  gzip,
  extraChunk = false,
  prepareAssets,
  invalidHtml = false,
  html = entry,
}: {
  stylesheet?: boolean
  hrefQuote?: string
  stylesheetFile?: string
  status?: number
  gzip?: number | 'from-file'
  extraChunk?: boolean
  prepareAssets?: (dir: string, assets: string) => void
  invalidHtml?: boolean
  html?: string
} = {}) {
  return withBuild((dir, assets) => {
    if (extraChunk) {
      writeFileSync(join(assets, 'entry.js'), 'import "./extra.js"')
      writeFileSync(join(assets, 'extra.js'), 'export const loaded = true')
    }
    // A double quote in a filename is illegal on Windows, where the reference must fail as missing.
    if (stylesheet && !(process.platform === 'win32' && stylesheetFile.includes('"'))) {
      const noise = Array.from({ length: 512 }, (_, i) =>
        createHash('sha256').update(String(i)).digest('hex'),
      ).join('')
      writeFileSync(join(assets, stylesheetFile), `/* ${noise} */`)
    }
    prepareAssets?.(dir, assets)

    const link = stylesheet
      ? `<link rel=${hrefQuote}stylesheet${hrefQuote} href=${hrefQuote}/assets/${stylesheetFile}${hrefQuote}>`
      : ''
    const response = Buffer.from(html + link)
    const responseBytes = invalidHtml ? Buffer.concat([response, Buffer.from([0xff])]) : response
    const measureGzip =
      gzip === 'from-file'
        ? "line.startsWith('// gzip=') ? Number(line.slice(8)) : 0"
        : `${extraChunk} && !bytes.includes('extra.js') ? 100 : ${gzip}`
    const gzipOverride =
      gzip === undefined
        ? ''
        : `
        zlib.gzipSync = (bytes) => {
          const line = bytes.toString().split('\\n', 1)[0]
          return { byteLength: ${measureGzip} }
        }
        syncBuiltinESMExports()
      `
    const preload = `
      import zlib from 'node:zlib'
      import { syncBuiltinESMExports } from 'node:module'
      const html = Buffer.from(${JSON.stringify([...responseBytes])})
      globalThis.fetch = async (url) => new Response(html, {
        status: new URL(url).pathname === '/notes' ? ${status} : 200,
      })
      ${gzipOverride}
    `
    return runCheckFixture(command, preload, dir, ['--url=http://localhost'])
  })
}

function expectRefusal(result: ReturnType<typeof runCheckFixture>, diagnostic: string) {
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(diagnostic)
}

it('passes a complete build with responding routes and small assets', () => {
  const result = runBudgets()
  expect(result.status, result.output).toBe(0)
  expect(result.output).toMatch(/ok\s+\/ initial JS/)
})

it('rejects a route returning HTTP 503 with a recognized module entry', () => {
  const result = runBudgets({ status: 503 })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('/notes: HTTP 503')
})

it('fails the CSS budget for a single-quoted stylesheet link', () => {
  const result = runBudgets({ stylesheet: true })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain('FAIL / CSS')
})

it('fails the CSS budget for an unquoted stylesheet link', () => {
  expectRefusal(runBudgets({ stylesheet: true, hrefQuote: '' }), 'FAIL / CSS')
})

it.each([
  ['double', '"', "theme's.css"],
  ['single', "'", 'theme"s.css'],
])(
  'checks a %s-quoted stylesheet link with the other quote in its filename',
  (_style, hrefQuote, stylesheetFile) => {
    const failure =
      process.platform === 'win32' && stylesheetFile.includes('"')
        ? 'the served HTML does not match this build'
        : 'FAIL / CSS'
    expectRefusal(runBudgets({ stylesheet: true, hrefQuote, stylesheetFile }), failure)
  },
)

it.each([Number.NaN, -1])('rejects a gzip byte count of %s', (gzip) => {
  const result = runBudgets({ gzip })
  expect(result.status, result.output).toBe(1)
  expect(result.output).toContain(`FAIL / initial JS: measurement is not a number of bytes (${gzip})`)
})

it.each([-1, 0.5])('rejects an invalid gzip byte count of %s alongside a valid chunk', (gzip) => {
  expectRefusal(
    runBudgets({ gzip, extraChunk: true }),
    `FAIL / initial JS: measurement is not a number of bytes (${gzip})`,
  )
})

const invalidAssets: [string, string, (dir: string, assets: string) => void][] = [
  [
    'an entry chunk linked to a file outside the build',
    'entry.js: expected a regular asset',
    (dir, assets) => {
      const target = join(dir, 'outside.js')
      writeFileSync(target, 'export const loaded = true')
      rmSync(join(assets, 'entry.js'))
      symlinkSync(target, join(assets, 'entry.js'), 'file')
    },
  ],
  [
    'the assets directory linked outside the build',
    'dist/client/assets must be a real directory',
    (dir, assets) => {
      const target = join(dir, 'outside-assets')
      renameSync(assets, target)
      symlinkSync(target, assets, 'junction')
    },
  ],
  [
    'a static import that escapes the assets directory',
    '../../../outside.js: expected a regular asset',
    (dir, assets) => {
      writeFileSync(join(dir, 'outside.js'), 'export const loaded = true')
      writeFileSync(join(assets, 'entry.js'), 'import "../../../outside.js"')
    },
  ],
  [
    'invalid UTF-8 inside an entry chunk comment',
    'entry.js: invalid UTF-8',
    (_dir, assets) => {
      writeFileSync(join(assets, 'entry.js'), Buffer.from([0x2f, 0x2a, 0xff, 0x2a, 0x2f]))
    },
  ],
]

it.each(invalidAssets)('rejects %s', (_name, diagnostic, prepareAssets) => {
  expectRefusal(runBudgets({ prepareAssets }), diagnostic)
})

it('rejects invalid UTF-8 in the served HTML', () => {
  expectRefusal(runBudgets({ invalidHtml: true }), '/: invalid UTF-8')
})

const preloadRoute = '<link rel="modulepreload" href="/assets/route.js">'
const stylesheet = '<link rel="stylesheet" href="/assets/style.css">'

function runBaseBudget({
  html = entry,
  files = {},
  missingBuild = false,
}: {
  html?: string
  files?: Record<string, string | null>
  missingBuild?: boolean
}) {
  return runBudgets({
    html,
    gzip: 'from-file',
    prepareAssets: (_dir, assets) => {
      if (missingBuild) rmSync(assets, { recursive: true })
      for (const [file, gzip] of Object.entries(files)) {
        if (gzip === null) rmSync(join(assets, file))
        else writeFileSync(join(assets, file), `// gzip=${gzip}\n`)
      }
    },
  })
}

it.each(['', "'"])('counts module scripts and modulepreloads with attribute delimiter %j', (quote) => {
  const html =
    entry +
    `<script type=${quote}module${quote} src=${quote}/assets/extra.js${quote}></script>` +
    `<link rel=${quote}modulepreload${quote} href=${quote}/assets/route.js${quote}>`
  const result = runBaseBudget({ html, files: { 'extra.js': '0', 'route.js': '5121' } })
  expectRefusal(result, 'FAIL / route JS')
  expect(result.output).toMatch(/\/ initial JS[^\n]+\(3 files\)/)
})

it.each([
  [
    'stylesheet with an unquoted missing asset',
    '<link rel=stylesheet href=/assets/missing.css>',
    'missing.css',
  ],
  [
    'stylesheet outside the build',
    `<link rel='stylesheet' href='/elsewhere/style.css'>`,
    '/elsewhere/style.css',
  ],
  [
    'stylesheet with an attribute after a slash and a missing asset',
    '<link/rel=stylesheet href=/assets/missing.css>',
    'missing.css',
  ],
  [
    'stylesheet with an unquoted asset name containing an apostrophe',
    "<link rel=stylesheet href=/assets/theme's.css>",
    "theme's.css",
  ],
  [
    'stylesheet after a comment opener in a script string',
    `<script>const text = '<!--'</script><link/rel=stylesheet href=/assets/missing.css>`,
    'missing.css',
  ],
  ['stylesheet without an href', `<link rel='stylesheet'>`, 'stylesheet reference'],
  [
    'modulepreload with a single-quoted missing asset',
    `<link rel='modulepreload' href='/assets/missing.js'>`,
    'missing.js',
  ],
  [
    'module script with an unquoted missing asset',
    '<script type=module src=/assets/missing.js></script>',
    'missing.js',
  ],
  [
    'script outside the build',
    '<script src=https://example.invalid/extra.js></script>',
    'https://example.invalid/extra.js',
  ],
])('rejects a %s beside a valid module entry', (_name, tag, diagnostic) => {
  expectRefusal(runBudgets({ html: entry + tag }), diagnostic)
})

it('ignores new references inside an HTML comment beside a valid module entry', () => {
  const result = runBudgets({ html: entry + '<!-- <script src=/assets/missing.js></script> -->' })
  expect(result.status, result.output).toBe(0)
  expect(result.output).toMatch(/ok\s+\/ initial JS/)
})

// These inputs were refused by the budget command at base 0d35eb18.
describe('budget command preserves the base refusals', () => {
  const cases: [string, Parameters<typeof runBaseBudget>[0], string][] = [
    ['missing build', { missingBuild: true }, 'dist/client/assets not found'],
    ['HTML with no module entry', { html: '' }, 'no scripts'],
    [
      'a classic script as the only entry',
      { html: '<script src="/assets/entry.js"></script>' },
      'no scripts',
    ],
    [
      'a single-quoted module script as the only entry',
      { html: "<script type='module' src='/assets/entry.js'></script>" },
      'no scripts',
    ],
    [
      'an unquoted module script as the only entry',
      { html: '<script type=module src=/assets/entry.js></script>' },
      'no scripts',
    ],
    ['an unknown module entry', { files: { 'entry.js': null } }, 'entry.js'],
    ['an unknown linked stylesheet', { html: entry + stylesheet }, 'style.css'],
    ['a missing static import', { files: { 'entry.js': '0\nimport "./absent.js"' } }, 'absent.js'],
    ['a missing lazy chunk', { files: { 'clerk-chunk.js': null } }, 'expected one chunk'],
    ['a duplicate lazy chunk', { files: { 'clerk-second.js': '0' } }, 'expected one chunk'],
    ['an oversized initial chunk', { files: { 'entry.js': '148481' } }, 'FAIL / initial JS'],
    ['oversized route JS', { html: entry + preloadRoute, files: { 'route.js': '5121' } }, 'FAIL / route JS'],
    [
      'oversized preloaded route JS also referenced by a classic script',
      {
        html: `${entry}${preloadRoute}<script src="/assets/route.js"></script>`,
        files: { 'route.js': '5121' },
      },
      'FAIL / route JS',
    ],
    [
      'oversized preloaded route JS also referenced by an unquoted module script',
      {
        html: `${entry}${preloadRoute}<script type=module src=/assets/route.js></script>`,
        files: { 'route.js': '5121' },
      },
      'FAIL / route JS',
    ],
    ['an oversized stylesheet', { html: entry + stylesheet, files: { 'style.css': '8193' } }, 'FAIL / CSS'],
    [
      'an oversized stylesheet with an apostrophe in the filename',
      {
        html: `${entry}<link rel="stylesheet" href="/assets/theme's.css">`,
        files: { "theme's.css": '8193' },
      },
      'FAIL / CSS',
    ],
    [
      'an oversized stylesheet in legacy markup',
      {
        html: `${entry}<link:legacy data-rel="stylesheet" data-href="/assets/style.css">`,
        files: { 'style.css': '8193' },
      },
      'FAIL / CSS',
    ],
    [
      'an oversized module script in legacy markup',
      {
        html: `${entry}<script:legacy data-type="module" data-src="/assets/extra.js"></script:legacy>`,
        files: { 'extra.js': '148481' },
      },
      'FAIL / initial JS',
    ],
    [
      'an oversized modulepreload in legacy markup',
      {
        html: `${entry}<link:legacy data-rel="modulepreload" data-href="/assets/route.js">`,
        files: { 'route.js': '5121' },
      },
      'FAIL / route JS',
    ],
    [
      'an oversized legacy stylesheet inside an HTML comment',
      {
        html: `${entry}<!-- <link rel="stylesheet" href="/assets/style.css"> -->`,
        files: { 'style.css': '8193' },
      },
      'FAIL / CSS',
    ],
    ['an oversized Clerk chunk', { files: { 'clerk-chunk.js': '40961' } }, 'FAIL lazy clerk'],
    [
      'an oversized lazy chunk also referenced by an unquoted module script',
      {
        html: `${entry}<script type=module src=/assets/clerk-chunk.js></script>`,
        files: { 'clerk-chunk.js': '40961' },
      },
      'FAIL lazy clerk',
    ],
    ['an oversized toaster chunk', { files: { 'toaster-chunk.js': '12289' } }, 'FAIL lazy toaster'],
    ['an oversized note form chunk', { files: { 'field-error-chunk.js': '43009' } }, 'FAIL lazy noteForms'],
    ['a NaN gzip measurement', { files: { 'entry.js': 'NaN' } }, 'FAIL / initial JS'],
    ['an infinite gzip measurement', { files: { 'entry.js': 'Infinity' } }, 'FAIL / initial JS'],
  ]
  it.each(cases)('still rejects %s', (_name, input, diagnostic) => {
    expectRefusal(runBaseBudget(input), diagnostic)
  })
})
