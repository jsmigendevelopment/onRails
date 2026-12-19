// #2578: the post-release fleet survey sits behind update's References table, read only on the coordinator's release
// trigger, while a single project's update keeps its stopgap changelog check and the reload line inline. The test
// installs the checked-in plugin CLI's core kit, so it reads what a person gets in both mirrors, offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const SURVEY = "references/release-versions.md";
/** The entry file's UTF-8 bytes before #2578, in both mirrors. */
const BEFORE_BYTES = 7680;

// The acceptance fixture: the two ways update runs, and which References rows each should load.
const CASES = [
  { name: "a project update", who: "person", event: "update", loads: [] },
  { name: "a coordinator release", who: "coordinator", event: "release", loads: [SURVEY] },
];

/** The References table rows of a skill entry file, as { file, when }. */
function rows(text) {
  const table = text.slice(text.indexOf("## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => ({ file: m[1], when: m[2].toLowerCase() }));
}

/** The rows that fit a case: the row names its role and its event. */
const loaded = (entry, { who, event }) => rows(entry).filter((r) => r.when.includes(who) && r.when.includes(event)).map((r) => r.file);

test("AC-2578-1: WHEN a project update and a coordinator release use update THEN only the release path loads the fleet survey while the individual update still reports the stopgaps expected to retire", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    for (const { file } of rows(entry)) assert.ok(exists(dir, `${root}/${file}`), `${root} indexes ${file}, which is installed`);
    for (const c of CASES) assert.deepEqual(loaded(entry, c), c.loads, `${root}: ${c.name} loads ${c.loads.join(", ") || "no reference"}`);

    // No eager copy of the survey is left in the entry file; the reference holds it.
    const survey = readFileSync(`${dir}/${root}/${SURVEY}`, "utf8");
    assert.match(survey, /`npx --yes onrails@latest versions --min <new version>`/);
    assert.match(survey, /File nothing per app/);
    assert.doesNotMatch(entry, /versions --min|File nothing per app/, `${root} keeps no eager copy of the survey`);

    // The individual update still reports the stopgaps to expect, leaves retirement to the coordinator, and ends on the reload.
    assert.match(entry, /read the new changelog lines for `Ends stopgap:` and tell the person which rows to expect to retire; never retire one by hand/);
    assert.match(entry, /`stopgap\.mjs check` \(`coordinate`, step 10\)/);
    const last = entry.trimEnd().split("\n").at(-1);
    assert.equal(last, "Claude Code can't reload a running session's plugins itself, so end with this line, word for word: \"Last step: run `/reload-plugins` (Claude Code) or start a new session (Codex).\"");

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_BYTES} B before #2578`);
  }
});

// #2674: the plugin-folder fallback for an unreachable registry sits behind its own References row.
const FALLBACK = "references/registry-fallback.md";
/** The entry file's UTF-8 bytes before #2674, in both mirrors. */
const BEFORE_2674 = 7327;
// The two step 2 paths: a dry run npx completes, and one where npx can't reach the registry.
const PATHS = [
  { name: "a successful dry run", when: "npx runs", loads: [] },
  { name: "an unavailable registry", when: "can't reach the registry", loads: [FALLBACK] },
];

