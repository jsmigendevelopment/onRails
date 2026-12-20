import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3068 slice 1: at `join` step 9 the project already has its test settings. The path is join/references/keys-and-accounts.md,
// with `secrets` open. A shorter reference must keep the name-only key checks, the Node and Go routes, the 🛑 for each missing
// key, and the account question as a separate, optional choice that is not part of key setup.
const SOURCE = ".agents/skills/join/references/keys-and-accounts.md";
const COPY = ".claude/skills/join/references/keys-and-accounts.md";
const url = (p) => new URL(`../../${p}`, import.meta.url);
const read = (p) => readFileSync(url(p), "utf8");
// The whole file on 42d8d9313 (and on aimain 0ba577c5).
const BEFORE_BYTES = 1353;

const text = read(SOURCE);
const join = read(".agents/skills/join/SKILL.md");
const secrets = read(".agents/skills/secrets/SKILL.md");
const step = (doc, n) => {
  const i = doc.search(new RegExp(`^${n}\\. `, "m"));
  assert.ok(i >= 0, `no step ${n}`);
  const j = doc.slice(i + 1).search(/^(\d+\. |## )/m);
  return doc.slice(i, j < 0 ? doc.length : i + 1 + j);
};
const bullet = (label) => {
  const line = text.split("\n").find((l) => l.startsWith(`- **${label}**`));
  assert.ok(line, `${SOURCE} keeps the ${label} bullet`);
  return line;
};
const inOrder = (doc, parts, label) => {
  let at = 0;
  for (const p of parts) {
    const i = doc.indexOf(p, at);
    assert.ok(i >= 0, `${label} keeps, in order: ${p}`);
    at = i + p.length;
  }
};

test("AC-1913171-1: WHEN the project already has the test settings THEN the key path keeps the name-only checks, both routes and the blocker", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The caller loads this reference at step 9 only, before building, with `secrets`.
  assert.match(step(join, 9), /^9\. \*\*Keys and accounts\.\*\* Before any building, open `secrets` and `references\/keys-and-accounts\.md` now/);
  assert.match(text, /^Read at `join` step 9, before any building, with `secrets` open\.$/m);
  const keys = bullet("Keys.");
  inOrder(keys, [
    "the keys the test deploy needs and the missing ones (by name only)",
    "Offer to wire the missing ones now",
    "if `package.json` has a `connect` script, let the person run `pnpm connect` in their own terminal",
    "`pnpm connect --dry-run` shows what's set, by name",
    "A Go service (`go.mod`, on Cloud Run) has no `pnpm connect`",
    "the person signs in with `gcloud auth login` in their own terminal and pastes each value into a git-ignored file",
    "`push-secrets.mjs --dry-run --cloud-run` shows what's missing, by name",
    'to "Waiting on you" in `docs/state.md` as a 🛑 blocker for the deploy',
    'On Full, don\'t offer: run "Keys on Full" in `secrets` for each missing key, and park what only the person can do (a sign-in, a paste).',
  ], "Keys bullet");
  // Destinations resolve: the push script exists and `secrets` has the "Keys on Full" section.
  assert.ok(existsSync(url(".agents/skills/secrets/scripts/push-secrets.mjs")), "push-secrets.mjs exists");
  assert.match(secrets, /^#+ Keys on Full/m, "`secrets` has a Keys on Full section");
  // Key setup never asks about accounts.
  assert.ok(!/account/i.test(keys.replace("a sign-in", "")), "the Keys bullet does not mix in the account question");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the reference is under ${BEFORE_BYTES} B`);
});

test("AC-1913171-1: WHEN the account question comes up THEN it stays a separate optional choice with its route and the Full rule", () => {
  const accounts = bullet("Other accounts?");
  assert.ok(text.indexOf("- **Keys.**") < text.indexOf("- **Other accounts?**"), "keys come before the account question");
  inOrder(accounts, [
    "**Other accounts?** Not a key.",
    "Ask once whether the person uses more than one Claude or Codex account, and which projects or jobs belong to each.",
    'On a yes, give one "Setup step for you" per account to sign it in from their terminal, then write `[accounts]` in the profile.',
    "`routing`'s `references/accounts.md` has the questions, the verified commands and the rule: a fixed split by job or project.",
    "On Full, don't ask: use `[accounts]` from the profile, or none, and say which in the FYI.",
  ], "Other accounts bullet");
  assert.ok(!/key/i.test(accounts.replace("Not a key.", "")), "the account question carries no key setup");
  assert.ok(existsSync(url(".agents/skills/routing/references/accounts.md")), "routing's accounts reference exists");
});
