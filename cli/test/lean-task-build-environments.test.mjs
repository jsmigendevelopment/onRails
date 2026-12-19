import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3051 slice 3: build/references/environments.md opens with a route. Adding a setting that isn't secret reads the
// opening, then sections 1, 3, 6, 7 and 8, and stops; a secret reads 4 and 11 too. The file's master is
// guide/environments.md (scripts/sync-copies.mjs), so all three must match. A shorter read must not lose a step of
// "Adding a variable", the committed-config destination, or the separate environment and secret rules.
const MASTER = "guide/environments.md";
const SOURCE = ".agents/skills/build/references/environments.md";
const COPY = ".claude/skills/build/references/environments.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 57f67e9e), which every caller read before the route.
const BEFORE_BYTES = 7809;

const text = read(SOURCE);
const bytes = (s) => Buffer.byteLength(s, "utf8");
// GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens.
const anchor = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
const sections = new Map(
  [...text.matchAll(/^## (.+)$/gm)].map((m, i, all) => [anchor(m[1]), text.slice(m.index, all[i + 1]?.index ?? text.length)]),
);
const opening = text.slice(0, text.indexOf("\n## ") + 1);
const route = opening.split("\n").find((l) => l.startsWith("**Where to stop.**")) ?? "";
const links = (s) => [...s.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
const clause = (start) => route.slice(route.indexOf(start)).split(/(?<=\.) /)[0];
const nonsecret = links(clause("Adding a setting"));
const secret = links(clause("A secret:"));
const body = (ids) => ids.map((id) => sections.get(id) ?? "").join("");

test("AC-1913013-1: WHEN adding an ordinary setting THEN the route reaches committed config and every step of adding a variable", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.equal(read(MASTER), text, `${SOURCE} is a synced copy of ${MASTER}`);
  assert.match(route, /^\*\*Where to stop\.\*\* Adding a setting that isn't secret\? Read sections .+, then stop\./);
  assert.deepEqual(nonsecret, ["1-four-environments", "3-settings-that-arent-secret-go-in-committed-config",
    "6-one-typed-validated-env-schema", "7-envexample-lists-every-variable", "8-adding-a-variable"]);
  for (const id of links(route)) assert.ok(sections.has(id), `the route's #${id} is a heading in the file`);
  const path = body(nonsecret);
  // The destination: committed config per environment, in review with history, and the Go form.
  assert.match(path, /A setting safe to read in public \(an app name, a flag's default, a public URL, a Clerk publishable key\) goes in committed config per environment, such as `vars` under each `env` in `wrangler\.jsonc`, so it shows in review with history\./);
  assert.match(path, /A Go service sets every variable on every deploy \(plain ones on the Cloud Run service\): a new revision keeps the old values, so a variable left out stays as it was\./);
  // Every step of adding a variable, in order, in one pull request.
  const add = sections.get("8-adding-a-variable");
  assert.match(add, /One pull request, all four, or the next deploy or teammate breaks:/);
  const steps = [
    "1. the line in `.env.example` (section 7);",
    "2. the entry in `lib/env.ts` (a Go service: the `Config` struct field);",
    "3. the docs: `docs/stack.md` for a new service, and the module's doc;",
    "4. a setting that isn't secret: its value in committed config per environment (section 3).",
  ];
  let at = 0;
  for (const s of steps) {
    const i = add.indexOf(s, at);
    assert.ok(i >= 0, `Adding a variable keeps, in order: ${s}`);
    at = i + s.length;
  }
  assert.match(add, /A test checks that `\.env\.example` and the schema \(Go: the struct\) list the same names\./);
  // What steps 1 and 2 need: the line's format and scope, and the schema's markings and failure.
  assert.match(path, /scope: local,test,production · secret: yes/);
  assert.match(path, /`scope` lists `local`, `test` and `production`; previews use the test values\./);
  assert.match(path, /The schema marks each variable secret or public, server-only or client-safe\./);
  assert.match(path, /fails startup \*\*naming the variable, never its value:\*\* `Missing env: CLERK_SECRET_KEY`/);
  assert.match(path, /\]\(app-conventions-go\.md#16-environment-variables\)/);
});

test("AC-1913013-1: WHEN the route skips sections THEN the separate environment and secret rules stay on it", () => {
  const path = body(nonsecret);
  // The environments stay separate on the nonsecret path: who deploys each, and production stays with the person.
  for (const env of ["**local**", "**test**", "**preview**", "**production**"]) assert.ok(path.includes(`| ${env} |`), `section 1 lists ${env}`);
  assert.match(path, /\| \*\*production\*\* \| the real app with real users \| the session, only after the person's yes \| production keys, only in the host \|/);
  assert.match(path, /\*\*Agents get test keys only\.\*\* Production keys and settings stay with the person \(the always-stop list in `AGENTS\.md`\)/);
  // The alternate path: a secret goes on to the secret stores and the person's checklist.
  assert.deepEqual(secret, ["4-secrets-live-only-in-secret-stores", "11-how-agents-get-a-value-from-the-person"]);
  const secrets = body(secret);
  assert.match(secrets, /\*\*Runtime secrets:\*\* the host's store, `npx wrangler secret put NAME --env test`\. A Go service: Secret Manager\./);
  assert.match(secrets, /Never in the repo, committed config, a log, an error, the client bundle or a command-line argument/);
  assert.match(secrets, /Never a `VITE_` prefix: it ships to every browser\./);
  assert.match(secrets, /\*\*Only through the `secrets` skill's checklist, never in chat\.\*\*/);
  // The rest of the file stays reachable from the route.
  assert.match(route, / Access, rotation, onboarding: sections 5, 9 and 10\.$/);
  // Every section the file had before is still a heading, so links by anchor or "section N" still land.
  assert.deepEqual([...sections.keys()], ["1-four-environments", "2-each-developer-has-their-own-envlocal",
    "3-settings-that-arent-secret-go-in-committed-config", "4-secrets-live-only-in-secret-stores", "5-who-can-open-each-environment",
    "6-one-typed-validated-env-schema", "7-envexample-lists-every-variable", "8-adding-a-variable", "9-rotating-a-key",
    "10-onboarding-a-new-teammate", "11-how-agents-get-a-value-from-the-person"]);
});

test("AC-1913013-2 support: WHEN replaying either path THEN it reads fewer UTF-8 bytes than the whole file did", () => {
  const nonsecretRead = bytes(opening) + bytes(body(nonsecret));
  const secretRead = nonsecretRead + bytes(body(secret));
  assert.ok(nonsecretRead < BEFORE_BYTES, `a nonsecret setting reads ${nonsecretRead} B, under ${BEFORE_BYTES} B`);
  assert.ok(secretRead < BEFORE_BYTES, `a secret reads ${secretRead} B, under ${BEFORE_BYTES} B`);
});