test("AC-2674-1: WHEN the installed update instructions are followed for a successful dry run and for an unavailable registry update path THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    // Every reference the entry names resolves to an installed file: no stale link.
    for (const [, file] of entry.matchAll(/`(references\/[^`]+\.md)`/g)) assert.ok(exists(dir, `${root}/${file}`), `${root} links ${file}, which is installed`);
    for (const p of PATHS) {
      const fits = rows(entry).filter((row) => row.when.includes(p.when)).map((row) => row.file);
      assert.deepEqual(fits, p.loads, `${root}: ${p.name} loads ${p.loads.join(", ") || "no reference"}`);
    }

    // Both paths keep their mandatory steps inline: the temp folder, the ladder, the trigger and the no-plugin blocker.
    assert.match(entry, /\(cd "\$\(mktemp -d \/tmp\/onrails-update\.XXXXXX\)" && npx --yes onrails@latest update "<project root>" --all --dry-run\)/);
    assert.match(entry, /climb "Try before you block" in `ask` first\. Still blocked\? Load `references\/registry-fallback\.md`/);
    assert.match(entry, /never a folder inside the project/);
    assert.match(entry, /No plugin installed\? There's no fallback: it's a 🛑 blocker/);
    assert.match(entry, /\*\*On Full,\*\* ask nothing/);
    assert.match(entry, /\*\*Run it:\*\* the same command without `--dry-run` \(or the same fallback\)/);

    // The reference holds the lookup and its command, and the entry keeps no second copy of them.
    const ref = readFileSync(`${dir}/${root}/${FALLBACK}`, "utf8");
    assert.match(ref, /`\$\{CLAUDE_PLUGIN_ROOT\}`/);
    assert.match(ref, /the `installPath` of `core@onrails` in `~\/\.claude\/plugins\/installed_plugins\.json`/);
    assert.match(ref, /`~\/\.codex\/plugins\/cache\/onrails\/or\/`/);
    assert.match(ref, /Never use a folder inside the project/);
    assert.match(ref, /\(cd "\$\(mktemp -d \/tmp\/onrails-update\.XXXXXX\)" && node "<plugin folder>\/cli\/bin\/cli\.mjs" update "<project root>" --all --dry-run\)/);
    assert.match(ref, /only the kit this plugin carries/);
    assert.doesNotMatch(entry, /installed_plugins\.json|CLAUDE_PLUGIN_ROOT|cli\/bin\/cli\.mjs/, `${root} keeps no eager copy of the lookup`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2674, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_2674} B before #2674`);
  }
});

// #2737 slice 5: the stopgap release example, its end check and the first-sweep retirement sit behind their own
// References row, while every update still checks for `Ends stopgap:` lines, reports them and never retires one by hand.
const STOPGAPS = "references/stopgap-retirement.md";
/** The entry file's UTF-8 bytes before #2737, in both mirrors. */
const BEFORE_2737 = 6799;
// The two ways an update meets the changelog: no matching entry, and a line that names `Ends stopgap:`.
const CHANGELOGS = [
  { name: "an update without a matching changelog entry", when: "npx runs", loads: [] },
  { name: "a changelog that names an Ends stopgap entry", when: "ends stopgap:", loads: [STOPGAPS] },
];

test("AC-12181915-1: WHEN the new changelog names an Ends stopgap entry THEN the installed skill points to the release example, end check and first-sweep retirement procedure", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    // Every reference the entry names resolves to an installed file: no broken link.
    for (const [, file] of entry.matchAll(/`(references\/[^`]+\.md)`/g)) assert.ok(exists(dir, `${root}/${file}`), `${root} links ${file}, which is installed`);
    for (const c of CHANGELOGS) {
      const fits = rows(entry).filter((row) => row.when.includes(c.when)).map((row) => row.file);
      assert.deepEqual(fits, c.loads, `${root}: ${c.name} loads ${c.loads.join(", ") || "no reference"}`);
    }
    // The trigger sits in the step itself, at the point it is needed.
    assert.match(entry, /One names an entry\? Load `references\/stopgap-retirement\.md`\./);

    // The reference holds each step the agent needs: the release example, the end check and the first-sweep retirement.
    const ref = readFileSync(`${dir}/${root}/${STOPGAPS}`, "utf8");
    assert.match(ref, /`Ends stopgap: <id>`, with the row's id from `docs\/stopgaps\.md`/, "release example");
    assert.match(ref, /`node <repo script> <args>`, such as `node scripts\/checks\/pr-merged\.mjs 1597`/, "end check");
    assert.match(ref, /`node \.agents\/skills\/coordinate\/scripts\/stopgap\.mjs check` \(`coordinate`, step 10\)/, "first sweep runs the check");
    assert.match(ref, /`stopgap <id> retired: check passed`/, "a passing row retires");
    assert.match(ref, /`stopgap <id> open <age>` and stays/, "a failing row stays");
    assert.match(ref, /Never retire one by hand/);
  }
});

test("AC-12181915-2: WHEN the agent handles an update without a matching changelog entry THEN the default read omits the detailed walkthrough and keeps checking, reporting and never retiring by hand", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    // The retained rules: check every update, report the rows to expect, never retire one by hand.
    assert.match(entry, /\*\*Check every update for the stopgaps it ends\*\*/);
    assert.match(entry, /read the new changelog lines for `Ends stopgap:` and tell the person which rows to expect to retire; never retire one by hand/);
    assert.match(entry, /`stopgap\.mjs check` \(`coordinate`, step 10\) retires them/);

    // The distinctive details live only in the reference.
    assert.doesNotMatch(entry, /pr-merged\.mjs|<repo script>|retired: check passed|open <age>/, `${root} keeps no eager copy of the walkthrough`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2737, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_2737} B before #2737`);
  }
});

