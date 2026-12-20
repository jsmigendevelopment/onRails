import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3055 slice 2: setup/shadcn.md puts the route for an app that already has shadcn/ui first (ask, verify, the kit
// rules for adding components, the pack follow-up) and stops there. A new app or the agent tools read on. A shorter
// first read must not lose a verification step, a pack condition or a destination.
const SOURCE = ".agents/skills/secrets/setup/shadcn.md";
const COPY = ".claude/skills/secrets/setup/shadcn.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain before this slice), before the stop line.
const BEFORE_BYTES = 3482;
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

test("AC-1913052-1: WHEN the component tooling is installed THEN the first read keeps the verification and pack steps and stops before the vendor's steps", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "shadcn.md has the vendor's steps section");
  // The reader is told where to stop, and when to go on.
  assert.match(first, /^\*\*Where to stop\.\*\* shadcn already set up and no agent tools wanted\? Read to "Follow-up notes for the pack", then stop\. A new app, or a yes to the agent tools: read on\.$/m);
  // The route: already set up, which library for a new app, offer the agent tools.
  const ask = section(first, "Ask first");
  assert.match(ask, /`components\.json` exists\? shadcn is set up: add components, never rerun `init`\. The style is fixed at `init`\. `\[V\]`/);
  assert.match(ask, /New app: which component library\? `init` defaults to Base UI \(`--base base`, preset `base-nova`\); the pack uses Radix \(`--base radix`\)\. Recommend Radix, to match the pack and its lint rules\./);
  assert.match(ask, /Install them\? \(Recommended: the MCP server, yes\.\)/);
  // Every verification step, in order.
  const verify = section(first, "Verify");
  const steps = [
    "`pnpm dlx shadcn@4.23.0 info` reports the framework, Tailwind v4, the base and the aliases.",
    "The component imports from `@/components/ui/<name>`; `pnpm check` passes.",
    "MCP server: `/mcp` shows `shadcn` connected.",
  ];
  let at = 0;
  for (const s of steps) {
    const i = verify.indexOf(s, at);
    assert.ok(i >= 0, `Verify keeps, in order: ${s}`);
    at = i + s.length;
  }
  // The kit rules for adding components to an installed app, with the pack-specific step.
  const kit = section(first, "Kit rules on top");
  assert.match(kit, /```sh\n {2}pnpm dlx shadcn@4\.23\.0 init -t start --base radix\n {2}pnpm dlx shadcn@4\.23\.0 add button\n {2}```/);
  assert.match(kit, /\*\*Pack app: add components the pack's way\*\* \(`stack-tanstack-start`, "adding a shadcn\/ui component"\), then `pnpm check`: lint holds the design tokens and import rules\./);
  assert.match(kit, /\*\*Third-party registries are code from strangers\.\*\* Add one only when the person names it\. Review every file it adds; check each new npm dependency with the `dependencies` skill\./);
  assert.match(kit, /Components use the app's design tokens\. A new colour, radius or font size is the person's call\./);
  assert.match(section(first, "Follow-up notes for the pack"), /No drift: `new-york` is still a valid style, Radix a supported base\. The Base UI default \(`base-nova`\) only matters for new apps\./);
  // Vendor and agent-tool install steps are not in the first read.
  assert.doesNotMatch(first, /@latest|claude mcp add|skills add|mcp init/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the first read is under ${BEFORE_BYTES} B`);
});

test("AC-1913052-1: WHEN setting up a new app or the agent tools THEN the rest keeps the reviewed steps and their kit rules", () => {
  const vendor = section(rest, "The vendor's steps, reviewed");
  const steps = [
    /New project: `npx shadcn@latest init -t start` \(`-t`: `next`, `start`, `vite`, `react-router`, `laravel`, `astro`; the issue's `-t <framework>`\)\. Existing TanStack Start app: `npx shadcn@latest init`\. Both need Tailwind and the `@\/\*` alias first\. `\[V\]`/,
    /Add a component: `npx shadcn@latest add button`\. `\[V\]`/,
    /MCP server: `npx shadcn@latest mcp init --client claude` writes `\.mcp\.json` with `npx shadcn@latest mcp`\. Codex: the entry goes in `~\/\.codex\/config\.toml` by hand\. `\[V\]`/,
    /Registries: `components\.json` under `registries`; the MCP server browses and installs from them\. `\[V\]`/,
    /Skill: `npx skills add shadcn\/ui` \(vercel-labs' `skills` installer\)\. It runs `shadcn info --json` each time to read the project\. `\[V\]`/,
  ];
  for (const re of steps) assert.match(vendor, re);
  const agent = section(rest, "Kit rules for the agent tools");
  assert.match(agent, /\*\*MCP server, on a yes, pinned:\*\* `claude mcp add --scope project shadcn -- pnpm dlx shadcn@4\.23\.0 mcp`\. Not `@latest`: the server would change under the app\. `\.mcp\.json` is an agent-rules file: its pull request is `needs-human`\./);
  assert.match(agent, /\*\*Skill, on a yes, at user scope:\*\* `npx skills add shadcn\/ui --global`\. Never into the repo's `\.agents\/skills`\./);
  assert.match(section(rest, "Sources"), /ui\.shadcn\.com wasn't reached\. `\[U\]` whether the site matches the repo\. `\[U\]` the pinned `mcp` form: the docs show only `@latest`\./);
});

test("AC-1913052-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "[`README.md`](README.md)", "`components.json`", "`src/styles.css`", "`.mcp.json`", "`~/.codex/config.toml`",
    "`@/components/ui/<name>`", "`stack-tanstack-start`", "`dependencies` skill", "`.agents/skills`",
    "`shadcn-ui/ui`, commit `055aa6b`", "`apps/v4/content/docs/installation/tanstack.mdx`", "`(root)/mcp.mdx`",
    "`(root)/skills.mdx`", "`(root)/components-json.mdx`", "`apps/v4/public/schema.json`",
    "`packages/shadcn/src/commands/init.ts`", "`shadcn` 4.23.0",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `shadcn.md still names ${d}`);
  assert.match(text, /^Last checked: 2026-11-23\./m);
});
