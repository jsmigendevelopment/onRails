// #955 with #968: saved `gh ... --json` output has no edit metadata, so trust.mjs withholds every body in it (AC-955-9).
// edit-data.mjs asks GraphQL for lastEditedAt and editor by node ID and writes them in, so the documented
// `edit-data.mjs | trust.mjs - --owner <owner> --json` pipeline keeps showing an unedited owner comment and keeps
// withholding anything an outside account edited. Logins are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, safeEnv, tmp, unixOnly } from "./helpers.mjs";

const scripts = (name) => fileURLToPath(new URL(`../../.agents/skills/ask/scripts/${name}`, import.meta.url));
const OWNER = { login: "acme-owner", is_bot: false };
const STRANGER = { login: "stranger", is_bot: false };

// What `gh issue list --json id,number,body,author,comments` prints: node IDs, authors and bodies, no edit fields.
const record = (id, author, body) => ({ id, author, body });
const saved = () => [{
  ...record("I_7", OWNER, "Owner's issue body"), number: 7,
  comments: [
    record("IC_plain", OWNER, "Unedited owner comment"),
    record("IC_stranger_edit", OWNER, "Owner comment a stranger edited"),
    record("IC_owner_edit", OWNER, "Owner comment the owner edited"),
    record("IC_changed", OWNER, "Body gh read"),
    record("IC_unknown", OWNER, "GraphQL has no answer for this"),
    { author: OWNER, body: "No node ID at all" },
    record("IC_outsider", STRANGER, "Outsider text"),
  ],
}];

// GraphQL's answer by node ID. A node missing from the table is missing from the reply.
const GRAPH = {
  I_7: { lastEditedAt: null, editor: null },
  IC_plain: { lastEditedAt: null, editor: null },
  IC_stranger_edit: { lastEditedAt: "2026-11-27T10:00:00Z", editor: { login: "stranger", __typename: "User" } },
  IC_owner_edit: { lastEditedAt: "2026-11-27T10:00:00Z", editor: { login: "acme-owner", __typename: "User" } },
  IC_changed: { body: "A newer body", lastEditedAt: null, editor: null },
  IC_outsider: { lastEditedAt: null, editor: null },
};

function setup() {
  const dir = tmp("edit-data-");
  for (const d of ["bin", "empty", "home", "work"]) mkdirSync(join(dir, d));
  const bodies = new Map(saved().flatMap((r) => [r, ...r.comments]).filter((r) => r.id).map((r) => [r.id, r.body]));
  fake(join(dir, "bin"), "gh", `#!/usr/bin/env node
const argv = process.argv.slice(2);
const at = argv.indexOf("--hostname");
if (at >= 0) argv.splice(at, 2);
const args = argv.join(" ");
if (args === "api repos/acme/app --jq .owner.login") { console.log("acme-owner"); process.exit(0); }
if (args !== "api graphql --input -") process.exit(1);
const { variables } = JSON.parse(process.getBuiltinModule("node:fs").readFileSync(0, "utf8"));
const graph = ${JSON.stringify(GRAPH)};
const bodies = new Map(${JSON.stringify([...bodies])});
const nodes = variables.ids.filter((id) => graph[id]).map((id) => ({ id, body: bodies.get(id), ...graph[id] }));
console.log(JSON.stringify({ data: { nodes } }));
`);
  return dir;
}

const env = (dir) => safeEnv({ HOME: join(dir, "home"), GH_HOST: undefined, GIT_CEILING_DIRECTORIES: dir, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: [join(dir, "bin")] });
const node = (dir, script, args, input) => spawnSync(process.execPath, [scripts(script), ...args], { encoding: "utf8", cwd: join(dir, "work"), env: env(dir), input });

