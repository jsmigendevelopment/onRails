import { describe, expect, it } from 'vitest'

import { blankZone, freshWorld, run, withAddons } from './fakes'
import { ASK_MARK } from './production-gate'

const NOTIFY = '.claude/hooks/notify.mjs'
const PUSH = '.agents/skills/secrets/scripts/push-secrets.mjs'
const PROD_VALUE = 'sk_live_PRODUCTION-value-9f8e7d'
const ZONE_VALUE = 'zone-token-VALUE-1a2b3c'

/** An app with add-ons and a domain, a production key present and the kit's notify hook. */
const app = (): Record<string, string> => ({
  'wrangler.jsonc': withAddons,
  [PUSH]: '',
  [NOTIFY]: '',
  '.env.production.local': `CLERK_SECRET_KEY=${PROD_VALUE}\n`,
})

/** A call that creates or changes production. The owner ask names those, so it is left out. */
const productionWrite = (c: string) =>
  !c.includes(NOTIFY) &&
  (/create \S*production|--env production|production-ok/.test(c) ||
    (c.startsWith(`node ${PUSH}`) && !c.endsWith('--env test')))

describe('unattended setup touches only the test environment (#2420)', () => {
  it('AC-1: with the production database missing and a production key present, it creates zero production resources, also on retry, and files one owner ask', async () => {
    const world = {
      ...freshWorld(),
      databases: [{ name: 'app-test', uuid: 'uuid-t' }],
      zone: blankZone(),
    }
    const files = app()
    const env = { CLOUDFLARE_ZONE_TOKEN: 'set' }
    const first = await run(world, files, { ci: 'actions' }, env)
    const retry = await run(world, files, { ci: 'actions' }, env)

    for (const attempt of [first, retry]) {
      expect(attempt.code).toBe(0)
      expect(attempt.calls.filter(productionWrite)).toEqual([])
      expect(attempt.calls).toContain(`node ${PUSH} --wrangler --env test`)
      expect(attempt.writes, 'no zone setting on the production domain').toEqual([])
      expect(attempt.output()).toContain('held    D1 database app-production')
    }
    expect(world.databases.map((d) => d.name)).toEqual(['app-test'])
    expect(world.buckets).toEqual([])
    expect(world.queues).toEqual([])
    expect(world.deployed).toEqual(['app-test'])

    const asks = [...first.calls, ...retry.calls].filter((c) => c.includes(NOTIFY))
    expect(asks).toHaveLength(1)
    expect(asks[0]).toContain('--level blocker --always-stop')
    for (const held of [
      'D1 database app-production',
      'R2 bucket app-files-production',
      'queue app-jobs-production',
    ])
      expect(asks[0]).toContain(held)
    expect(retry.output()).toContain('already filed')
    expect(files[ASK_MARK]).toBeDefined()
  })

  it('files the ask again only when what it holds changes, and never pings in a dry run', async () => {
    const world = freshWorld()
    const files = app()
    const dry = await run(world, files, { dryRun: true })
    expect(dry.calls.some((c) => c.includes(NOTIFY))).toBe(false)
    expect(dry.output()).toContain('would create D1 database app-production (production)')
    expect(dry.output()).toContain('--production-ok')

    await run(world, files)
    files['wrangler.jsonc'] = files['wrangler.jsonc']!.replace('app-files-production', 'app-media-production')
    const changed = await run(world, files)
    expect(changed.calls.filter((c) => c.includes(NOTIFY))).toHaveLength(1)
  })

  it('prints the ask for the agent when the kit’s notify hook is missing', async () => {
    const files = app()
    delete files[NOTIFY]
    const { calls, output } = await run(freshWorld(), files)
    expect(calls.some((c) => c.includes(NOTIFY))).toBe(false)
    expect(output()).toContain('Owner ask: Production setup needs your go-ahead')
    expect(output()).toContain('give the person this ask yourself')
  })

  it('with the person’s yes (--production-ok), creates production and files no ask', async () => {
    const world = freshWorld()
    const { calls } = await run(world, app(), { productionOk: true })
    expect(calls).toContain('wrangler d1 create app-production')
    expect(calls).toContain(`node ${PUSH} --wrangler`)
    expect(calls.some((c) => c.includes(NOTIFY))).toBe(false)
  })

  it('AC-2: setup output and logs name secrets, never their values', async () => {
    const world = { ...freshWorld(), zone: blankZone() }
    const env = { CLOUDFLARE_ZONE_TOKEN: ZONE_VALUE }
    const { calls, output, stdin } = await run(world, app(), { ci: 'actions', protect: 'password' }, env)
    const everything = [output(), ...calls].join('\n')
    expect(output()).toContain('CLERK_SECRET_KEY')
    expect(output()).toContain('SITE_PASSWORD')
    for (const value of [PROD_VALUE, ZONE_VALUE, 'Zx81_random-SECRET-value-0123456'])
      expect(everything).not.toContain(value)
    // The password went to the test Worker on stdin only, never into a log line.
    expect(stdin).toContain('Zx81_random-SECRET-value-0123456')
  })
})
