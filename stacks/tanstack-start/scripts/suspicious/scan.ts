// Scans one file's text for the suspicious-code rules (rules.ts). Every pattern runs over the whole text, not line by
// line, so `eval` and its `(` on two lines still match. A finding is cleared only by an allow comment on its line or
// the line above that names its rule and links the security review:
//   // suspicious-code-allow dynamic-exec: <reason> https://github.com/<owner>/<repo>/pull/<n>
import type { Lang } from './rules.ts'
import {
  BASE64_LINE_MIN,
  BASE64_MIN,
  BLOBS,
  DECODERS,
  DYNAMIC,
  execAliasPatterns,
  OBFUSCATOR_NAMES,
  OBFUSCATOR_NAMES_MIN,
  type Pattern,
  type RuleId,
  RULES,
  SINKS,
} from './rules.ts'
import { REQUIRE } from './rules-require.ts'
import { SHELL_RUBY_PERL } from './rules-shell.ts'

export interface Finding {
  file: string
  line: number
  rule: RuleId
  message: string
  /** The review link of the allow comment that cleared it. */
  allowedBy?: string
}

/** How far a decoder may be from a sink, in lines, and still count as one chain. */
export const CHAIN_LINES = 12

const ALLOW =
  /suspicious-code-allow\s+(dynamic-exec|decode-then-run|encoded-blob):\s*\S[^\n]*?(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+\S*)/g

const EXTENSIONS: Record<string, Lang> = {
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'js',
  ts: 'js',
  mts: 'js',
  cts: 'js',
  tsx: 'js',
  es: 'js',
  es6: 'js',
  html: 'js',
  htm: 'js',
  vue: 'js',
  svelte: 'js',
  astro: 'js',
  svg: 'js',
  php: 'php',
  php3: 'php',
  php4: 'php',
  php5: 'php',
  php7: 'php',
  php8: 'php',
  pht: 'php',
  phtml: 'php',
  phar: 'php',
  inc: 'php',
  py: 'py',
  pyw: 'py',
  // A `.pth` file in site-packages runs any line that starts with `import`.
  pth: 'py',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  rb: 'rb',
  rake: 'rb',
  gemspec: 'rb',
  ru: 'rb',
  pl: 'pl',
  pm: 'pl',
  plx: 'pl',
}

// The interpreter a `#!` line names, for a file with no extension that says what it is (`bin/tool`).
const SHEBANGS: [RegExp, Lang][] = [
  [/\b(?:node|nodejs|bun|deno|tsx|ts-node)\b/, 'js'],
  [/\bpython[\d.]*\b|\bpypy\d*\b/, 'py'],
  [/\bphp[\d.]*\b/, 'php'],
  [/\bruby[\d.]*\b/, 'rb'],
  [/\bperl[\d.]*\b/, 'pl'],
  [/\b(?:ba|z|da|k|a)?sh\b/, 'sh'],
]

/** The language a file's extension says, else its `#!` line, a `.husky` hook being shell. A `.husky` hook is shell. Unknown: `undefined`. */
export function langOf(file: string, text: string): Lang | undefined {
  const byName = EXTENSIONS[file.split('.').pop()?.toLowerCase() ?? '']
  if (byName) return byName
  if (/(?:^|\/)\.husky\//.test(file)) return 'sh'
  const first = /^#![^\n]*/.exec(text)?.[0]
  return first ? SHEBANGS.find(([re]) => re.test(first))?.[1] : undefined
}

interface Hit {
  index: number
  rule: RuleId
  message: string
}

function hits(text: string, patterns: Pattern[], lang: Lang | undefined): Hit[] {
  const found: Hit[] = []
  const looksUnknown = !lang || lang === 'rb' || lang === 'pl'
  for (const { rule, message, re, langs, known } of patterns) {
    // A file of unknown language (a `.json`, a `.coffee`: it may be anything), or in Ruby or Perl (which have rules of their own besides, #882), gets
    // every pattern but the loose ones marked `known`; a file in another language gets the ones that name it.
    if (langs && !(lang && langs.includes(lang)) && (known || !looksUnknown)) continue
    if (typeof re === 'function') {
      for (const index of re(text)) found.push({ index, rule, message })
      continue
    }
    // A match can start on punctuation or a blank before its name (`.` then a new line, then `execSync`): the line is the name's.
    for (const m of text.matchAll(re))
      found.push({ index: m.index + Math.max(0, m[0].search(/[A-Za-z_$]/)), rule, message })
  }
  return found
}

/** A hit's line is the line its match starts on. */
function lineIndex(text: string): (offset: number) => number {
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return (offset) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if ((starts[mid] ?? 0) <= offset) low = mid
      else high = mid - 1
    }
    return low + 1
  }
}

