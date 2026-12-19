import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3053 slice 3: providers/cloudflare.md routes the default domain (workers.dev, no domain of your own) through steps 1,
// 2 and, for Cloudflare Access, 4, and says where to stop. The walkthrough now comes before the agent's "Make each key"
// table and the connect block, so that path reads top-down. A shorter path must not lose a step, a custom-zone
// requirement, an Access condition or a destination.
const SOURCE = ".agents/skills/secrets/providers/cloudflare.md";
const COPY = ".claude/skills/secrets/providers/cloudflare.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 57f67e9e (the file unchanged since 42d8d9313, 11,632 B): the start of the file to the end of step 2, which
// carried the connect block and the "Make each key" table, and the same plus step 4 for Access.
const BEFORE_TO_STEP_2 = 7836;
const BEFORE_WITH_ACCESS = 9034;

const text = read(SOURCE);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};
const inOrder = (doc, parts, what) => {
  let at = 0;
  for (const p of parts) {
    const i = doc.indexOf(p, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${p}`);
    at = i + p.length;
  }
};
const defaultPath = text.slice(0, text.indexOf("\n## 3."));
const access = section(text, "4.");

test("AC-1913033-1: WHEN using a default domain THEN the path reads steps 1 and 2, skips the custom zone and stops", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(text, /^\*\*Where to stop\.\*\* On the default domain \(the free `<app>\.<account>\.workers\.dev` address, no domain of your own\): read steps 1 and 2, skip step 3, and read step 4 only for Cloudflare Access, as above\. Then stop, unless you add Turnstile or analytics \(steps 5 and 6\)\. Your own domain: step 3 too\. A step fails: "Why \/ if it goes wrong"\. An agent making the keys in the browser \(`secrets`, "Keys on Full"\): "Make each key", near the end\.$/m);
  // Which steps apply, unchanged.
  assert.match(defaultPath, /\*\*Which steps you need\.\*\* Always step 1\. Step 2 only on `ci = "actions"` \(`docs\/stack\.md`\); on `ci = "local"` the session deploys with your `wrangler login`\. Step 3 only with your own domain\. Step 4 only for Cloudflare Access\. Steps 5 and 6 only for the Turnstile and analytics add-ons\. One token per job: the zone and Access tokens can change your domain and who can log in, so keep them in `\.env\.cloudflare\.local`, never in GitHub\./);
  // Every key's destination is on the path.
  for (const row of [
    "| `CLOUDFLARE_ACCOUNT_ID` | GitHub environments `test`, `production`, `preview` (setup-cloudflare sets it) | no, but stored as one |",
    "| `CLOUDFLARE_API_TOKEN` | GitHub environments `test`, `production`, `preview` (deploys) | yes |",
    "| `CLOUDFLARE_ZONE_TOKEN` | `.env.cloudflare.local` only (setup-cloudflare) | yes |",
    "| `CLOUDFLARE_ACCESS_TOKEN` | `.env.cloudflare.local` only (setup-cloudflare) | yes |",
  ]) assert.ok(defaultPath.includes(row), `the default path names ${row}`);
  // Step 1, then step 2 with its ci condition, the default domain's zone choice and the three environments.
  inOrder(section(text, "1."), ["https://dash.cloudflare.com/sign-up", "pnpm exec wrangler login", "pnpm exec wrangler whoami",
    "When it worked: `whoami` prints your email and account. Then the agent runs `node scripts/setup-cloudflare.mjs --dry-run`."], "step 1");
  inOrder(section(text, "2."), ["Only on `ci = \"actions\"`; `pnpm connect` skips it on `ci = \"local\"`.", "**Use template**",
    "Account · D1 · Edit", "**Zone Resources:** only the app's domain, or none if you have no domain yet.",
    "gh secret set CLOUDFLARE_API_TOKEN --env test", "gh secret set CLOUDFLARE_API_TOKEN --env production",
    "gh secret set CLOUDFLARE_API_TOKEN --env preview", "When it worked: `gh secret list --env test` lists `CLOUDFLARE_API_TOKEN`"], "step 2");
  // The custom zone, the agent's table and the connect block are not on the default path.
  assert.doesNotMatch(defaultPath, /Zone · Zone WAF · Edit|## Make each key|```json connect|Zero Trust Free plan|TURNSTILE_SITE_KEY=/);
  assert.ok(bytes(defaultPath) < BEFORE_TO_STEP_2, `the default path is under ${BEFORE_TO_STEP_2} B (now ${bytes(defaultPath)})`);
  assert.ok(bytes(defaultPath) + bytes(access) < BEFORE_WITH_ACCESS, `with Access it is under ${BEFORE_WITH_ACCESS} B`);
});

