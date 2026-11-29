// `pnpm check:suspicious` and `pnpm check:install-scripts` at the repo root: the web app's two scans (the TanStack Start
// pack's, in apps/web/scripts), run over the whole monorepo so the mobile app and the shared packages are read too.
// The scans stay in apps/web so a rule added to the pack reaches here with the pack. A missing scanner fails the check:
// a check that silently skips is no check.
//   node scripts/check-web-scan.mjs check-suspicious [folder] [--exclude <path>]...
//   node scripts/check-web-scan.mjs check-install-scripts [folder] [--allow <name>@<version>]...
// check-install-scripts also takes every `--allow` in apps/web's own `check:install-scripts` script, so the web app's
// reviewed packages are named once; the root script adds the ones only the mobile app brings.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const [name, ...args] = process.argv.slice(2)
if (name !== 'check-suspicious' && name !== 'check-install-scripts') {
  console.error('Usage: node scripts/check-web-scan.mjs check-suspicious|check-install-scripts [args]')
  process.exit(2)
}
const scanner = ['apps', 'web', 'scripts', `${name}.ts`].join('/')
if (!existsSync(join(ROOT, scanner))) {
  console.error(
    `${scanner} is missing: add the web pack at apps/web (README, "Slice 0"), then run this again.`,
  )
  process.exit(1)
}

/** The `--allow <name>@<version>` pairs the web app's own install-script check lists. */
function webAllowed() {
  try {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'apps', 'web', 'package.json'), 'utf8'))
    return [...String(scripts?.['check:install-scripts'] ?? '').matchAll(/--allow (\S+)/g)].flatMap((m) => [
      '--allow',
      m[1],
    ])
  } catch {
    // No readable list means nothing is allowed from it: the scan gets stricter, never looser.
    return []
  }
}

const extra = name === 'check-install-scripts' ? webAllowed() : []
const r = spawnSync(process.execPath, [scanner, ...args, ...extra], { cwd: ROOT, stdio: 'inherit' })
process.exit(r.status ?? 1)
