// The install scripts of installed packages, read as text and scanned with the suspicious-code rules (#874, part of
// #838). npm runs `preinstall`, `install`, `postinstall` and `prepare` when a package is installed, so they are code
// that runs on a developer's machine before anyone reads it. Nothing here runs a script or imports a package. An allow
// comment in a dependency clears nothing: the person decides per package and version (`--allow <name>@<version>`),
// and that counts only for a package in the place its manifest names (install-walk.ts).
import { lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import { binOnPath, declaredNames } from './install-bins.ts'
import { declaredCommands } from './install-command-trust.ts'
import { analyse, type Step } from './install-targets.ts'
import {
  agrees,
  binTarget,
  type Manifest,
  packageDirs,
  printable,
  readManifest,
  shippedConfig,
} from './install-walk.ts'
import { scanText } from './scan.ts'

/** The lifecycle scripts a package manager runs on install. */
export const INSTALL_SCRIPTS = [
  'preinstall',
  'install',
  'postinstall',
  'prepare',
  'preprepare',
  'postprepare',
]

export interface InstallFinding {
  /** `name@version` as the manifest says, with control characters escaped. */
  pkg: string
  /** The lifecycle script, then `>` and each script of the package it handed off to. */
  script: string
  /** Set when the hit is in a file the script runs, as `path` or `path:line`. */
  file?: string
  rule: string
  message: string
}

export interface InstallScan {
  packages: number
  scripts: number
  findings: InstallFinding[]
  /** What `--allow` let through: the package, the script and how many findings it cleared. */
  allowed: { label: string; findings: number }[]
}

const MAX_FILE = 2 * 1024 * 1024
export const MAX_FILES_PER_SCRIPT = 20
const MAX_DEPTH = 6
const ENTRY_FILES = ['index.js', 'index.cjs', 'index.mjs', 'index.ts']
const EXTENSIONS = ['.js', '.cjs', '.mjs', '.ts', '.sh']

interface Context {
  dir: string
  manifest: Manifest
  pkg: string
  modules: string
  declared: ReadonlySet<string>
  lookupUnproven?: boolean
  /** Why a package manager config file the package ships, or one above it, stops the scan (install-walk.ts). */
  config?: string
}

interface State {
  findings: InstallFinding[]
  files: Set<string>
  words: Set<string>
  /** Whether each visited script was reached without a proven command lookup. */
  scripts: Map<string, boolean>
  tooMany: boolean
}

const finding = (
  ctx: Context,
  st: State,
  label: string,
  rule: string,
  message: string,
  file?: string,
): void => {
  st.findings.push({ pkg: ctx.pkg, script: printable(label), file: file && printable(file), rule, message })
}

const unread = (ctx: Context, st: State, label: string, why: string, file?: string) =>
  finding(ctx, st, label, 'scripts-not-read', why, file)

const within = (root: string, path: string): boolean => {
  try {
    return !relative(realpathSync(root), realpathSync(path)).startsWith('..')
  } catch {
    return false
  }
}

const lstatOrNothing = (path: string): Stats | undefined => {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

/** The file a word names inside the package: the word, or with an extension, or a folder's main or index file. */
function locate(ctx: Context, word: string): { path: string; stat: Stats | undefined } {
  const root = resolve(ctx.dir)
  const base = resolve(root, word)
  const exact = lstatOrNothing(base)
  if (exact && !exact.isDirectory()) return { path: base, stat: exact }
  for (const ext of EXTENSIONS) {
    const stat = lstatOrNothing(base + ext)
    if (stat && !stat.isDirectory()) return { path: base + ext, stat }
  }
  if (!exact) return { path: base, stat: undefined }
  const entries = base === root && ctx.manifest.main ? [ctx.manifest.main, ...ENTRY_FILES] : ENTRY_FILES
  for (const entry of entries) {
    const path = resolve(base, entry)
    const stat = lstatOrNothing(path)
    if (stat && !stat.isDirectory()) return { path, stat }
  }
  return { path: base, stat: exact }
}

function readFile(ctx: Context, st: State, label: string, word: string): void {
  if (st.words.has(word)) return
  st.words.add(word)
  const root = resolve(ctx.dir)
  const { path, stat } = locate(ctx, word)
  if (!stat) return
  const rel = relative(root, path).split(sep).join('/')
  // A link in the file or in a folder on the way (`scripts` pointing out of the package) both end up outside.
  const outside = rel.startsWith('..') || stat.isSymbolicLink() || !within(root, path)
  if (outside)
    return unread(
      ctx,
      st,
      label,
      'a file the script runs is a link or outside the package, so it was not read',
      word,
    )
  if (stat.isDirectory())
    return unread(ctx, st, label, 'a folder the script runs has no index file the scan can resolve', rel)
  if (st.files.has(rel)) return
  if (st.files.size >= MAX_FILES_PER_SCRIPT) {
    if (!st.tooMany)
      unread(
        ctx,
        st,
        label,
        `the script runs more than ${MAX_FILES_PER_SCRIPT} files, so the rest were not read`,
      )
    st.tooMany = true
    return
  }
  st.files.add(rel)
  if (stat.size > MAX_FILE)
    return unread(ctx, st, label, 'a file the script runs is over 2 MB, so it was not read', rel)
  for (const f of scanText(rel, readFileSync(path).toString('latin1')))
    finding(ctx, st, label, f.rule, f.message, `${rel}:${f.line}`)
}

function runBin(
  ctx: Context,
  st: State,
  label: string,
  word: string,
  fetches: boolean,
  canTrust: boolean,
): void {
  // Only a literal command with a verified installed owner can use the declared-bin exception.
  const onPath =
    !fetches || canTrust
      ? binOnPath(ctx.modules, ctx.dir, word, canTrust ? ctx.declared : undefined)
      : undefined
  if (fetches && onPath?.kind !== 'declared')
    return unread(
      ctx,
      st,
      label,
      'the script fetches and runs a package by name, which the scan cannot read',
      word,
    )
  const own = binTarget(ctx.manifest, word)
  if (own && 'file' in own) readFile(ctx, st, label, own.file)
  else if (own)
    unread(
      ctx,
      st,
      label,
      'the script runs a bin from the folder directories.bin names, which the scan does not read',
      word,
    )
  if (onPath?.kind === 'own') readFile(ctx, st, label, onPath.file)
  if (onPath?.kind === 'other')
    unread(
      ctx,
      st,
      label,
      'the script runs a bin of another installed package, or a .bin entry the package ships, which the scan does not read',
      word,
    )
  else if (/[\\/]/.test(word)) readFile(ctx, st, label, word)
}

function followScript(ctx: Context, st: State, label: string, name: string, depth: number): void {
  const seen = st.scripts.get(name)
  if (seen !== undefined && (seen || !ctx.lookupUnproven)) return
  st.scripts.set(name, ctx.lookupUnproven === true)
  const text = ctx.manifest.scripts[name]
  if (typeof text !== 'string')
    return unread(
      ctx,
      st,
      label,
      'the script names a script the package does not have (or one that is not text)',
      name,
    )
  walk(ctx, st, label, text, depth + 1)
  for (const hook of [`pre${name}`, `post${name}`]) {
    const hooked = ctx.manifest.scripts[hook]
    if (typeof hooked === 'string') followScript(ctx, st, label, hook, depth + 1)
  }
}

function handle(
  ctx: Context,
  st: State,
  label: string,
  step: Step,
  depth: number,
  bins: ReadonlySet<string> | undefined,
): void {
  if (step.kind === 'unread') return unread(ctx, st, label, `the script ${step.why}`)
  if (step.kind === 'file') return readFile(ctx, st, label, step.word)
  if (step.kind === 'bin')
    return runBin(ctx, st, label, step.word, step.fetches === true, bins?.has(step.word) === true)
  const has = typeof ctx.manifest.scripts[step.name] === 'string'
  if (has || !step.fallback) return followScript(ctx, st, `${label}>${step.name}`, step.name, depth)
  if (step.fallback === 'bin') return runBin(ctx, st, label, step.name, false, false)
  readFile(ctx, st, label, step.name)
}

/** One script's own text, then every file, script and bin it leads to (a bounded, cycle-safe walk). */
function walk(ctx: Context, st: State, label: string, text: string, depth: number): void {
  if (depth > MAX_DEPTH)
    return unread(ctx, st, label, 'the script hands off to scripts nested too deep to follow')
  // The label has no code extension, so the text is read as unknown-language: every rule but the loose ones.
  for (const f of scanText(`${ctx.pkg}#${label}`, text)) finding(ctx, st, label, f.rule, f.message)
  const steps = analyse(text)
  const canTrust = ctx.declared.size > 0 && !ctx.lookupUnproven
  const bins = canTrust && !steps.some((step) => step.kind === 'unread') ? declaredCommands(text) : undefined
  const scriptContext = canTrust && !bins ? { ...ctx, lookupUnproven: true } : ctx
  for (const step of steps) handle(scriptContext, st, label, step, depth, bins)
}

function scanLifecycle(ctx: Context, script: string, text: string): InstallFinding[] {
  const st: State = {
    findings: [],
    files: new Set(),
    words: new Set(),
    scripts: new Map([[script, false]]),
    tooMany: false,
  }
  if (ctx.config) unread(ctx, st, script, ctx.config)
  walk(ctx, st, script, text, 0)
  return st.findings
}

/** Scans every installed package under `<root>/node_modules`; `allowed` holds `name@version` strings left out on purpose. */
export function scanInstallScripts(root: string, allowed: string[] = []): InstallScan {
  const result: InstallScan = { packages: 0, scripts: 0, findings: [], allowed: [] }
  const modules = join(root, 'node_modules')
  const declared = declaredNames(modules)
  const installed: { dir: string; manifest: Manifest }[] = []
  for (const dir of packageDirs(modules)) {
    const manifest = readManifest(dir)
    if (manifest === undefined) continue
    result.packages++
    if (manifest === null) {
      const name = printable(relative(modules, dir).split(sep).pop() ?? 'unknown')
      result.findings.push({
        pkg: `${name}@unknown`,
        script: 'package.json',
        rule: 'scripts-not-read',
        message: 'the manifest cannot be read or parsed, so its install scripts were not read',
      })
      continue
    }
    installed.push({ dir, manifest })
  }
  for (const { dir, manifest } of installed) {
    const raw = `${manifest.name}@${manifest.version}`
    const ctx: Context = {
      dir,
      manifest,
      pkg: printable(raw),
      modules,
      declared,
      config: shippedConfig(dir, modules),
    }
    for (const script of INSTALL_SCRIPTS) {
      const text = manifest.scripts[script]
      if (typeof text !== 'string') continue
      result.scripts++
      const found = scanLifecycle(ctx, script, text)
      if (!found.length) continue
      if (!allowed.includes(raw)) result.findings.push(...found)
      else if (agrees(modules, dir, manifest))
        result.allowed.push({ label: `${ctx.pkg} ${script}`, findings: found.length })
      else {
        result.findings.push(...found, {
          pkg: ctx.pkg,
          script,
          rule: 'allow-not-applied',
          message: 'the folder is not where the name and version it claims belong, so --allow did not apply',
        })
      }
    }
  }
  return result
}
