// `pnpm check:install-scripts`: reads the install scripts (`preinstall`, `install`, `postinstall`, `prepare`) of every
// installed package, and the files they run, as text, and fails on what `pnpm check:suspicious` fails on: code that
// builds or runs code at run time, a decoder next to something that runs it, a download piped into a shell, a long
// blob. It never runs a script. It prints `name@version script` and the rule, never the text. An allow comment inside
// a dependency clears nothing; a real use is accepted by name and exact version, in the script line where a reviewer
// sees it:
//   pnpm check:install-scripts [folder] [--allow <name>@<version>]...
// What it cannot see: docs/decisions/874-1.md in the kit.
import { scanInstallScripts } from './suspicious/install-scripts.ts'

const args = process.argv.slice(2)
const allowed: string[] = []
const roots: string[] = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? ''
  if (arg === '--allow') allowed.push(args[++i] ?? '')
  else roots.push(arg)
}
// `name@version`, with a scope's own `@` allowed first: the version is mandatory so a later release is read again.
if (
  allowed.some((a) => !/^@?[^@\s]+@[^@\s]+$/.test(a)) ||
  roots.length > 1 ||
  roots.some((r) => r.startsWith('--'))
) {
  console.error('Usage: pnpm check:install-scripts [folder] [--allow <name>@<version>]...')
  process.exit(2)
}

const { packages, scripts, findings, allowed: cleared } = scanInstallScripts(roots[0] ?? '.', allowed)
for (const s of cleared) console.log(`allowed ${s.label} (${s.findings} finding(s) let through)`)
for (const f of findings)
  console.error(`${f.pkg} ${f.script}${f.file ? ` ${f.file}` : ''}: ${f.rule}: ${f.message}`)
if (findings.length) {
  console.error(
    `\n${findings.length} suspicious install-script finding(s). Replace the package, or pin one you reviewed with ` +
      '`--allow <name>@<version>` in the check:install-scripts script and link the security review in the pull request. ' +
      'Never run the script to find out what it does.',
  )
  process.exit(1)
}
console.log(
  packages === 0
    ? 'Install-script check OK: no node_modules to scan (run pnpm install first).'
    : `Install-script check OK: ${packages} packages, ${scripts} install scripts scanned, ${cleared.length} allowed by name and version.`,
)
