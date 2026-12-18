#!/usr/bin/env node
// One-time Cloudflare setup for an app made from this pack. An agent runs it for the person:
// first with --dry-run (reads only), shows the result, and runs it for real only after a yes.
//   node scripts/setup-cloudflare.mjs --dry-run
//   node scripts/setup-cloudflare.mjs
// Options: --account <id> (several accounts), --zone <example.com> (default: the production
// routes' domain), --bot-fight-mode (recommended once the custom domain exists), --managed-robots,
// --skip-secrets, --no-first-deploy (no first deploy of the test Worker, which previews need), and
// the person's choice for the test and preview URLs:
//   --protect access [--logins google,github,...]    Cloudflare Access (recommended), plus who:
//     --allow-emails a@x.com,b@y.com | --allow-domain company.com | --allow-github-org <org>
//   --protect password [--new-password]             a password page in the app
//   --protect none
// and, only after the person's yes (production is on the always-stop list):
//   --protect-production all | /admin/*,/ops/*  [--production-ok on the real run]
// A real run creates and changes production (its database, buckets, queues, secrets, GitHub
// environment and zone settings) only with --production-ok, on every level, Full included.
// Without it, it sets up test only and files one owner ask naming what it held (#2420).
// Login client ids and secrets (ACCESS_GOOGLE_CLIENT_ID, ACCESS_GOOGLE_CLIENT_SECRET, ...) come
// only from the shell or .env.cloudflare.local, never from an argument.
// Run it again any time: it skips what exists.
//
// It needs `wrangler login` (the person runs it); for zone settings, a zone token in
// CLOUDFLARE_ZONE_TOKEN; for Cloudflare Access, an account token in CLOUDFLARE_ACCESS_TOKEN.
// Either can live in .env.cloudflare.local (git-ignored). It never prints a token.
// What it makes for the smoke tests (the Access service token, the test site's password) goes in
// .env.cloudflare.local as TEST_<name> or PRODUCTION_<name>, owner-only (mode 600), never printed.
// It makes one only when that file is git-ignored and writable, saves the password there before
// the Worker gets it, and deletes a new token again when its secret couldn't be saved. A failed
// `wrangler secret put` of the password stops it with exit 1: rerun with --new-password.
// GitHub environments and secrets get them too only when docs/stack.md says ci = "actions".
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { readCi } from './cloudflare/ci-mode.ts'
import {
  hasLocalValue,
  LOCAL_FILE,
  localFileProblem,
  localValue,
  saveLocalValue,
} from './cloudflare/local-env.ts'
import { setupCloudflare } from './cloudflare/setup.ts'

const args = process.argv.slice(2)
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const token = localValue('CLOUDFLARE_ZONE_TOKEN')
const accessToken = localValue('CLOUDFLARE_ACCESS_TOKEN')
const env = {
  ...process.env,
  CLOUDFLARE_ZONE_TOKEN: token ? 'set' : undefined,
  CLOUDFLARE_ACCESS_TOKEN: accessToken ? 'set' : undefined,
  WRANGLER_SEND_METRICS: 'false',
}

// Child processes never see the tokens or a login's client secret.
function run(cmd, cmdArgs, input, extraEnv = {}) {
  const childEnv = { ...env, ...extraEnv }
  delete childEnv.CLOUDFLARE_ZONE_TOKEN
  delete childEnv.CLOUDFLARE_ACCESS_TOKEN
  for (const name of Object.keys(childEnv)) if (name.startsWith('ACCESS_')) delete childEnv[name]
  const result = spawnSync(cmd, cmdArgs, { input, encoding: 'utf8', env: childEnv })
  return Promise.resolve({
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr || result.error?.message || '',
  })
}

async function api(method, path, body) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${path.startsWith('/accounts') ? accessToken : token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

const list = (name) =>
  value(name)
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean)

const protect = value('--protect')
if (protect !== undefined && !['access', 'password', 'none'].includes(protect)) {
  console.log('--protect takes access, password or none.')
  process.exit(2)
}

const code = await setupCloudflare(
  {
    dryRun: args.includes('--dry-run'),
    ci: readCi(process.cwd()),
    zone: value('--zone'),
    account: value('--account'),
    botFightMode: args.includes('--bot-fight-mode'),
    managedRobots: args.includes('--managed-robots'),
    skipSecrets: args.includes('--skip-secrets'),
    noFirstDeploy: args.includes('--no-first-deploy'),
    protect: value('--protect'),
    accessEmail: value('--access-email'),
    newPassword: args.includes('--new-password'),
    logins: value('--logins'),
    allowEmails: list('--allow-emails'),
    allowDomains: list('--allow-domain'),
    allowGithubOrg: value('--allow-github-org'),
    protectProduction: value('--protect-production'),
    productionOk: args.includes('--production-ok'),
  },
  {
    wrangler: (a, input, extraEnv) => run('pnpm', ['exec', 'wrangler', ...a], input, extraEnv),
    run,
    api,
    randomSecret: () => randomBytes(24).toString('base64url'),
    secret: (name) => (name.startsWith('ACCESS_') ? localValue(name) : undefined),
    localProblem: (create) => localFileProblem(LOCAL_FILE, process.cwd(), create),
    saveLocal: (name, v) => saveLocalValue(name, v),
    hasLocal: hasLocalValue,
    readText: (p) => readFileSync(p, 'utf8'),
    writeText: (p, t) => {
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, t)
    },
    exists: existsSync,
    remove: (p) => rmSync(p, { force: true }),
    log: (line) => console.log(line),
    env,
  },
)
process.exit(code)
