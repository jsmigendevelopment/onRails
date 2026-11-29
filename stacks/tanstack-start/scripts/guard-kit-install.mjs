#!/usr/bin/env node
// package.json's `preinstall` runs this before any install script. A plain `pnpm install` in the kit's own
// copy of this pack (stacks/tanstack-start of the onRails repo) would let lefthook write a git hook into the
// kit repo. So there it stops with one line. Everywhere else (a fresh app, a monorepo's apps/web, a copy
// outside any repo) it prints nothing and exits 0, so no install ever fails because of it.
import { existsSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

/** The folder that holds `.git` (a folder, or a file in a worktree), looking upward from `start`; undefined if none. */
function gitRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return undefined
  }
}

/** True when `dir` is stacks/tanstack-start of a git repo whose root also has the kit's scripts/sync-skills.mjs. */
function isKitCopyOfPack(dir) {
  const root = gitRoot(dir)
  if (!root) return false
  const inRepo = relative(root, dir).split(sep).join('/')
  return inRepo === 'stacks/tanstack-start' && existsSync(join(root, 'scripts', 'sync-skills.mjs'))
}

if (isKitCopyOfPack(process.cwd())) {
  console.error(
    'Stopped before any install script: this pack sits inside the onRails kit repo, and its lefthook install ' +
      'script would write a git hook into that repo. Install in a copy outside the repo, ' +
      'or run `pnpm install --ignore-scripts`.',
  )
  process.exit(1)
}
