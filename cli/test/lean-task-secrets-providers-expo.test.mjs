import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3053 slice 5: providers/expo.md routes an existing account whose setup didn't finish straight to the check (step 3,
// "When it worked") and the recovery ("Why / if it goes wrong", now right after the Walkthrough), without making another
// account. The connect block and the agent's "Make each key" table moved to the end. A shorter path must not lose a
// step, a condition, a destination or the pnpm connect route.
const SOURCE = ".agents/skills/secrets/providers/expo.md";
const COPY = ".claude/skills/secrets/providers/expo.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 5282bed2 (the file unchanged since 42d8d9313, 5,306 B): with no route, the reader went from the top to the
// end of "Why / if it goes wrong", the whole file; the top alone (connect block and key table included) was 3,016 B.
const BEFORE_TO_WHY = 5306;
const BEFORE_TOP = 3016;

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
const top = text.slice(0, text.indexOf("\n## Walkthrough"));
const walk = section(text, "Walkthrough");
const why = section(text, "Why / if it goes wrong");
const step = (n) => walk.slice(walk.indexOf(`\n${n}. `), walk.indexOf(`\n${n + 1}. `));
const done = walk.slice(walk.indexOf("\nWhen it worked:"));
const existingPath = top + step(2) + step(3) + done + why;

test("AC-1913035-1: WHEN an existing account cannot finish setup THEN the path goes to the check and recovery, not signup", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(top, /^\*\*Already have an account and setup didn't finish\?\*\* Don't make another account: skip the signup in step 1\. Check first: step 3 \(`env:list`\) and "When it worked", at the Walkthrough's end\. A value is missing: run that line of step 2 again \(`env:set` creates or updates it\)\. Something fails: "Why \/ if it goes wrong", right after the Walkthrough\. Then stop\. A new account: the Walkthrough from step 1\. An agent making the keys in the browser \(`secrets`, "Keys on Full"\): "Make each key", at the end\.$/m);
  // The top still names both values, why they're public and the no-token rule.
  inOrder(top, ["EXPO_PUBLIC_API_URL                 the web app's test or production URL",
    "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY   the same Clerk key as the web app (see clerk.md)",
    "`EXPO_PUBLIC_*` values are never secrets: anyone with the app can read them.",
    "**No token is needed today:** the pack has no `eas` step `[V]`, so you sign in (Walkthrough step 1)."], "the top");
  // Verification: step 3 and "When it worked"; recovery: step 2 reruns and every "Why" entry, in order.
  inOrder(step(2), ["--name EXPO_PUBLIC_API_URL --value https://<test URL> --environment preview --visibility plaintext",
    "--name EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY --value pk_test_... --environment preview --visibility plaintext",
    "Again with `--environment production` and the production values."], "step 2");
  assert.match(step(3), /^\n3\. Check: `npx eas-cli@27\.11\.0 env:list --environment preview`\. `\[V\]`/);
  assert.match(done, /^\nWhen it worked: `eas build --profile preview` finishes, and the installed app shows sign-in and reaches the test API\./);
  inOrder(why, ["**`EAS project not configured`:** `init` wasn't run, so `extra.eas.projectId` is missing.",
    "**A secret in `EXPO_PUBLIC_*`:** it ships in the app. Never do it.", "**Visibility:**", "These two are plain text.",
    "**`env:set`, not `env:create` or `env:update`.** In eas-cli 27.11.0 `env:set` creates or updates a variable",
    "**Clerk production on mobile:** enable the Native API (see `clerk.md`)."], "Why / if it goes wrong");
  // Recovery is right after the Walkthrough, and the path carries no account creation, connect block or key table.
  assert.ok(text.indexOf("\n## Why / if it goes wrong") > text.indexOf("\nWhen it worked:"), "Why follows the Walkthrough");
  assert.ok(text.indexOf("\n## Why / if it goes wrong") < text.indexOf("\n## Make each key"), "Why comes before the key table");
  assert.doesNotMatch(existingPath, /expo\.dev\/signup|```json connect|## Make each key|expo\.dev\/settings\/access-tokens/);
  // Measured on this change: 2,653 B (top, steps 2 and 3, "When it worked", "Why"), against 5,306 B before.
  assert.ok(bytes(existingPath) < BEFORE_TO_WHY, `the existing-account path is under ${BEFORE_TO_WHY} B`);
  assert.ok(bytes(existingPath) <= 3000, `the existing-account path is at most 3,000 B (now ${bytes(existingPath)})`);
});

test("AC-1913035-1: WHEN the account is new THEN the Walkthrough still has every step from signup to the token", () => {
  inOrder(walk, ["1. No Expo account yet? Make one: https://expo.dev/signup (`[U]` link). Then, in `apps/mobile`, in your own terminal:",
    "npx eas-cli@27.11.0 login", "npx eas-cli@27.11.0 init", "npx eas-cli@27.11.0 update:configure",
    "`init` writes the project ID into `app.json`. These need your Expo account: an agent never runs them.",
    "2. Set the two values per EAS environment, as plain text: `[V]`", "3. Check:",
    "4. For local dev, put the same two lines in `apps/mobile/.env` (git-ignored).",
    "5. Only on `ci = \"actions\"`, for the Maestro tests in GitHub, set repository variables (public, so variables, not secrets):",
    "gh variable set E2E_API_URL", "gh variable set E2E_CLERK_PUBLISHABLE_KEY",
    "Only if `eas` runs later where nobody is signed in (a server; never GitHub Actions): make a token at https://expo.dev/settings/access-tokens with **Limit access** on",
    "On `ci = \"actions\"` only, store it with `gh secret set EXPO_TOKEN --env <env>`.", "When it worked:"], "the Walkthrough");
});