/** Base64-looking runs, joined across lines that follow one another: a blob split into short strings is one blob. */
function base64Hits(text: string, lineOf: (offset: number) => number): Hit[] {
  const perLine = new Map<number, { index: number; length: number }>()
  for (const m of text.matchAll(new RegExp(`[A-Za-z0-9+/_-]{${BASE64_LINE_MIN},}={0,2}`, 'g'))) {
    // Base64 of real data mixes lower case, upper case and digits; a long lower-case URL or path does not. Hex
    // (a hash list, a hex-encoded payload split over lines) has digits and a to f.
    const base64 = [/[a-z]/, /[A-Z]/, /\d/].every((c) => c.test(m[0]))
    if (!base64 && !(/^[0-9a-f]+$/i.test(m[0]) && /\d/.test(m[0]) && /[a-f]/i.test(m[0]))) continue
    const line = lineOf(m.index)
    const seen = perLine.get(line)
    perLine.set(line, { index: seen?.index ?? m.index, length: (seen?.length ?? 0) + m[0].length })
  }
  const found: Hit[] = []
  let group: { index: number; length: number; last: number } | undefined
  const close = () => {
    if (group && group.length >= BASE64_MIN) {
      found.push({
        index: group.index,
        rule: 'encoded-blob',
        message: `base64 or hex text of ${group.length} characters or more`,
      })
    }
  }
  for (const [line, run] of [...perLine].sort((a, b) => a[0] - b[0])) {
    if (group && line === group.last + 1) {
      group.length += run.length
      group.last = line
    } else {
      close()
      group = { index: run.index, length: run.length, last: line }
    }
  }
  close()
  return found
}

function obfuscatorHit(text: string): Hit[] {
  const names = [...text.matchAll(OBFUSCATOR_NAMES)]
  const first = names[0]
  if (!first || names.length < OBFUSCATOR_NAMES_MIN) return []
  return [
    {
      index: first.index,
      rule: 'encoded-blob',
      message: `${names.length} names an obfuscator writes (_0x1a2b, $O0O0O0)`,
    },
  ]
}

/** What may stand in front of an allow comment on a line of its own: the comment's opener. */
const ALONE = /^\s*(?:\/\/+|\/\*+|\*+|#+|<!--|--|;+)?\s*$/

/** Review links by line: an allow comment covers its own line, and the next one too when it is on a line by itself. */
function allowances(text: string, lineOf: (offset: number) => number): Map<string, string> {
  const allowed = new Map<string, string>()
  for (const m of text.matchAll(ALLOW)) {
    const line = lineOf(m.index)
    const before = text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index)
    for (const covered of ALONE.test(before) ? [line, line + 1] : [line])
      allowed.set(`${covered}:${m[1]}`, m[2] ?? '')
  }
  return allowed
}

/** Every finding in one file, in line order, each marked `allowedBy` when an allow comment clears it. */
export function scanText(file: string, text: string): Finding[] {
  // A file with no known extension or `#!` line that holds `<?php` is PHP.
  const lang = langOf(file, text) ?? (/<\?(?:php|=)/i.test(text) ? 'php' : undefined)
  const lineOf = lineIndex(text)
  const dynamic = hits(text, [...DYNAMIC, ...REQUIRE, ...SHELL_RUBY_PERL, ...execAliasPatterns(text)], lang)
  const sinkLines = [
    ...dynamic,
    ...SINKS.flatMap((re) => [...text.matchAll(re)].map((m) => ({ index: m.index }))),
  ].map((h) => lineOf(h.index))
  const chains = DECODERS.flatMap((re) => [...text.matchAll(re)])
    .filter((m) => sinkLines.some((sink) => Math.abs(sink - lineOf(m.index)) <= CHAIN_LINES))
    .map((m): Hit => ({ index: m.index, rule: 'decode-then-run', message: RULES['decode-then-run'] }))
  const all = [
    ...dynamic,
    ...chains,
    ...hits(text, BLOBS, lang),
    ...base64Hits(text, lineOf),
    ...obfuscatorHit(text),
  ]
  const allowed = allowances(text, lineOf)
  const seen = new Set<string>()
  const findings: Finding[] = []
  for (const hit of all) {
    const line = lineOf(hit.index)
    const key = `${line}:${hit.rule}:${hit.message}`
    if (seen.has(key)) continue
    seen.add(key)
    findings.push({
      file,
      line,
      rule: hit.rule,
      message: hit.message,
      allowedBy: allowed.get(`${line}:${hit.rule}`),
    })
  }
  return findings.sort((a, b) => a.line - b.line)
}
