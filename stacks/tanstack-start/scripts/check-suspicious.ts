// `pnpm check:suspicious`: fails on code that builds or runs code at run time (eval, the Function constructor, a timer or
// shell given a string), on a decoder next to something that runs or writes its output (a decode-then-run chain), and on
// a long encoded or escaped blob. It prints each finding as file:line and the rule, never the text. A real use passes
// with an allow comment on its line or the line above that names the rule and links the security review:
//   // suspicious-code-allow dynamic-exec: <reason> https://github.com/<owner>/<repo>/pull/<n>
// The sizes and what it cannot see: docs/decisions/838-1.md in the kit, and the pr-security skill.
//   pnpm check:suspicious [folder] [--exclude <path>]... [--list-allowed]
import { scanTree } from './suspicious/files.ts'
import { RULES } from './suspicious/rules.ts'

const args = process.argv.slice(2)
const excluded: string[] = []
const roots: string[] = []
let listAllowed = false
for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? ''
  if (arg === '--exclude') excluded.push(args[++i] ?? '')
  else if (arg === '--list-allowed') listAllowed = true
  else roots.push(arg)
}
if (excluded.includes('') || roots.length > 1 || roots.some((r) => r.startsWith('--'))) {
  console.error('Usage: pnpm check:suspicious [folder] [--exclude <path>]... [--list-allowed]')
  process.exit(2)
}

const { scanned, findings } = scanTree(roots[0] ?? '.', excluded)
const failed = findings.filter((f) => !f.allowedBy)
for (const f of findings.filter((f) => listAllowed && f.allowedBy))
  console.log(`allowed ${f.file}:${f.line} ${f.rule}: ${f.allowedBy}`)
for (const f of failed) console.error(`${f.file}:${f.line}: ${f.rule}: ${f.message}`)
if (failed.length) {
  console.error(
    `\n${failed.length} suspicious-code finding(s). Remove the code, or, if a person reviewed it with pr-security, ` +
      'add `suspicious-code-allow <rule>: <reason> <link to the review>` in a comment on that line or the line above. ' +
      `Never run the code to find out what it does. Rules: ${Object.keys(RULES).join(', ')}.`,
  )
  // exitCode, not process.exit(): a slow reader fills the pipe, and exit() would drop the queued findings (#926).
  process.exitCode = 1
} else {
  console.log(
    `Suspicious-code check OK: ${scanned} files scanned, ${findings.length} allowed with a review link.`,
  )
}