test("AC-1913035-1: WHEN the file is reordered THEN pnpm connect, the agent's table and every destination still work", () => {
  const provider = parseProvider("expo", text);
  assert.equal(provider.order, 45);
  assert.equal(provider.lastChecked, "2026-11-23");
  assert.deepEqual(Object.keys(provider.vars), ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "E2E_API_URL", "E2E_CLERK_PUBLISHABLE_KEY"]);
  assert.deepEqual(Object.fromEntries(Object.entries(provider.vars).map(([n, v]) => [n, v.to])), {
    EXPO_PUBLIC_API_URL: ["apps/mobile/.env"], EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: ["apps/mobile/.env"],
    E2E_API_URL: ["github-repo"], E2E_CLERK_PUBLISHABLE_KEY: ["github-repo"],
  });
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Walkthrough · about 10 minutes");
    assert.equal(s.steps.length, 5, "five numbered steps");
    assert.ok(s.done.startsWith("eas build --profile preview finishes"), "keeps When it worked");
  }
  const keys = section(text, "Make each key");
  for (const name of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "EXPO_TOKEN"])
    assert.match(keys, new RegExp(`^\\| [^\\n]*\`${name}\``, "m"), `"Make each key" has a row for ${name}`);
  assert.match(keys, /Stop there: the person presses \*\*Create\*\* in the dialog\. Shown once\./);
  // The agent on Full reads the top, the connect paragraph and block, and the table: before plus the route line (3,516 B).
  const keysPath = top + text.slice(text.indexOf("\n**For `pnpm connect`.**"), text.indexOf("\n## Make each key")) + keys;
  assert.ok(bytes(keysPath) <= BEFORE_TOP + 520, `the Full path is at most ${BEFORE_TOP} B plus the route line (now ${bytes(keysPath)})`);
  for (const d of ["https://docs.expo.dev/eas/environment-variables/manage/", "https://docs.expo.dev/accounts/programmatic-access/",
    "`expo/expo`", "https://expo.dev/signup", "https://expo.dev/settings/access-tokens", "https://expo.dev/pricing", "https://expo.dev/",
    "https://dash.cloudflare.com/?to=/:account/workers-and-pages", "https://dashboard.clerk.com/~/api-keys", "## Free tier",
    "EAS has a free plan with a monthly build allowance.", "**For `pnpm connect`.**", "The steps stay in the sections above"])
    assert.ok(text.includes(d), `expo.md still names ${d}`);
});
