import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3066 slice 4: providers/clerk.md sends a reader whose phone already signs in, but whose app calls fail, from the top
// of the file straight to its own last section, instead of through every setup step to a bullet near the end of "Why /
// if it goes wrong". A shorter path must not lose the claim conditions, the person's consent for config changes, the
// verification result or a destination.
const SOURCE = ".agents/skills/secrets/providers/clerk.md";
const COPY = ".claude/skills/secrets/providers/clerk.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 0ba577c5 (the file unchanged since 42d8d9313, 15,084 B): nothing pointed at the phone case, so the reader went
// from the start of the file to the end of the mobile bullet in "Why / if it goes wrong".
const BEFORE_PHONE_PATH = 14812;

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
const ROUTER = /^\*\*Already set up and something fails\?\*\* Skip to "Why \/ if it goes wrong"\. A phone that signs in but whose app calls fail: only the last section, "A phone signs in, but its app calls fail"\.$/m;
const top = text.slice(0, text.search(ROUTER) + text.match(ROUTER)[0].length);
const phone = section(text, "A phone signs in, but its app calls fail");
const why = section(text, "Why / if it goes wrong");

test("AC-1913154-1: WHEN a configured phone signs in but its app calls fail THEN the path keeps the claim, the consent and the verification result", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The router sits above the setup steps, and the phone section is the last one.
  assert.match(text, ROUTER);
  assert.ok(text.search(ROUTER) < text.indexOf("\n## "), "the router comes before the first section");
  assert.ok(text.endsWith(phone), "the phone section is the file's last section");
  // The section separates the phone from the website and from production's Native API.
  assert.match(phone, /^\n## A phone signs in, but its app calls fail\n\nThe mobile app \(the monorepo-expo pack\) is set up and signs in, but its API calls say "Sign in to continue"\. On the website instead: "Signed in on the site\.\.\." above\. In production, calls failing with `native_api_disabled`: the Native API line in section 2\.$/m);
  // The claim conditions, unchanged.
  for (const rule of [
    'Its tokens carry no origin, so `CLERK_ALLOW_NATIVE_TOKENS` is `"true"` in `apps/web/wrangler.jsonc` for every environment (the pack\'s setup does it), and such a token must also carry an `app` claim equal to `CLERK_NATIVE_APP_CLAIM` there.',
    "The person adds that claim in Clerk (below).",
    "Session claims are per instance, so they can't tell two apps on one instance apart: use one Clerk application per product, or another app's mobile users could call this app's API.",
    "It fails closed: no claim, a different value, or no `CLERK_NATIVE_APP_CLAIM` is the same 401 as no token.",
  ]) assert.ok(phone.includes(rule), `the phone section keeps: ${rule}`);
  // The person's setup step, every step in order, ending with the verification result.
  inOrder(phone, ["Setup step for you · Add the app claim to Clerk's token · about 3 minutes",
    "1. Open https://dashboard.clerk.com/~/sessions with the development instance selected.",
    '2. Under "Customize session token", in the Claims editor, add this line inside the braces,',
    "keeping any claims already there (a comma between them):",
    '"app": "<the CLERK_NATIVE_APP_CLAIM value from apps/web/wrangler.jsonc>"', "3. Click Save.",
    "4. Switch to the production instance (the menu at the top) and do steps 1 to 3 again.",
    'When it worked: signed in on the phone, the app\'s API calls succeed instead of "Sign in to continue".',
    "Stuck? Clerk refreshes a token every 60 seconds: sign out and in again, or wait a minute."], "the setup step");
  // The agent's route keeps the consent condition and keeps every existing claim.
  inOrder(phone, ["An agent can do it with Clerk's CLI instead, after the person's yes, per instance:",
    "`npx clerk@latest config pull --keys session` to see the claims there now",
    "`npx clerk@latest config patch --json '{\"session\":{\"claims\":{\"app\":\"<value>\"}}}'` with every claim already there included in `claims`.",
    "`[U]` whether patch merges or replaces the claims, so keep them all."], "the CLI route");
  // The path is the top through the router, then the phone section: no setup step on it.
  assert.doesNotMatch(top, /## 1\.|```json connect|## Make each key/);
  assert.ok(bytes(top) + bytes(phone) < BEFORE_PHONE_PATH, `the phone path is under ${BEFORE_PHONE_PATH} B (now ${bytes(top) + bytes(phone)})`);
});

test("AC-1913154-1: WHEN reading the troubleshooting list or the production steps THEN each still reaches the phone case", () => {
  // The alternate route: "Why / if it goes wrong" points at the phone section, and keeps the website case.
  assert.match(why, /^- \*\*A mobile app \(the monorepo-expo pack\):\*\* the phone signs in but its app calls fail\? See "A phone signs in, but its app calls fail", next\.$/m);
  assert.match(why, /^- \*\*Signed in on the site but every request says "Sign in to continue":\*\* the site's address isn't in the list\. The Worker log says `clerk_token_refused` \(wrong origin\) or `clerk_no_authorized_party` \(no origin at all\)\. Add the exact origin to `CLERK_AUTHORIZED_PARTIES`\.$/m);
  assert.ok(text.indexOf("\n## Why / if it goes wrong") < text.indexOf("\n## A phone signs in"), "the phone section follows the Why list");
  // Production keeps its Native API line, which the phone section names.
  assert.match(section(text, "2."), /^Mobile app in production: also enable the \*\*Native API\*\* on https:\/\/dashboard\.clerk\.com\/~\/native-applications with the production instance selected, or calls fail with `native_api_disabled`\. `\[V\]`$/m);
  // The setup step appears once: moved, not copied.
  assert.equal(text.split("Setup step for you · Add the app claim").length, 2);
});

test("AC-1913154-1: WHEN the file is rearranged THEN pnpm connect, the key table and every destination still work", () => {
  const provider = parseProvider("clerk", text);
  assert.equal(provider.order, 30);
  assert.equal(provider.lastChecked, "2026-11-23");
  assert.deepEqual(Object.keys(provider.vars).sort(), ["CLERK_JWT_KEY", "CLERK_SECRET_KEY", "VITE_CLERK_PUBLISHABLE_KEY"]);
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Development keys (local, test, previews) · about 5 minutes");
    assert.ok(s.steps.length > 0, `${s.heading} has numbered steps`);
  }
  const keys = section(text, "Make each key");
  for (const name of ["VITE_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "CLERK_JWT_KEY"])
    assert.match(keys, new RegExp(`^\\| \`${name}\``, "m"), `"Make each key" has a row for ${name}`);
  for (const d of [
    "https://clerk.com/docs/cli", "https://clerk.com/docs/guides/development/deployment/expo",
    "https://clerk.com/docs/guides/sessions/customize-session-tokens", "https://dashboard.clerk.com/~/api-keys",
    "https://dashboard.clerk.com/~/sessions", "https://dashboard.clerk.com/~/native-applications", "https://dashboard.clerk.com/~/domains",
    "https://clerk.com/pricing", "`apps/web/wrangler.jsonc`", "`.env.production.local`", "`CLERK_AUTHORIZED_PARTIES`",
    "**Go backend.**", "## Free tier", "## 2. Production keys (only with your own domain)",
  ]) assert.ok(text.includes(d), `clerk.md still names ${d}`);
});
