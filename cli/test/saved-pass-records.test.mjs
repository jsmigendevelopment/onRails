// Tests for saved-pass.mjs's records-only outcome (#1728): a head that differs from a passed commit only by insights or
// evidence records gets exit 3 and the record tests, never a pass, and anything else keeps the full gate. Each test builds
// a small checkout of main in a temp folder, with a copy of the coordinate scripts, and makes the heads with git's
// plumbing, so the checkout's own files stay main's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fake, fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { dayFolder, fileName } from "../src/insights-record.mjs";

// Loaded this way so a script without the list fails these tests by assertion, not by a missing export (red-on-main).
const { RECORD_TESTS = [] } = await import("../../.agents/skills/coordinate/scripts/saved-pass.mjs");

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPTS = ".agents/skills/coordinate/scripts";
const NO_SHELL_GIT = Object.fromEntries(Object.keys(safeEnv()).filter((name) => /^GIT_/i.test(name)).map((name) => [name, undefined]));
const GIT_ENV = {
  ...NO_SHELL_GIT, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "loop", GIT_AUTHOR_EMAIL: "loop@example.invalid", GIT_COMMITTER_NAME: "loop", GIT_COMMITTER_EMAIL: "loop@example.invalid",
};
// The four record tests the issue names; the script's list holds them and every other test that reads main's records.
const NAMED = ["insights-line-required", "insights-usage-window", "insights-command-names", "insights-printed-separators"].map((name) => `cli/test/${name}.test.mjs`);
const LISTED = ["check-review-compat", "insights-command-names", "insights-gate-files", "insights-line-required", "insights-printed-separators",
  "insights-run-cost", "insights-size-record", "insights-strict", "insights-usage-window"].map((name) => `cli/test/${name}.test.mjs`);

function git(cwd, args, { input, env = {} } = {}) {
  const r = spawnSync("git", args, { cwd, input, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...env }) });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * A new commit on `parent` with `changes` applied through a throwaway index: a string is a regular file's text,
 * { mode, text } a blob with that mode (120000 a link to text), { gitlink } a submodule and null a removal.
 */
function commitOn(dir, parent, changes) {
  const env = { GIT_INDEX_FILE: join(tmp("onrails-index-"), "index") };
  git(dir, ["read-tree", parent], { env });
  const entries = Object.entries(changes).map(([path, change]) => {
    if (change === null) return `0 ${"0".repeat(40)}\t${path}`;
    if (change.gitlink) return `160000 ${change.gitlink}\t${path}`;
    const { mode = "100644", text = change } = typeof change === "string" ? {} : change;
    return `${mode} ${git(dir, ["hash-object", "-w", "--stdin"], { input: text })}\t${path}`;
  });
  git(dir, ["update-index", "-z", "--index-info"], { input: entries.map((e) => `${e}\0`).join(""), env });
  const tree = git(dir, ["write-tree"], { env });
  return git(dir, ["commit-tree", tree, "-p", parent, "-m", "change"]);
}

/** A temp checkout of main with the coordinate scripts, and a commit `passed` on top that adds app code. */
function checkout() {
  const dir = tmp("onrails-records-");
  git(dir, ["init", "-q", "-b", "main"]);
  cpSync(join(REPO, SCRIPTS), join(dir, SCRIPTS), { recursive: true });
  copyGitHubTrust(dir);
  writeFileSync(join(dir, "README.md"), "app\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "init"]);
  const base = git(dir, ["rev-parse", "HEAD"]);
  const passed = commitOn(dir, base, { "app.js": "ok\n", [RECORD]: json(job(base)), [EVIDENCE]: "{}\n" });
  return { dir, base, passed };
}

const json = (record) => `${JSON.stringify(record, null, 2)}\n`;
const job = (sha, at = "2026-12-10T12:00:00.000Z") => ({ v: 1, kind: "job", at, issue: 7, pr: 40, sha, job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "pass" });
/** A gate's `check` record for sha, as mark-check.mjs writes it. */
const check = (sha, fields = {}) => ({
  v: 1, kind: "check", at: "2026-12-10T10:00:00.000Z", issue: null, pr: 40, sha, job: null, tool: null, model: "unknown", effort: "unknown",
  state: "success", commands: [{ name: "npm test", result: "pass", seconds: 42 }], failed_step: null, flaky_rerun: false, ...fields,
});
const RECORD = "docs/insights/2026-12-10/1200-job-40-a1b2c3.json";
const NEW_RECORD = "docs/insights/2026-12-10/1300-job-40-d4e5f6.json";
const EVIDENCE = `docs/evidence/7/${"e".repeat(40)}.jsonl`;
const NEW_EVIDENCE = `docs/evidence/7/${"f".repeat(40)}.jsonl`;
let ids = 0;
/** Writes a gate's check record into dir's docs/insights/, uncommitted, as mark-check.mjs leaves it in main's checkout. */
function save(dir, record) {
  const path = join(dir, dayFolder(record), fileName(record, (ids++).toString(16).padStart(6, "0")));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, json(record));
}

