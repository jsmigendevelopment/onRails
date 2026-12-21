import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3053 slice 1: providers/supabase.md routes someone setting up only the test project through Walkthrough steps 1 to 4,
// "When it worked" and the recovery ("Why / if it goes wrong", now right after the Walkthrough). The optional parts (the
// free tier, the Supabase CLI and agent skills, the agent's "Make each key" table) moved to the end. A shorter path must
// not lose a required key name, an environment, a step, a destination or the line between required and optional CLI.
const SOURCE = ".agents/skills/secrets/providers/supabase.md";
const COPY = ".claude/skills/secrets/providers/supabase.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain ea94b82e (the file unchanged since 42d8d9313, 4,660 B): with no route, the reader went through the whole
// file, since "Make each key" sat before the Walkthrough and the optional CLI section before "Why"; the agent on Full read
// the top and the key table, 2,071 B.
const BEFORE_WHOLE = 4660;
const BEFORE_FULL = 2071;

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
const top = text.slice(0, text.indexOf("\n## "));
const walk = section(text, "Walkthrough");
const why = section(text, "Why / if it goes wrong");
const cli = section(text, "Supabase CLI and agent skills");
const keys = section(text, "Make each key");
const step = (n) => walk.slice(walk.indexOf(`\n${n}. `), walk.indexOf(n === 5 ? "\nWhen it worked:" : `\n${n + 1}. `));
const done = walk.slice(walk.indexOf("\nWhen it worked:"));
const testPath = top + step(1) + step(2) + step(3) + step(4) + done + why;

test("AC-1913031-1: WHEN setting up only a test project THEN the path names the keys and environments and skips the optional CLI", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(top, /^\*\*Setting up only the test project\?\*\* Walkthrough steps 1 to 4: the test project, its `app-db-test` Hyperdrive config and its migration\. Then "When it worked"\. Skip step 5: production is the person's\. Something fails: "Why \/ if it goes wrong", right after the Walkthrough\. Then stop\. Optional, and not part of test setup: "Free tier", "Supabase CLI and agent skills" \(local dev\) and "Make each key" \(an agent making the key in the browser, `secrets`, "Keys on Full"\), all at the end\.$/m);
  // Required key names and the two environments, on the path.
  inOrder(top, ["the Worker uses the `HYPERDRIVE` binding.", "DATABASE_URL   secret; never in the Worker, never in a file the agent opens",
    "Test and production are two Supabase projects and two Hyperdrive configs.",
    "**No `pnpm connect` block, on purpose.** `DATABASE_URL` lives only in your shell for a migration, and the Hyperdrive id isn't secret"], "the top");
  // The required steps for test, with their CLI (wrangler, pnpm db:migrate) and destinations.
  inOrder(step(1), ["1. Create a project: https://supabase.com/dashboard/new", "Save the database password in your password manager"], "step 1");
  inOrder(step(2), ["**Connect**", "**Session pooler**", "Percent-encode `&`, `#`, `?` or spaces in it.",
    "postgresql://postgres.[PROJECT-REF]:[YOUR-DATABASE-PASSWORD]@[POOLER-HOST]:5432/postgres"], "step 2");
  inOrder(step(3), ["3. Make the Hyperdrive config, in your own terminal (the string never goes in chat or in a file the agent reads)",
    'pnpm exec wrangler hyperdrive create app-db-test --connection-string="<the string>"',
    "Give the agent the **id** it prints (not secret). It goes in `wrangler.jsonc`."], "step 3");
  inOrder(step(4), ["4. Migrate once, in your own terminal:", 'DATABASE_URL="<the string>" pnpm db:migrate'], "step 4");
  assert.match(done, /^\nWhen it worked: `pnpm exec wrangler hyperdrive list` shows the config, and the deployed app's notes page loads data\./);
  inOrder(why, ["**Session pooler, port 5432, not the transaction pooler on 6543.**", "**Password with `@` or `#` fails to connect:**",
    "**Forgot the password:**", "so update Hyperdrive too.", "**Test and production share a project:** don't."], "Why / if it goes wrong");
  // Production stays the person's, in step 5, off the test path.
  assert.match(step(5), /^\n5\. Repeat 1 to 4 for production, with its own project and `app-db-production`\. Production is on the always-stop list: the person runs it\./);
  // The optional CLI, the key table and production are off the path, and sit after "Why".
  assert.doesNotMatch(testPath, /supabase start|agent skills, a plugin|## Make each key|## Free tier|app-db-production/);
  assert.ok(text.indexOf("\n## Why / if it goes wrong") > text.indexOf("\nWhen it worked:"), "Why follows the Walkthrough");
  for (const later of ["\n## Free tier", "\n## Supabase CLI and agent skills", "\n## Make each key"])
    assert.ok(text.indexOf(later) > text.indexOf("\n## Why / if it goes wrong"), `${later.trim()} comes after Why`);
  // Measured on this change: 3,493 B (top, steps 1 to 4, "When it worked", "Why"), against 4,660 B before.
  assert.ok(bytes(testPath) < BEFORE_WHOLE, `the test-only path is under ${BEFORE_WHOLE} B`);
  assert.ok(bytes(testPath) <= 3500, `the test-only path is at most 3,500 B (now ${bytes(testPath)})`);
});

test("AC-1913031-1: WHEN the file is reordered THEN the optional CLI, the agent's table and every destination still work", () => {
  // No connect block, on purpose: pnpm connect skips this provider before and after.
  assert.equal(parseProvider("supabase", text), null);
  inOrder(cli, ["`supabase start` (Docker) serves Postgres on `127.0.0.1:54322`", "`localConnectionString`",
    "Supabase publishes agent skills, a plugin and an MCP server.", "[`../setup/supabase.md`](../setup/supabase.md). Install only on a yes."], "the CLI section");
  assert.match(keys, /^\| `DATABASE_URL` \| https:\/\/supabase\.com\/dashboard\/project\/_\?showConnect=true&method=session \| Pick the test project; production is the person's go-ahead first\./m);
  assert.match(keys, /A third project needs a paid plan: a 🛑\./);
  assert.match(section(text, "Free tier"), /Two free projects across the orgs you own or admin\. Paused projects don't count\./);
  // The agent on Full reads the top and the table: before plus the route line.
  const fullPath = top + keys;
  assert.ok(bytes(fullPath) <= BEFORE_FULL + 500, `the Full path is at most ${BEFORE_FULL} B plus the route line (now ${bytes(fullPath)})`);
  for (const d of ["https://supabase.com/docs/guides/database/connecting-to-postgres", "https://supabase.com/docs/guides/platform/billing-on-supabase",
    "https://supabase.com/docs/guides/ai-tools/ai-skills",
    "https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/",
    "`supabase/supabase`", "`cloudflare/cloudflare-docs`", "https://supabase.com/dashboard/new", "https://supabase.com/dashboard"])
    assert.ok(text.includes(d), `supabase.md still names ${d}`);
  // Same bytes apart from the route line: nothing dropped in the move.
  const route = top.match(/^\*\*Setting up only the test project\?\*\*.*\n\n/m)[0];
  assert.equal(bytes(text) - bytes(route), BEFORE_WHOLE, "only the route line was added");
});
