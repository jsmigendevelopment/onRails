// Production is on the always-stop list (#2420). A real run without --production-ok creates and
// changes test resources only; each production write it skips is named here, never with a value,
// and goes into one owner ask. A rerun with the same skips files nothing new.
import type { Deps, Log, Options } from './deps.ts'

/** What the last owner ask held, so a rerun doesn't file it twice. Git-ignored with .wrangler. */
export const ASK_MARK = '.wrangler/production-ask.txt'
const NOTIFY = '.claude/hooks/notify.mjs'
const TITLE = 'Production setup needs your go-ahead'

export interface ProductionGate {
  /** A dry run plans production; a real run changes it only with the person's yes. */
  allowed: boolean
  held: string[]
}

export const productionGate = (options: Options): ProductionGate => ({
  allowed: options.dryRun || options.productionOk === true,
  held: [],
})

/** True when this production write must wait: it is logged and added to the owner ask. */
export function holds(gate: ProductionGate, log: Log, what: string): boolean {
  if (gate.allowed) return false
  gate.held.push(what)
  log(`held    ${what} (production: needs the person's yes, then --production-ok)`)
  return true
}

/** Files one owner ask for everything held: through the kit's notify hook, or printed for the agent. */
export async function fileOwnerAsk(deps: Deps, log: Log, gate: ProductionGate) {
  if (!gate.held.length) return
  const message = [
    `Held until you say yes: ${gate.held.join('; ')}.`,
    'After your yes the agent runs `node scripts/setup-cloudflare.mjs --dry-run`, shows you the plan,',
    'then `node scripts/setup-cloudflare.mjs --production-ok`.',
  ].join(' ')
  log(`\nOwner ask: ${TITLE}. ${message}`)
  if (deps.readText(ASK_MARK) === message)
    return log('This ask is already filed (an earlier run held the same things): nothing new filed.')
  if (deps.exists(NOTIFY)) {
    const sent = await deps.run('node', [
      NOTIFY,
      '--level',
      'blocker',
      '--always-stop',
      '--title',
      TITLE,
      '--message',
      message,
    ])
    if (sent.status !== 0)
      return log('  The ping failed: give the person this ask yourself, then run this again.')
    log('Filed with the kit’s notify hook.')
  } else log('No .claude/hooks/notify.mjs here: give the person this ask yourself.')
  deps.writeText(ASK_MARK, message)
}