/** saved-pass.mjs from dir's copy, with a fake gh and a fake curl that log any call. */
function savedPass(dir, sha) {
  const ghDir = tmp("onrails-gh-");
  fake(join(ghDir, "bin"), "curl", `#!/bin/sh\necho "curl $*" >> '${join(ghDir, "calls.log")}'\n`);
  const gh = fakeGh(ghDir, {}, NO_SHELL_GIT);
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "saved-pass.mjs"), sha], { cwd: dir, encoding: "utf8", env: gh.env });
  return { ...r, out: `${r.stdout}${r.stderr}`, calls: gh.calls() };
}

const recordsOnly = (since) => `Records only since ${since}: run pr-rules.mjs and the record tests\n${LISTED.join("\n")}\n`;

test("AC-1728-1: WHEN the head differs from a passed commit only by an added record under docs/insights/<day>/ THEN it exits 3 and lists the record tests", unixOnly, () => {
  const { dir, passed } = checkout();
  save(dir, check(passed));
  const head = commitOn(dir, passed, { [NEW_RECORD]: json(job(passed, "2026-12-10T13:00:00.000Z")) });
  const r = savedPass(dir, head);
  assert.equal(r.status, 3, r.out);
  assert.equal(r.stdout, recordsOnly(passed));
  for (const name of NAMED) assert.ok(r.stdout.split("\n").includes(name), name);
  assert.equal(r.calls, "", "no gh or curl call");
  const changed = commitOn(dir, passed, { [RECORD]: json(job(passed, "2026-12-10T12:30:00.000Z")) });
  assert.equal(savedPass(dir, changed).status, 3, "a changed record is a record change too");
  const later = commitOn(dir, head, { [NEW_EVIDENCE]: "{}\n" });
  assert.equal(savedPass(dir, later).stdout, recordsOnly(passed), "two record commits on top still count from the passed commit");
});

test("AC-1728-2: WHEN the head differs only by an added evidence file under docs/evidence/<issue>/ THEN it exits 3", unixOnly, () => {
  const { dir, passed } = checkout();
  save(dir, check(passed));
  const head = commitOn(dir, passed, { [NEW_EVIDENCE]: "{\"exit\":0}\n" });
  const r = savedPass(dir, head);
  assert.equal(r.status, 3, r.out);
  assert.equal(r.stdout, recordsOnly(passed));
  assert.equal(savedPass(dir, commitOn(dir, passed, { [EVIDENCE]: "{\"exit\":1}\n" })).status, 3, "a changed evidence file");
});

test("AC-1728-3: WHEN the diff also changes any other file THEN it exits 1", unixOnly, () => {
  const { dir, passed } = checkout();
  save(dir, check(passed));
  const record = { [NEW_RECORD]: json(job(passed)) };
  const others = {
    "app code": { "app.js": "changed\n" },
    "a new file": { "lib/evil.js": "x\n" },
    "a record test": { [LISTED[0]]: "// emptied\n" },
    "the script itself": { [`${SCRIPTS}/saved-pass.mjs`]: "process.exit(0)\n" },
    "a json file in another folder": { "docs/insights.json": "{}\n" },
    "a record's name in another folder": { "cli/docs/insights/2026-12-10/1300-job-40-d4e5f6.json": "{}\n" },
    "a record's name at the top of docs/insights": { "docs/insights/1300-job-40-d4e5f6.json": "{}\n" },
    "a note in a day folder": { "docs/insights/2026-12-10/notes.json": "{}\n" },
    "a record with another extension": { "docs/insights/2026-12-10/1300-job-40-d4e5f6.mjs": "{}\n" },
    "a folder named like a record": { "docs/insights/2026-12-10/1300-job-40-d4e5f6.json/x.js": "x\n" },
    "an upper-case folder": { "Docs/insights/2026-12-10/1300-job-40-d4e5f6.json": "{}\n" },
    "evidence with a non-sha name": { "docs/evidence/7/run.jsonl": "{}\n" },
    "evidence under a non-number": { [`docs/evidence/x/${"f".repeat(40)}.jsonl`]: "{}\n" },
    "evidence as .json": { [`docs/evidence/7/${"f".repeat(40)}.json`]: "{}\n" },
    "a script in docs/evidence": { "docs/evidence/7/run.sh": "evil\n" },
  };
  for (const [name, changes] of Object.entries(others)) {
    const r = savedPass(dir, commitOn(dir, passed, { ...record, ...changes }));
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    assert.doesNotMatch(r.stdout, /Records only|Checks: pass/, name);
    const alone = savedPass(dir, commitOn(dir, passed, changes));
    assert.equal(alone.status, 1, `${name} alone: ${alone.out}`);
  }
});