test("#955 with #968: saved gh output without edit data shows nothing, with it the documented pipeline works", unixOnly, () => {
  const dir = setup();
  const bare = node(dir, "trust.mjs", ["-", "--owner", "acme-owner", "--json"], JSON.stringify(saved()[0]));
  assert.equal(bare.status, 0, bare.stderr);
  assert.ok(JSON.parse(bare.stdout).every((i) => i.trust === "hostile"), "no edit metadata, no body");

  const enriched = node(dir, "edit-data.mjs", ["--repo", "acme/app"], JSON.stringify(saved()[0]));
  assert.equal(enriched.status, 0, enriched.stderr);
  const out = node(dir, "trust.mjs", ["-", "--owner", "acme-owner", "--json"], enriched.stdout);
  assert.equal(out.status, 0, out.stderr);
  const trust = JSON.parse(out.stdout);
  assert.deepEqual(trust.map((i) => i.trust), [
    "trusted", // the issue itself
    "agent", // unedited owner comment: the shared owner login is agent output (#2095)
    "hostile", // an outside account edited it
    "agent", // the owner edited it
    "hostile", // the body changed after gh read it
    "hostile", // GraphQL had no answer
    "hostile", // no node ID to ask about
    "hostile", // an outsider's own comment
  ]);
  assert.equal(trust[1].body, "Unedited owner comment");
  assert.ok(trust.filter((i) => i.trust === "hostile").every((i) => !("body" in i)));
  assert.doesNotMatch(out.stdout, /stranger edit|Outsider text|newer body/);
});

test("#955 with #968: edit-data changes only the edit fields and fails closed without GitHub", unixOnly, () => {
  const dir = setup();
  const input = saved()[0];
  const ok = node(dir, "edit-data.mjs", ["--repo", "acme/app"], JSON.stringify(input));
  const after = JSON.parse(ok.stdout);
  assert.equal(after.comments[5].editor, undefined, "a record with no node ID gets nothing");
  assert.equal(after.comments[4].editor, undefined, "a record GraphQL did not answer gets nothing");
  assert.equal(after.comments[3].editor, undefined, "a body that changed gets nothing");
  const strip = (record) => JSON.stringify(record, (key, value) => (key === "editor" || key === "lastEditedAt" ? undefined : value));
  assert.equal(strip(after), strip(input));

  const noGh = spawnSync(process.execPath, [scripts("edit-data.mjs"), "--repo", "acme/app"], {
    encoding: "utf8", cwd: join(dir, "work"), input: JSON.stringify(input), env: { ...env(dir), PATH: join(dir, "empty") },
  });
  assert.equal(noGh.status, 0, "an unreachable GitHub adds nothing, so every body stays withheld");
  assert.ok(JSON.parse(noGh.stdout).comments.every((c) => c.editor === undefined));
  const bad = node(dir, "edit-data.mjs", ["--repo", "acme/app"], "{");
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
});

// AC-955-9: a documented edit-data.mjs pipe never prints raw GitHub bodies into the agent's context. Each one
// saves to a file (`> <file>`) or feeds a check script that prints only gap lines.
test("AC-955-9: every documented edit-data.mjs pipe in a skill writes to a file or feeds a check script", () => {
  const root = fileURLToPath(new URL("../../.agents/skills/", import.meta.url));
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : name.endsWith(".md") ? [path] : [];
  });
  const pipe = /\| node \.agents\/skills\/ask\/scripts\/edit-data\.mjs(?<rest>[^\n`]{0,70})/g;
  let seen = 0;
  for (const file of walk(root)) {
    for (const m of readFileSync(file, "utf8").matchAll(pipe)) {
      seen += 1;
      assert.match(m.groups.rest, /^( --repo \S+)? (> |\| node \.agents\/skills\/issues\/scripts\/check-)/, `${file}: ${m[0]}`);
    }
  }
  assert.ok(seen >= 10, `expected to see the documented pipes, saw ${seen}`);
  for (const [skill, needle] of [
    ["back", "gh pr view <n> --json id,comments | node .agents/skills/ask/scripts/edit-data.mjs > <file>"],
    ["coordinate/references/checks.md", "gh issue view <n> --json id,number,title,body,author,comments | node .agents/skills/ask/scripts/edit-data.mjs > <file>"],
    ["coordinate/references/checks.md", "gh pr view <n> --json id,comments | node .agents/skills/ask/scripts/edit-data.mjs > <file>"],
  ]) assert.ok(readFileSync(join(root, skill.endsWith(".md") ? skill : join(skill, "SKILL.md")), "utf8").includes(needle), `${skill}: ${needle}`);
});
