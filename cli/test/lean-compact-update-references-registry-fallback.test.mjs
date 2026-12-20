// #3253 slice 2: references/registry-fallback.md, recovering the installed CLI when npx can't reach the registry, says
// the same in fewer bytes. The test walks a realistic prompt and a nearby alternative (an update on Full as a pull
// request) through the entry file's References table, in both host copies, from the repo source, and checks that the
// provider order, the project-path exclusion, the temporary dry run and the version caveat survive.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "update";
const REF = "references/registry-fallback.md";
const FULL_PR = "references/full-pr.md";
// UTF-8 bytes of references/registry-fallback.md on aimain before #3253 slice 2 (dd4b7531), the same on both hosts.
const REF_BYTES_BEFORE = 1164;

const read = (host, path) => readFileSync(`${ROOT}${host}/${SKILL}/${path}`, "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

// The providers, first match wins: their order is the rule.
const PROVIDERS = [
  "1. `${CLAUDE_PLUGIN_ROOT}`, if it shows a real path (Codex and a project's copy of this skill leave the `$` and braces);",
  "2. the `installPath` of `core@onrails` in `~/.claude/plugins/installed_plugins.json` (Claude Code; under `$CLAUDE_CONFIG_DIR/plugins` when set);",
  "3. the newest version folder in `~/.codex/plugins/cache/onrails/or/` (Codex; under `$CODEX_HOME` when set).",
];
// Everything the reader needs, in the order it acts on it.
const STEPS = [
  "# When npx can't reach the registry",
  "`ask`",
  "run the installed plugin's own CLI instead",
  "first match wins",
  ...PROVIDERS,
  "Never use a folder inside the project, whatever these say, nor the update `SKILL.md`'s folder",
  "\"No plugin installed\" 🛑 blocker",
  "new temp folder outside the project",
  "`(cd \"$(mktemp -d /tmp/onrails-update.XXXXXX)\" && node \"<plugin folder>/cli/bin/cli.mjs\" update \"<project root>\" --all --dry-run)`",
  "Say it brings only the kit this plugin carries, not the newest release.",
  "Steps 3 and 4 go on with this command in place of npx.",
];

/** The References table rows of the entry file, as [path, load when]. */
const references = (entry) =>
  [...entry.slice(entry.indexOf("\n## References")).matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);

const PROMPTS = [
  { prompt: "/update: npx says ENOTFOUND registry.npmjs.org, and ask's ladder didn't help", match: "can't reach the registry", loads: [REF] },
  { prompt: "Build \"Update onRails to 0.9.1\": we're on Full and plan said pr", match: "on Full as a pull request", loads: [FULL_PR] },
];
const routes = (entry, { match }) => references(entry).filter(([, when]) => when.includes(match)).map(([path]) => path);

/** Problems with the fallback path, or [] when the reader can act on it safely. */
function problems(ref) {
  const out = [];
  let at = -1;
  for (const line of STEPS) {
    const next = ref.indexOf(line, at + 1);
    if (next < 0) out.push(`missing: ${line}`);
    else at = next;
  }
  if (/node "<plugin folder>\/cli\/bin\/cli\.mjs" update "<project root>" --all\)/.test(ref)) out.push("runs without --dry-run");
  if (/mktemp -d\)/.test(ref)) out.push("bare mktemp -d");
  return out;
}

test("AC-12-2: WHEN the normal update lookup fails THEN the provider order, project-path exclusion, temporary dry run and version caveat survive", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    for (const p of PROMPTS) assert.deepEqual(routes(entry, p), p.loads, `${host} · ${p.prompt}`);
    assert.deepEqual(problems(read(host, REF)), [], `${host}: the fallback path is complete`);
  }
});

test("AC-12-2 nearby alternative: npx works or no plugin is installed, so the entry needs no fallback lookup", () => {
  for (const host of HOSTS) {
    const entry = read(host, "SKILL.md");
    assert.match(entry, /climb "Try before you block" in `ask` first\. Still blocked\? Load `references\/registry-fallback\.md`/);
    assert.match(entry, /No plugin installed\? There's no fallback: it's a 🛑 blocker/);
    assert.doesNotMatch(entry, /installed_plugins\.json|CLAUDE_PLUGIN_ROOT|cli\/bin\/cli\.mjs/, `${host}: no eager copy of the lookup`);
  }
});

test("AC-12-2: the fallback task reads fewer UTF-8 bytes than the aimain baseline, separate from startup", () => {
  for (const host of HOSTS) {
    const entry = bytes(read(host, "SKILL.md"));
    const ref = bytes(read(host, REF));
    assert.ok(ref < REF_BYTES_BEFORE, `${host}/${SKILL}/${REF}: ${REF_BYTES_BEFORE} B before, ${ref} after`);
    assert.ok(entry + ref < entry + REF_BYTES_BEFORE, `${host}: task ${entry + REF_BYTES_BEFORE} B before, ${entry + ref} after`);
  }
});

test("AC-12-2: both host copies of the reference are identical", () => {
  assert.equal(read(HOSTS[1], REF), read(HOSTS[0], REF));
});

test("AC-12-2 catches: a shorter path that drops a rule, reorders the providers, or runs without the dry run", () => {
  const ref = read(HOSTS[0], REF);
  for (const line of STEPS) {
    const shorter = ref.replace(line, "");
    assert.ok(bytes(shorter) < bytes(ref));
    assert.ok(problems(shorter).some((p) => p.startsWith("missing:")), `dropping "${line}" is caught`);
  }
  const swapped = ref.replace(PROVIDERS[0], "\u0000").replace(PROVIDERS[2], PROVIDERS[0]).replace("\u0000", PROVIDERS[2]);
  assert.notEqual(swapped, ref);
  assert.ok(problems(swapped).length > 0, "a changed provider order is caught");
  assert.ok(problems(ref.replace(" --all --dry-run)", " --all)")).includes("runs without --dry-run"), "a real run is caught");
});

test("AC-12-2 catches: differing host copies", () => {
  const ref = read(HOSTS[0], REF);
  const drifted = ref.replace("first match wins", "any match");
  assert.notEqual(drifted, ref);
  assert.throws(() => assert.equal(drifted, ref));
});
