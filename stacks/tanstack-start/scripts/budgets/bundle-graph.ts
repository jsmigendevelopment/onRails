// Pure helpers for the bundle budget check: read the built client output, follow static imports
// between chunks, and sum compressed sizes. No Vite or Rollup dependency: it works on
// `dist/client` exactly as it ships. Used by `check-budgets.ts` (`pnpm check:budgets`).
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

import { isBytes } from './budget-verdict.ts'

/** Static imports between built chunks (`import "./a.js"`, `import { x } from "./b.js"`). */
const STATIC_IMPORT = /\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g

/** Chunk file names (relative to the assets folder; all chunks share one folder) in `source`. */
function collect(pattern: RegExp, source: string): string[] {
  const out = new Set<string>()
  for (const match of source.matchAll(pattern)) {
    const spec = match[1]
    if (spec) out.add(spec.replace(/^\.\//, ''))
  }
  return [...out]
}

export function staticImports(source: string): string[] {
  return collect(STATIC_IMPORT, source)
}

function readTag(html: string, start: number) {
  const attributes = new Map<string, string | undefined>()
  // Slashes before attributes are recovered as separators. Inside unquoted values they are data.
  const attribute =
    /[\t\n\f\r /]*(?:(>)|((?:=|[^\t\n\f\r />=])[^\t\n\f\r />=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\t\n\f\r >]*)))?)/gy
  attribute.lastIndex = start
  for (let match = attribute.exec(html); match; match = attribute.exec(html)) {
    const [, end, rawName, doubleQuoted, singleQuoted, unquoted] = match
    if (end) return { end: attribute.lastIndex, attributes }
    const name = rawName?.toLowerCase()
    if (name && !attributes.has(name)) attributes.set(name, doubleQuoted ?? singleQuoted ?? unquoted)
  }
  return null
}

function resolveReference(reference: string | undefined, document: URL, kind: string): string {
  const error = new Error(
    `${document.pathname}: the served HTML does not match this build (unresolved ${kind} reference ${JSON.stringify(reference)}).`,
  )
  const url = reference?.trim() ? URL.parse(reference, document) : null
  if (url?.origin === document.origin && url.pathname.startsWith('/assets/')) {
    try {
      const file = decodeURIComponent(url.pathname.slice('/assets/'.length))
      if (file && !file.includes('/') && !file.includes('\\') && !file.includes('\0')) return file
    } catch (cause) {
      error.cause = cause
    }
  }
  throw error
}

// Count everything the original check read, including nonstandard tags and attributes.
function legacyHtmlAssets(html: string) {
  const modules = new Set<string>()
  const preloads = new Set<string>()
  const css = new Set<string>()
  for (const [element] of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
    const isModule = element.startsWith('<script') && /type="module"/.test(element)
    const isPreload = element.startsWith('<link') && /rel="modulepreload"/.test(element)
    const file = /(?:src|href)="\/assets\/([^"]+\.js)"/.exec(element)?.[1]
    if (file && isModule) modules.add(file)
    if (file && isPreload) preloads.add(file)
  }
  for (const [element] of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)) {
    const file = /href="\/assets\/([^"]+\.css)"/.exec(element)?.[1]
    if (file) css.add(file)
  }
  return { modules, preloads, css }
}

function* assetTags(html: string) {
  // Consume comments and entire start tags so their contents aren't mistaken for new references.
  const token = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(\/?[a-z][^\t\n\f\r />]*)/gi
  for (let match = token.exec(html); match; match = token.exec(html)) {
    const name = match[1]?.toLowerCase()
    if (!name) continue
    const tag = readTag(html, token.lastIndex)
    if (!tag) break
    token.lastIndex = tag.end
    if (/^(?:script|style|title|textarea|iframe|xmp|noembed|noframes)$/.test(name)) {
      // A comment opener in a script string or raw text doesn't consume the following markup.
      const endTag = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi')
      endTag.lastIndex = token.lastIndex
      token.lastIndex = endTag.exec(html)?.index ?? html.length
    }
    if (name === 'script' || name === 'link') yield { name, attributes: tag.attributes }
  }
}

/** Reads the page's entry scripts, initial chunks and stylesheets in the built assets folder. */
export function htmlAssets(html: string, document: URL) {
  const { modules, preloads, css } = legacyHtmlAssets(html)
  const legacyScripts = [...modules]
  const legacyRoots = [...new Set([...modules, ...preloads])]
  const classicScripts = new Set<string>()

  for (const { name, attributes } of assetTags(html)) {
    if (name === 'script') {
      if (!attributes.has('src')) continue // Inline scripts have no asset to measure.
      const file = resolveReference(attributes.get('src'), document, 'script')
      const scripts = attributes.get('type')?.trim().toLowerCase() === 'module' ? modules : classicScripts
      scripts.add(file)
    } else {
      const rel =
        attributes
          .get('rel')
          ?.toLowerCase()
          .split(/[\t\n\f\r ]+/) ?? []
      if (rel.includes('stylesheet'))
        css.add(resolveReference(attributes.get('href'), document, 'stylesheet'))
      if (rel.includes('modulepreload'))
        preloads.add(resolveReference(attributes.get('href'), document, 'modulepreload'))
    }
  }
  const scripts = [...new Set([...modules, ...classicScripts])]
  const roots = modules.size || preloads.size ? [...new Set([...scripts, ...preloads])] : []
  return { scripts, roots, css: [...css], legacyScripts, legacyRoots }
}

/** Every chunk reachable from `roots` through static imports only (the roots included). */
export function staticClosure(roots: Iterable<string>, read: (file: string) => string): string[] {
  const seen = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    queue.push(...staticImports(read(file)))
  }
  return [...seen].toSorted()
}

export interface Compressed {
  raw: number
  gzip: number
  brotli: number
}

/** Sizes like a CDN would serve them: gzip -9 and brotli quality 11. */
export function compressedSize(bytes: Uint8Array): Compressed {
  return {
    raw: bytes.byteLength,
    gzip: gzipSync(bytes, { level: 9 }).byteLength,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).byteLength,
  }
}

/** Validate each measurement before adding it so an invalid chunk cannot disappear into a total. */
export function sumSizes(sizes: Iterable<Compressed>, label: string): Compressed {
  const total = { raw: 0, gzip: 0, brotli: 0 }
  for (const s of sizes) {
    for (const kind of ['raw', 'gzip', 'brotli'] as const) {
      const bytes = s[kind]
      if (!isBytes(bytes)) {
        throw new Error(`FAIL ${label}: measurement is not a number of bytes (${String(bytes)}) for ${kind}`)
      }
      total[kind] += bytes
    }
  }
  return total
}

export const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
