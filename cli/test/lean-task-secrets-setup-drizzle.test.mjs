import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3055 slice 1: setup/drizzle.md puts the route for an app that already has Drizzle first (ask, verify, the kit rules
// that hold on 0.x, the pack follow-up) and stops there. Installing Drizzle or its agent tools reads on. A shorter
// first read must not lose a verification step, a pack condition or a destination.
const SOURCE = ".agents/skills/secrets/setup/drizzle.md";
const COPY = ".claude/skills/secrets/setup/drizzle.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 1b3adce6), before the stop line.
const BEFORE_BYTES = 3849;
const VENDOR = "\n## The vendor's steps, reviewed\n";

const text = read(SOURCE);
const cut = text.indexOf(VENDOR);
const first = text.slice(0, cut);
const rest = text.slice(cut);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};

test("AC-1913051-1: WHEN the ORM is installed THEN the first read keeps every verification step and pack follow-up and stops before the install steps", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "drizzle.md has the vendor's steps section");
  // The reader is told where to stop, and when to go on.
  assert.match(first, /^\*\*Where to stop\.\*\* Drizzle already installed and no agent tools wanted\? Read to "Follow-up notes for the pack", then stop\. Installing Drizzle, or a yes to the agent tools: read on\.$/m);
  // The route: is it installed, which database, offer the agent tools.
  const ask = section(first, "Ask first");
  assert.match(ask, /Is Drizzle already in the app\? Check `package\.json` and the lockfile\. In a pack app, skip to the agent tools\./);
  assert.match(ask, /Which database\? Pick the matching "Get started" page on orm\.drizzle\.team\. D1 in the pack\./);
  assert.match(ask, /Install them\? \(Recommended: not yet, while the app is on 0\.x\.\)/);
  // Every verification step, in order.
  const verify = section(first, "Verify");
  const steps = [
    "`pnpm exec drizzle-kit --version` prints the pinned version.",
    "`pnpm db:generate` writes SQL to `migrations/`; `pnpm check:migrations` passes.",
    "With the MCP server: `/mcp` in Claude Code shows `drizzle` connected with its tools.",
  ];
  let at = 0;
  for (const s of steps) {
    const i = verify.indexOf(s, at);
    assert.ok(i >= 0, `Verify keeps, in order: ${s}`);
    at = i + s.length;
  }
  // The kit rules that hold for an installed 0.x app, with the pack-specific conditions.
  const kit = section(first, "Kit rules on top");
  assert.match(kit, /\*\*Stay on the stable 0\.x line\*\* until 1\.0 is released \(decision 256-1\)\. A 1\.0 upgrade is its own issue\./);
  assert.match(kit, /\*\*No `d1-http` driver credentials\.\*\* [^\n]*The pack generates SQL and `wrangler d1 migrations apply` runs it, so no token\./);
  assert.match(kit, /Tables follow `guide\/app-conventions\.md` \(snake_case plurals, `created_at`, forward-only migrations\)\. In a pack app, copy the nearest `\*\.table\.ts`, run `pnpm db:generate` and commit the SQL\./);
  assert.match(section(first, "Follow-up notes for the pack"), /Re-check when 1\.0 is stable, as its own issue\./);
  // Install and agent-tool steps are not in the first read.
  assert.doesNotMatch(first, /pnpm add|claude mcp add|drizzle-kit skills|agent-setup\/prompt\.md|On 1\.0 rc/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the first read is under ${BEFORE_BYTES} B`);
});

test("AC-1913051-1: WHEN installing Drizzle or its agent tools THEN the rest keeps the reviewed steps and their kit rules", () => {
  const steps = [
    /Never follow the live URL\. The reviewed copy:/,
    /Agent tools only\. It never changes the schema, config, migrations or the database\. `\[V\]`/,
    /\*\*Needs `drizzle-orm@rc` and `drizzle-kit@rc` \(1\.0\.0-rc\.6, published 2026-11-20\)\.\*\* On 0\.x it says to stop: upgrading is a separate task\./,
    /`pnpm exec drizzle-kit skills` runs vercel-labs' third-party `skills` installer/,
    /`claude mcp add --transport stdio --scope project drizzle -- npx --no-install drizzle-kit mcp` \(writes `\.mcp\.json`\)/,
    /Codex: a `\[mcp_servers\.drizzle\]` entry in the project's `\.codex\/config\.toml`\./,
    /Verify by listing the server's tools\. Never call a migration tool to test the connection\./,
    /```sh\npnpm add -E drizzle-orm@0\.45\.4\npnpm add -D -E drizzle-kit@0\.31\.11\n```/,
  ];
  for (const re of steps) assert.match(section(rest, "The vendor's steps, reviewed"), re);
  const agent = section(rest, "Kit rules for the agent tools");
  assert.match(agent, /\*\*On 1\.0 rc, skills:\*\* the installer asks for agent and scope\. Pick user scope; project scope writes into `\.agents\/skills`, the kit's folder\./);
  assert.match(agent, /\*\*On 1\.0 rc, MCP:\*\* pnpm form: `claude mcp add --transport stdio --scope project drizzle -- pnpm exec drizzle-kit mcp`\. `\.mcp\.json` is an agent-rules file: its pull request is `needs-human`\./);
  assert.match(agent, /\*\*The MCP server can write migration files and change the database its config points at\.\*\* Local D1 only\. Migrations reach test and production through `pnpm deploy:test` and `pnpm deploy:production`, never chat\./);
  assert.match(section(rest, "Sources"), /orm\.drizzle\.team itself wasn't reached\. `\[U\]`/);
});

test("AC-1913051-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "[`README.md`](README.md)", "orm.drizzle.team", "https://orm.drizzle.team/agent-setup/prompt.md", "`drizzle.config.ts`",
    "`package.json`", "`.mcp.json`", "`.codex/config.toml`", "`.agents/skills`", "`guide/app-conventions.md`", "`migrations/`",
    "decision 256-1", "`drizzle-team/drizzle-orm-docs`, commit `fb09abd`", "`public/agent-setup/prompt.md`",
    "`src/content/docs/drizzle-kit-skills.mdx`", "`drizzle-kit-mcp.mdx`", "`get-started/d1-new.mdx`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `drizzle.md still names ${d}`);
  assert.match(text, /^Last checked: 2026-11-23\./m);
});