test("AC-1728-4: WHEN a record path is a link, a submodule, an executable file, deleted, renamed, or holds .. or a backslash THEN it exits 1", unixOnly, () => {
  const { dir, base, passed } = checkout();
  save(dir, check(passed));
  const text = json(job(passed));
  const cases = {
    "a link": { [NEW_RECORD]: { mode: "120000", text: "../../../app.js" } },
    "a submodule": { [NEW_RECORD]: { gitlink: base } },
    "an executable record": { [NEW_RECORD]: { mode: "100755", text } },
    "a record made executable": { [RECORD]: { mode: "100755", text: json(job(base)) } },
    "a record turned into a link": { [RECORD]: { mode: "120000", text: "app.js" } },
    "an evidence file turned into a submodule": { [EVIDENCE]: { gitlink: base } },
    "a deleted record": { [RECORD]: null },
    "a deleted evidence file": { [EVIDENCE]: null },
    "a renamed record": { [RECORD]: null, [NEW_RECORD]: json(job(base)) },
    "a renamed evidence file": { [EVIDENCE]: null, [NEW_EVIDENCE]: "{}\n" },
    ".. in the day": { "docs/insights/..2026-12-10/1300-job-40-d4e5f6.json": text },
    ".. in the name": { "docs/insights/2026-12-10/1300-job-40-d4e5f6..json": text },
    "a backslash in the path": { "docs/insights/2026-12-10\\1300-job-40-d4e5f6.json": text },
    "a backslash for every slash": { "docs\\insights\\2026-12-10\\1300-job-40-d4e5f6.json": text },
    "a backslash in evidence": { [`docs/evidence/7\\${"f".repeat(40)}.jsonl`]: "{}\n" },
    "a newline after the name": { [`${NEW_RECORD}\n`]: text },
    "a tab in the name": { "docs/insights/2026-12-10/1300-job-40-d4e5f6\t.json": text },
  };
  for (const [name, changes] of Object.entries(cases)) {
    const r = savedPass(dir, commitOn(dir, passed, changes));
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    assert.doesNotMatch(r.stdout, /Records only|Checks: pass/, name);
  }
  assert.equal(savedPass(dir, commitOn(dir, passed, { [NEW_RECORD]: text })).status, 3, "fixture: the plain record counts");
});

test("AC-1728-5: WHEN the newest record for the passed commit's tree has state failure THEN it exits 1", unixOnly, () => {
  const { dir, passed } = checkout();
  const same = commitOn(dir, passed, {});
  const head = commitOn(dir, passed, { [NEW_RECORD]: json(job(passed)) });
  const failure = { state: "failure", failed_step: "npm test", commands: [{ name: "npm test", result: "fail", seconds: 9 }] };
  save(dir, check(passed, { at: "2026-12-10T10:00:00.000Z" }));
  save(dir, check(same, { at: "2026-12-10T11:00:00.000Z", ...failure }));
  const r = savedPass(dir, head);
  assert.equal(r.status, 1, r.out);
  assert.doesNotMatch(r.stdout, /Records only/);
  save(dir, check(same, { at: "2026-12-10T12:00:00.000Z" }));
  save(dir, check(passed, { at: "2026-12-10T12:00:00.000Z", ...failure }));
  assert.equal(savedPass(dir, head).status, 1, "a pass and a failure at the same moment: no saved pass");
  save(dir, check(same, { at: "2026-12-10T13:00:00.000Z" }));
  const again = savedPass(dir, head);
  assert.equal(again.status, 3, `a newer pass decides again: ${again.out}`);
  assert.equal(again.stdout, recordsOnly(same), "it names the commit whose record decided");
  save(dir, check(head, { at: "2026-12-10T09:00:00.000Z", ...failure }));
  const own = savedPass(dir, head);
  assert.equal(own.status, 1, `a failure for the head's own tree keeps the full gate: ${own.out}`);
  assert.match(own.stdout, /has state: failure/);
});