test("AC-1913033-1: WHEN the app has its own domain THEN step 3 keeps every custom zone requirement", () => {
  const zone = section(text, "3.");
  assert.match(zone, /^\n## 3\. The zone token \(only with your own domain\)/);
  inOrder(zone, ["**Create Custom Token**", "Zone · Zone · Read", "Zone · Zone Settings · Edit", "Zone · Zone WAF · Edit",
    "Zone · Bot Management · Edit", "**Zone Resources:** only the app's domain. Set an expiry.",
    "Open `.env.cloudflare.local` (git-ignored) in your editor and add one line. Never paste it in chat:", "CLOUDFLARE_ZONE_TOKEN=",
    "When it worked: setup-cloudflare stops saying \"Zone settings ... need a zone token\"."], "step 3");
});

test("AC-1913033-1: WHEN the default domain uses Cloudflare Access THEN step 4 keeps the Access conditions", () => {
  assert.match(access, /^\n## 4\. Zero Trust and the Access token \(only for Cloudflare Access\)/);
  inOrder(access, ["https://one.dash.cloudflare.com", "Pick the **Zero Trust Free plan**. It still asks for payment details, but the Free plan doesn't charge. That's your call.",
    "Account · Access: Apps and Policies · Edit", "Account · Access: Service Tokens · Edit",
    "Account · Access: Organizations, Identity Providers, and Groups · Edit", "Account · Workers Scripts · Read",
    "**Account Resources:** this account only. Set an expiry.", "CLOUDFLARE_ACCESS_TOKEN=",
    "`google-oauth.md`, `github-oauth.md`, `facebook.md`, `linkedin.md`, `yandex.md`, `entra.md`",
    "When it worked: setup-cloudflare's dry run lists the Access application it would create.", "**Zero Trust → Settings → Team name and domain**"], "step 4");
  assert.match(section(text, "Make each key"), /\| `CLOUDFLARE_ACCESS_TOKEN` \| https:\/\/dash\.cloudflare\.com\/profile\/api-tokens \| Only for Cloudflare Access, after Zero Trust is on \(step 4, a 🛑 for the person\)\./);
});

test("AC-1913033-1: WHEN the file is reordered THEN pnpm connect, the agent's table and every destination still work", () => {
  // The alternate route: an agent on Full reads the key table, and pnpm connect reads the block and each "steps" heading.
  const provider = parseProvider("cloudflare", text);
  const headings = Object.fromEntries(Object.entries(provider.sections).map(([n, s]) => [n, s.heading]));
  assert.deepEqual(headings, {
    CLOUDFLARE_API_TOKEN: "The deploy token for GitHub · about 4 minutes",
    CLOUDFLARE_ZONE_TOKEN: "The zone token (only with your own domain) · about 3 minutes",
    CLOUDFLARE_ACCESS_TOKEN: "Zero Trust and the Access token (only for Cloudflare Access) · about 6 minutes",
    TURNSTILE_SITE_KEY: "Turnstile keys (forms that opt in) · about 2 minutes",
    TURNSTILE_SECRET_KEY: "Turnstile keys (forms that opt in) · about 2 minutes",
    VITE_CF_BEACON_TOKEN: "Web Analytics token (analytics add-on) · about 2 minutes",
  });
  assert.equal(provider.order, 10);
  assert.equal(provider.lastChecked, "2026-11-23");
  for (const s of Object.values(provider.sections)) assert.ok(s.steps.length > 0, `${s.heading} has numbered steps`);
  const keys = section(text, "Make each key");
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ZONE_TOKEN", "CLOUDFLARE_ACCESS_TOKEN", "TURNSTILE_SITE_KEY", "VITE_CF_BEACON_TOKEN"])
    assert.match(keys, new RegExp(`^\\| [^\\n]*\`${name}\``, "m"), `"Make each key" has a row for ${name}`);
  const destinations = [
    "https://developers.cloudflare.com/fundamentals/account/create-account/", "https://developers.cloudflare.com/workers/wrangler/commands/general/#login",
    "https://developers.cloudflare.com/fundamentals/api/get-started/create-token/", "https://developers.cloudflare.com/fundamentals/api/reference/permissions/",
    "https://developers.cloudflare.com/fundamentals/api/reference/template/", "https://developers.cloudflare.com/cloudflare-one/setup/",
    "https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/", "https://developers.cloudflare.com/turnstile/troubleshooting/testing/",
    "https://developers.cloudflare.com/web-analytics/get-started/", "https://dash.cloudflare.com/profile/api-tokens",
    "https://dash.cloudflare.com/?to=/:account/turnstile", "https://dash.cloudflare.com/?to=/:account/web-analytics",
    "https://www.cloudflare.com/plans/", "`cloudflare/cloudflare-docs`", "`docs/stack.md`", "`.env.local`", "`.env.test.local`",
    "`.env.production.local`", "gh variable set VITE_CF_BEACON_TOKEN --env test", "gh variable set VITE_CF_BEACON_TOKEN --env production",
    "TURNSTILE_SITE_KEY=1x00000000000000000000AA", "TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA",
    "**For `pnpm connect`.**", "## Free tier", "## Why / if it goes wrong", "New tokens start with `cfut_`.",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `cloudflare.md still names ${d}`);
});
