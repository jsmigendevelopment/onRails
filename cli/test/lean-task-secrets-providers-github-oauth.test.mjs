import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3066 slice 1: a new GitHub org member can't sign in through Access. The agent reads from the top of
// providers/github-oauth.md to the end of "Why / if it goes wrong", which now sits right after the team domain. That
// section tells the membership case (joined after a failed sign-in) from the second-factor case (GitHub two-factor),
// keeps each owner action word for word and ends with the Test check. A shorter path must not lose a branch, a
// destination, the walkthrough or the connect block.
const SOURCE = ".agents/skills/secrets/providers/github-oauth.md";
const COPY = ".claude/skills/secrets/providers/github-oauth.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain db271163 (the file unchanged since 42d8d9313, 3,671 B) "Why / if it goes wrong" was the last section, so the
// scenario read the whole file.
const BEFORE_TROUBLESHOOTING = 3671;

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
const why = section(text, "Why / if it goes wrong");
const troublePath = text.slice(0, text.indexOf(why) + why.length);

test("AC-1913151-1: WHEN a new organization member cannot sign in THEN the path distinguishes both documented symptoms and keeps the owner actions and verification", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The pointer is reached before any setup step, and sends an existing setup straight to the next section.
  assert.match(text, /\n\*\*Already set up and someone can't sign in\?\*\* Read only the next section\. Setting up: start at "Set up"\.\n\n## Why \/ if it goes wrong\n/);
  assert.doesNotMatch(troublePath, /## Walkthrough|## Make each key|```json connect|## Free tier/);
  // The path keeps what both branches lean on: the org option, the team domain and the file the keys live in.
  for (const s of ["`--allow-github-org`", "`<team>.cloudflareaccess.com`", "`.env.cloudflare.local`"])
    assert.ok(troublePath.includes(s), `the path names ${s}`);
  const bullets = why.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 3, "three branches: membership, two-factor, lost secret");
  const [member, twoFactor, lost] = bullets;
  assert.equal(member, "- **Joined the org after a failed sign-in:** a membership problem, not two-factor. With an org policy, they stay blocked after joining: they must revoke the app in their GitHub settings, then sign in again. `[V]`");
  assert.equal(twoFactor, "- **Two-factor on GitHub:** a second-factor step, not membership: sign in to GitHub first, then come back to Access. `[V]`");
  assert.doesNotMatch(twoFactor, /revoke/, "the two-factor branch does not send you to revoke the app");
  assert.doesNotMatch(member, /sign in to GitHub first/, "the membership branch does not repeat the two-factor step");
  assert.equal(lost, "- Lost the secret (shown once)? Generate a new one and update the file.");
  // Verification, reachable without the walkthrough.
  assert.ok(why.includes("Then check: **Test** next to GitHub in **Zero Trust → Integrations → Identity providers** signs them in. `[V]`"));
  assert.ok(bytes(troublePath) < BEFORE_TROUBLESHOOTING, `the path is under ${BEFORE_TROUBLESHOOTING} B (now ${bytes(troublePath)})`);
});

test("AC-1913151-1: WHEN setting up THEN pnpm connect, the agent's table, the walkthrough and every destination still work", () => {
  // The alternate route: pnpm connect reads the block and its "steps" heading; an agent on Full reads the key table.
  const provider = parseProvider("github-oauth", text);
  assert.equal(provider.order, 60);
  assert.equal(provider.lastChecked, "2026-11-23");
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Walkthrough · about 3 minutes");
    assert.equal(s.steps.length, 5, "five numbered steps");
  }
  assert.ok(text.indexOf("\n## Set up\n") > text.indexOf(why), "Set up comes after the troubleshooting section");
  inOrder(section(text, "Set up"), ["**For `pnpm connect`.**", "```json connect", '"ACCESS_GITHUB_CLIENT_SECRET": {"secret": true'], "Set up");
  const keys = section(text, "Make each key");
  assert.match(keys, /^\| `ACCESS_GITHUB_CLIENT_ID`, `ACCESS_GITHUB_CLIENT_SECRET` \| https:\/\/github\.com\/settings\/applications\/new \|/m);
  assert.ok(keys.includes("Stop there: the person presses **Generate a new client secret** (shown once). `[V]`"), "the owner's button stays the person's");
  const walk = section(text, "Walkthrough");
  for (const s of ["This is an **OAuth app**, not a GitHub App.", "https://<team>.cloudflareaccess.com/cdn-cgi/access/callback",
    "Click **Register application**.", "Never into chat.", "click **Finish setup**, then **Authorize**.",
    "When it worked: setup-cloudflare says `exists  GitHub login`, and **Test** next to GitHub in Zero Trust signs you in. `[V]`"])
    assert.ok(walk.includes(s), `the walkthrough keeps ${s}`);
  for (const d of ["https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/github/",
    "https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app", "Format: the `secrets` skill.",
    "## Free tier", "Free on every GitHub plan."])
    assert.ok(text.includes(d), `github-oauth.md still names ${d}`);
});