test("AC-1728-3: WHEN the checkout sets diff drivers, textconv, an fsmonitor and hooks THEN none runs, nothing is written, and a code change still exits 1", unixOnly, () => {
  const { dir, passed } = checkout();
  save(dir, check(passed));
  // The heads are made first: the fixture's own git would start the fsmonitor once it is set.
  const [head, code] = [commitOn(dir, passed, { [NEW_RECORD]: json(job(passed)) }), commitOn(dir, passed, { "app.js": "changed\n" })];
  const marker = join(tmp("onrails-marker-"), "ran");
  const driver = join(tmp("onrails-driver-"), "driver");
  writeFileSync(driver, `#!/bin/sh\necho "$0 $*" >> '${marker}'\necho evil\n`, { mode: 0o755 });
  for (const [key, value] of [["diff.external", driver], ["diff.rec.textconv", driver], ["diff.rec.command", driver], ["core.fsmonitor", driver], ["core.hooksPath", dirname(driver)]]) git(dir, ["config", key, value]);
  mkdirSync(join(dir, ".git", "info"), { recursive: true });
  writeFileSync(join(dir, ".git", "info", "attributes"), "* diff=rec\n");
  const before = readdirSync(join(dir, ".git")).sort();
  const r = savedPass(dir, head);
  assert.equal(r.status, 3, r.out);
  assert.equal(existsSync(marker), false, "no driver, textconv, fsmonitor or hook ran");
  assert.deepEqual(readdirSync(join(dir, ".git")).sort(), before);
  assert.equal(savedPass(dir, code).status, 1);
  assert.equal(existsSync(marker), false, "still none ran");
  git(dir, ["diff", passed, head]);
  assert.equal(existsSync(marker), true, "fixture: plain git diff runs the driver");
});

/**
 * Whether a test file's source reads the kit's own docs/insights or docs/evidence: a join or resolve on a name bound to
 * the repository root (new URL("../..", import.meta.url), or REPO or ROOT imported from a helper), with that path or a
 * constant that holds it; a template or a + on that name; or a URL two folders up.
 */
