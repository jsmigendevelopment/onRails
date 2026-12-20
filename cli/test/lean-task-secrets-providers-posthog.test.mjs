import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3066 slice 5: an existing PostHog setup that reports "Project token invalid" reads from the top of
// providers/posthog.md to the end of "Why / if it goes wrong", which now sits right after **Region**. That branch names
// the project and region checks; the missing-event procedure is its own bullet. A shorter path must not lose a check, a
// destination, the setup walkthrough or the connect block.
const SOURCE = ".agents/skills/secrets/providers/posthog.md";
const COPY = ".claude/skills/secrets/providers/posthog.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 0ba577c5 (the file unchanged since 42d8d9313, 3,939 B) "Why / if it goes wrong" was the last section, so the
// scenario read the whole file.
const BEFORE_TROUBLESHOOTING = 3939;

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

test("AC-1913155-1: WHEN an existing setup reports the project token is invalid THEN the path separates project and region checks from the missing-event procedure", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The pointer is reached before any setup step, and sends an existing setup straight to the next section.
  assert.match(text, /\n\*\*Already set up and it fails\?\*\* Read only the next section\. Setting up: start at "Set up"\.\n\n## Why \/ if it goes wrong\n/);
  assert.doesNotMatch(troublePath, /## Walkthrough|## Make each key|```json connect|## Free tier/);
  // The path keeps both fills and both regions' pages and hosts, which the region check needs.
  for (const s of ["VITE_PUBLIC_POSTHOG_PROJECT_TOKEN   phc_...", "VITE_PUBLIC_POSTHOG_HOST            https://us.i.posthog.com or https://eu.i.posthog.com",
    "**Region.** The region in `docs/decisions/` sets both. US cloud: pages on `us.posthog.com`, host `https://us.i.posthog.com`. EU cloud: pages on `eu.posthog.com`, host `https://eu.i.posthog.com`. `[V]`"])
    assert.ok(troublePath.includes(s), `the path names ${s}`);
  const bullets = why.split("\n").filter((l) => l.startsWith("- **"));
  assert.equal(bullets.length, 3, "three branches: invalid token, missing events, personal key");
  const [token, missing, personal] = bullets;
  assert.match(token, /^- \*\*"Project token invalid":\*\* check the project and region, not events\. The token is from another project \(test or production\), or the host's region isn't the token's \(\*\*Region\*\*, above\)\. `\[V\]` \(the API page\)$/);
  assert.doesNotMatch(token, /CSP|`i\.`/, "the token branch does not send you to the missing-event checks");
  assert.equal(missing, "- **Nothing arrives:** events are missing. The host is missing `i.` (`us.i.posthog.com`), or the CSP blocks it: add the host to `CSP_EXTRA` (`../setup/posthog.md`).");
  assert.doesNotMatch(missing, /token|region/i, "the missing-event branch does not repeat the token checks");
  assert.equal(personal, "- **A personal API key (`phx_...`) is a different thing:** it reads data and is secret. The app doesn't need one. `[U]`");
  assert.ok(bytes(troublePath) < BEFORE_TROUBLESHOOTING, `the path is under ${BEFORE_TROUBLESHOOTING} B (now ${bytes(troublePath)})`);
});

test("AC-1913155-1: WHEN setting up THEN pnpm connect, the agent's table, the walkthrough and every destination still work", () => {
  // The alternate route: pnpm connect reads the block and its "steps" heading; an agent on Full reads the key table.
  const provider = parseProvider("posthog", text);
  assert.equal(provider.order, 50);
  assert.equal(provider.lastChecked, "2026-11-27");
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Walkthrough · about 5 minutes");
    assert.equal(s.steps.length, 5, "five numbered steps");
  }
  const keys = section(text, "Make each key");
  for (const name of ["VITE_PUBLIC_POSTHOG_PROJECT_TOKEN", "VITE_PUBLIC_POSTHOG_HOST"])
    assert.match(keys, new RegExp(`^\\| \`${name}\` \\| https://us\\.posthog\\.com/settings/project \\|`, "m"), `"Make each key" has a row for ${name}`);
  const walk = section(text, "Walkthrough");
  for (const s of ["https://app.posthog.com/signup in the region recorded in the decision. Never sign up for the person.",
    "Make a project for test (and later one for production).", "(EU: `eu.posthog.com`). Copy the project token.",
    "`.env.test.local`", "`.env.production.local`", "node .agents/skills/secrets/scripts/push-secrets.mjs --dry-run --wrangler",
    "When it worked: one `track()` call shows up once in PostHog's activity view. `[U]` the view's name."])
    assert.ok(walk.includes(s), `the walkthrough keeps ${s}`);
  // "Set up" starts with the separate-project advice, then the connect block.
  inOrder(section(text, "Set up"), ["Use a separate PostHog project for test and production, so test events never mix with real ones. `[U]` (kit advice)",
    "**For `pnpm connect`.**", "```json connect"], "Set up");
  assert.ok(text.indexOf("\n## Set up\n") > text.indexOf(why), "Set up comes after the troubleshooting section");
  for (const d of ["https://posthog.com/docs/libraries/js", "https://posthog.com/docs/libraries/tanstack-start", "https://posthog.com/docs/api",
    "https://us.posthog.com/settings/project", "[`../setup/posthog.md`](../setup/posthog.md)", "https://posthog.com/pricing",
    "Format: the `secrets` skill.", "## Free tier"])
    assert.ok(text.includes(d), `posthog.md still names ${d}`);
});