// #2624: the "On Full, as a pull request" steps (branch, update, checks, handoff) sit behind their own References row,
// loaded only by the builder applying an update on Full, while the entry keeps the section's short trigger and duties.
const FULL_PR = "references/full-pr.md";
/** The entry file's UTF-8 bytes before #2624, in both mirrors. */
const BEFORE_2624 = 6672;
// The two ways update runs here: a person's interactive update, and the builder applying one on Full as a pull request.
const RUNS = [
  { name: "an interactive update", when: "interactive", loads: [] },
  { name: "applying an update on Full", when: "applying an update on full", loads: [FULL_PR] },
];

test("AC-2624-1: WHEN the installed update entry is inspected for an interactive update and for applying an update on Full THEN only the latter path loads the full On Full, as a pull request instructions from a working reference", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of [".agents/skills/update", ".claude/skills/update"]) {
    const entry = readFileSync(`${dir}/${root}/SKILL.md`, "utf8");
    // Every reference the entry names resolves to an installed file: no stale link.
    for (const [, file] of entry.matchAll(/`(references\/[^`]+\.md)`/g)) assert.ok(exists(dir, `${root}/${file}`), `${root} links ${file}, which is installed`);
    for (const run of RUNS) {
      const fits = rows(entry).filter((row) => row.when.includes(run.when)).map((row) => row.file);
      assert.deepEqual(fits, run.loads, `${root}: ${run.name} loads ${run.loads.join(", ") || "no reference"}`);
    }

    // The entry keeps the section's trigger, who starts it and the major-release duty, at the point it is needed.
    const section = entry.slice(entry.indexOf("## On Full, as a pull request"), entry.indexOf("## Knowing a newer one is out"));
    assert.match(section, /`coordinate` and `\/back` start this when `plan` says `pr`/);
    assert.match(section, /One builder does it: load `references\/full-pr\.md`/);
    assert.match(section, /A major release is never opened this way: it stays a suggestion and an FYI\./);
    assert.match(entry, /Never bump a version, tag or publish\./);

    // The reference holds the branch, update, checks and handoff sequence, in order; the entry keeps no second copy.
    const ref = readFileSync(`${dir}/${root}/${FULL_PR}`, "utf8");
    const steps = [
      /^1\. Branch from a fresh `origin\/main`: `feat\/<n>-update-onrails`/m,
      /^2\. Run the update for this project only, from a new temp folder outside it: `\(cd "\$\(mktemp -d \/tmp\/onrails-update\.XXXXXX\)" && npx --yes onrails@latest update "<project root>"\)`\. Leave out `--all`/m,
      /^3\. Run the project's checks, commit what changed, and open the pull request with `Closes #<n>`/m,
      /^4\. Kept files \(`\.onrails-new`\)\? Merge them by hand in the same pull request/m,
    ];
    let at = -1;
    for (const step of steps) {
      const i = ref.search(step);
      assert.ok(i > at, `${root}/${FULL_PR} keeps ${step} in order`);
      at = i;
    }
    assert.match(ref, /Never cut a release: no version bump, tag or publish\./);
    assert.doesNotMatch(entry, /feat\/<n>-update-onrails|Closes #<n>|Leave out `--all`/, `${root} keeps no inline copy of the steps`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2624, `${root}/SKILL.md is ${bytes} B, smaller than ${BEFORE_2624} B before #2624`);
  }
});