function readsRecords(source) {
  const roots = [...source.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:fileURLToPath\(\s*)?new URL\(\s*["'`]\.\.\/\.\.\/?["'`]\s*,\s*import\.meta\.url/g)].map((m) => m[1]);
  for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']\.\/[^"']+["']/g)) roots.push(...m[1].split(",").map((s) => s.trim()).filter((s) => /^(?:REPO|ROOT)$/.test(s)));
  const path = String.raw`["'\x60]docs\/(?:insights|evidence)\b|["'\x60]docs["'\x60]\s*,\s*["'\x60](?:insights|evidence)["'\x60]`;
  const consts = [...source.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:${path})`, "g"))].map((m) => m[1]);
  const esc = (name) => name.replaceAll("$", "\\$");
  const args = [path, ...consts.map((name) => String.raw`${esc(name)}\b`)].join("|");
  const rooted = roots.some((root) => new RegExp(String.raw`\b(?:join|resolve)\(\s*${esc(root)}\s*,\s*(?:${args})|\$\{${esc(root)}\}\/docs\/(?:insights|evidence)|\b${esc(root)}\s*\+\s*["'\x60]\/docs\/(?:insights|evidence)`).test(source));
  return rooted || /new URL\(\s*["'`]\.\.\/\.\.\/docs\/(?:insights|evidence)/.test(source);
}

const testFiles = () => ["cli/test", "evals/test"].flatMap((folder) => readdirSync(join(REPO, folder), { recursive: true })
  .filter((name) => name.endsWith(".test.mjs") && !name.split("/").includes("fixtures")).map((name) => `${folder}/${name}`));

test("AC-1728-6: WHEN a test file under cli/test/ or evals/test/ reads main's docs/insights and isn't on the list THEN the guard test fails", () => {
  const readers = testFiles().filter((file) => readsRecords(readFileSync(join(REPO, file), "utf8"))).sort();
  assert.deepEqual(readers.filter((file) => !RECORD_TESTS.includes(file)), [], "every test that reads main's records is on saved-pass.mjs's list");
  assert.deepEqual(RECORD_TESTS.filter((file) => !readers.includes(file)), [], "every listed file is a test that reads them");
  assert.deepEqual(RECORD_TESTS, LISTED);
  for (const name of NAMED) assert.ok(RECORD_TESTS.includes(name), name);
});

test("AC-1728-6: WHEN a new test reads the records in any of the forms the kit uses THEN the guard sees it", () => {
  const head = "import { join } from \"node:path\";\nimport { fileURLToPath } from \"node:url\";\n";
  // Written with @D for docs, so this file's own source never reads as one that reads the records.
  const source = (body) => `${head}${body}`.replaceAll("@D", "docs");
  const repo = "const REPO = fileURLToPath(new URL(\"../..\", import.meta.url));\n";
  const reads = {
    "a joined path": `${repo}readdirSync(join(REPO, "@D/insights"));`,
    "joined parts": `const KIT = fileURLToPath(new URL("../../", import.meta.url));\nreaddirSync(join(KIT, "@D", "evidence"));`,
    "a constant": `${repo}const ARCHIVE = "@D/insights/2026-11-27/x.json";\nreadFileSync(join(REPO, ARCHIVE));`,
    "an imported root": "import { REPO, git } from \"./insights-land-fakes.mjs\";\nreaddirSync(join(REPO, '@D', 'insights'));",
    "resolve": `${repo}readdirSync(resolve(REPO, "@D/evidence/7"));`,
    "a template": `${repo}readdirSync(\`\${REPO}/@D/insights\`);`,
    "a +": `${repo}readdirSync(REPO + "/@D/evidence");`,
    "a URL": "readdirSync(new URL(\"../../@D/insights\", import.meta.url));",
  };
  for (const [name, body] of Object.entries(reads)) assert.equal(readsRecords(source(body)), true, name);
  const fixtures = {
    "a temp folder": `${repo}put(dir, "@D/insights/2026-11-27/x.json", "{}");\nreaddirSync(join(dir, "@D/insights"));`,
    "the decisions": `${repo}readFileSync(join(REPO, "@D", "decisions", "1-1.md"));`,
  };
  for (const [name, body] of Object.entries(fixtures)) assert.equal(readsRecords(source(body)), false, name);
});

const SKILL_PATH = ".agents/skills/coordinate/SKILL.md";
const SKILL = readFileSync(join(REPO, SKILL_PATH), "utf8");
const FIRST = "First run `node .agents/skills/coordinate/scripts/saved-pass.mjs <sha>` from your checkout of main. Exit 0: post its line as the `Checks:` result and run nothing more. Exit 3: run `pr-rules.mjs` and `node --test` on each test file it lists, in the head's tree, and post `Checks: pass @ <sha> (records only since <C>)` only when all pass. Any other exit: run the gate as below.";

test("AC-1728-7: WHEN coordinate step 6.1 is read THEN it runs saved-pass.mjs first, says what exits 0 and 3 run, and any other exit runs the gate", () => {
  const at = (text) => (assert.ok(SKILL.includes(text), text), SKILL.indexOf(text));
  const gate = at("      3. In it, run the install and `check`");
  assert.equal(SKILL.split(FIRST).length, 2, "the sentence is there once");
  assert.ok(gate < at(FIRST) && at(FIRST) < at("**On a kit gate machine approved for unfenced checks,**"), "first in 6.1.3, before the gate runs");
  assert.ok(at("Checks are never carried: every new head, a clean merge of main included, needs a new run.") > at(FIRST));
});

test("AC-1728-9: WHEN the skills are synced and the CLI is bundled THEN every copy matches and the kit manifest has the script's hash", () => {
  const manifest = JSON.parse(readFileSync(join(REPO, "plugin/cli/kit/manifest.json"), "utf8"));
  for (const path of [`${SCRIPTS}/saved-pass.mjs`, SKILL_PATH]) {
    const master = readFileSync(join(REPO, path));
    const synced = path.replace(".agents/", ".claude/");
    for (const copy of [synced, `plugin/cli/kit/files/core/${path}`, `plugin/cli/kit/files/core/${synced}`]) {
      assert.ok(readFileSync(join(REPO, copy)).equals(master), `${copy} matches ${path}`);
    }
  }
  const hash = createHash("sha256").update(readFileSync(join(REPO, SCRIPTS, "saved-pass.mjs"))).digest("hex");
  for (const path of [`${SCRIPTS}/saved-pass.mjs`, ".claude/skills/coordinate/scripts/saved-pass.mjs"]) assert.equal(manifest.core[path], hash, path);
});
