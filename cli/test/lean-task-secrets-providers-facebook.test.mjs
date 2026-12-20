import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3066 slice 3: when only the owner can sign in with Facebook, the agent reads from the top of providers/facebook.md to
// the end of "Why / if it goes wrong", which now sits right after the team domain. That section keeps the redirect
// failure and development mode as separate branches, and the launch decision stays the person's. A shorter path must not
// lose a branch, a destination, the setup walkthrough or the connect block.
const SOURCE = ".agents/skills/secrets/providers/facebook.md";
const COPY = ".claude/skills/secrets/providers/facebook.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain db271163 (the file unchanged since 42d8d9313, 3,727 B) "Why / if it goes wrong" was the last section, so the
// scenario read the whole file.
const BEFORE_TROUBLESHOOTING = 3727;
const CALLBACK = "https://<team>.cloudflareaccess.com/cdn-cgi/access/callback";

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

test("AC-1913153-1: WHEN only the owner can sign in THEN the path separates the two diagnoses and preserves the launch decision", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The pointer is reached before any setup step, and sends an existing setup straight to the next section.
  assert.match(text, /\n\*\*Already set up and it fails\?\*\* Read only the next section\. Setting up: start at "Set up"\.\n\n## Why \/ if it goes wrong\n/);
  assert.doesNotMatch(troublePath, /## Walkthrough|## Make each key|```json connect|## Free tier/);
  // The path keeps both fills and the team domain, which the callback URI needs.
  for (const s of ["ACCESS_FACEBOOK_CLIENT_ID=", "ACCESS_FACEBOOK_CLIENT_SECRET=", "`.env.cloudflare.local` (git-ignored)",
    "You need your **team domain**: `<team>.cloudflareaccess.com` (setup-cloudflare prints it)."])
    assert.ok(troublePath.includes(s), `the path names ${s}`);
  const bullets = why.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 3, "three branches: redirect failure, only you, a changed button");
  const [redirect, onlyYou, button] = bullets;
  // Redirect failure: stops the owner too, and names the exact URI so the walkthrough need not be read.
  assert.match(redirect, /^- \*\*"URL blocked" or a redirect error:\*\* a redirect failure; it stops you too\. Strict Mode accepts only the exact URI from step 5: /);
  assert.ok(redirect.includes(`\`${CALLBACK}\``), "the redirect branch names the callback URI");
  assert.doesNotMatch(redirect, /development mode|launch|review/i, "the redirect branch does not send you to development mode");
  // Only you: ruled out as a redirect failure, development mode, and the launch decision stays the person's.
  assert.match(onlyYou, /^- \*\*Only you can sign in:\*\* not a redirect failure \(yours uses the same URI\)\. /);
  for (const s of ["The app may still be in development mode.", "Going live is the person's launch decision;",
    "it can need Meta's app review or business checks.", "`[U]`, not in Cloudflare's doc."])
    assert.ok(onlyYou.includes(s), `the only-you branch keeps ${s}`);
  assert.doesNotMatch(onlyYou, /Strict Mode|callback/, "the only-you branch does not repeat the redirect checks");
  assert.equal(button, "- A button name differs? Follow Meta's current screen, and have the agent open an issue to fix this file.");
  assert.ok(bytes(troublePath) < BEFORE_TROUBLESHOOTING, `the path is under ${BEFORE_TROUBLESHOOTING} B (now ${bytes(troublePath)})`);
});

test("AC-1913153-1: WHEN setting up THEN pnpm connect, the agent's table, the walkthrough and every destination still work", () => {
  // The alternate route: pnpm connect reads the block and its "steps" heading; an agent on Full reads the key table.
  const provider = parseProvider("facebook", text);
  assert.equal(provider.order, 60);
  assert.equal(provider.lastChecked, "2026-11-23");
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Walkthrough · about 10 minutes");
    assert.equal(s.steps.length, 5, "five numbered steps");
  }
  const keys = section(text, "Make each key");
  assert.match(keys, /^\| `ACCESS_FACEBOOK_CLIENT_ID`, `ACCESS_FACEBOOK_CLIENT_SECRET` \| https:\/\/developers\.facebook\.com\/apps\/creation\/ \|/m);
  for (const s of ["The button that makes or shows a secret value, and any code after it, are the person's.",
    "Stop there: the person presses **Show** next to it"])
    assert.ok(keys.includes(s), `"Make each key" keeps ${s}`);
  const walk = section(text, "Walkthrough");
  inOrder(walk, ["https://developers.facebook.com/apps/creation/", "**Authenticate and request data from users with Facebook Login**",
    "**App settings → Basic**", "Never into chat.", "Set **Use Strict Mode for redirect URIs** to **Yes**.",
    "In **Valid OAuth Redirect URIs**, paste, then **Save Changes**:", CALLBACK,
    "When it worked: setup-cloudflare says `exists  Facebook login`, and **Test** in **Zero Trust → Integrations → Identity providers** signs you in."],
  "the walkthrough");
  inOrder(section(text, "Set up"), ["**For `pnpm connect`.**", "Format: the `secrets` skill.", "```json connect"], "Set up");
  assert.ok(text.indexOf("\n## Set up\n") > text.indexOf(why), "Set up comes after the troubleshooting section");
  for (const d of ["https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/facebook-login/",
    "`cloudflare/cloudflare-docs`", "(`secrets`, \"Keys on Full\")", "## Free tier\n\nFree. `[U]`"])
    assert.ok(text.includes(d), `facebook.md still names ${d}`);
});
