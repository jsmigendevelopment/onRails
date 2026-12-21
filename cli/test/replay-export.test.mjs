// #3658 slice 1: export-replay.mjs writes one frozen issue as a private replay task, only where the project's profile at
// the base allows it, only outside any checkout, and never quotes the issue in its diagnostics.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { init } from "../src/init.mjs";
import { spawnSync } from "./child.mjs";
import { logger, makeKit, put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/issues/scripts/export-replay.mjs");
const OWNER = "owner-x";
const SECRET = "PRIVATE-REQUIREMENT-7f3a";
const HINT = "PRIVATE-CLARIFICATION-91bd";

const BODY = (acs = ACS) => `## Goal\n\n${SECRET}\n\n## Acceptance checks\n\n${acs}\n**Keeps working:** the list page.\n\n` +
  "## Out of scope\n\nLeave the importer alone.\n\n## Touches\n\n- **Modules:** `src/notes/`, `test/`\n";
const ACS = "- [ ] `auto` AC-1: WHEN a note is saved THEN it lists first.\n  Proof - `notes-order` catches: an unordered list.\n" +
  "- [ ] `auto` AC-2: WHEN the page loads THEN it shows the count.\n  Proof - `notes-count` level: e2e catches: a stale count.\n" +
  "- [ ] `agent` AC-3: WHEN a person opens the page THEN the layout reads well.\n";

const unedited = { editor: null, lastEditedAt: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" };
const comment = (id, login, body) => ({ id, body, user: { login, type: "User" }, ...unedited });
const issue = (body = BODY()) => ({
  number: 12, title: "Order notes", body, user: { login: OWNER, type: "User" }, ...unedited,
  comments: [comment(101, "helper-y", `${HINT} trusted`), comment(102, "stranger-z", `${HINT} outside`), comment(103, OWNER, `${HINT} agent`)],
});

const env = (home = tmp("replay-home-")) => safeEnv({ HOME: home, ONRAILS_TRUSTED_ACCOUNTS: "helper-y" });

function git(dir, ...args) {
  const out = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "core.excludesFile=/dev/null",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, env: safeEnv(), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
}

/** A checkout with an origin on GitHub and one commit of `files`; returns { dir, base }. */
function project(files = { "package.json": JSON.stringify({ engines: { node: ">=22" } }) }, dir = tmp("replay-project-")) {
  git(dir, "init", "-q", "-b", "main");
  git(dir, "remote", "add", "origin", `https://github.com/${OWNER}/notes.git`);
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "base");
  return { dir, base: git(dir, "rev-parse", "HEAD") };
}

/** Runs the export; `record` (text as it is, else JSON) is written to a temp file outside the checkout. */
function exportTask({ dir, base, record = issue(), out = join(tmp("replay-out-"), "task"), extra = [], script = SCRIPT, home } = {}) {
  const file = join(tmp("replay-in-"), "issue.json");
  writeFileSync(file, typeof record === "string" ? record : JSON.stringify(record));
  const result = spawnSync(process.execPath, [script, "--issue-file", file, "--base", base, "--out", out, "--repo", dir, ...extra],
    { cwd: dir, env: env(home), encoding: "utf8", timeout: 20000 });
  assert.ifError(result.error);
  const task = join(out, "replay-task.json");
  return { status: result.status, out: result.stdout, err: result.stderr, dest: out, manifest: existsSync(task) ? JSON.parse(readFileSync(task, "utf8")) : null };
}

const fieldsOf = (m) => ({ digest: m.digest, checks: m.checks, previews: m.previews, fence: m.fence, base: m.base, issue: m.issue.digest });

test("AC-1 replay-manifest-stability: WHEN the same frozen issue and base are exported twice THEN the manifest has the same digest, automated IDs, expectation sources, test levels and fence", () => {
  const { dir, base } = project();
  const first = exportTask({ dir, base });
  assert.equal(first.status, 0, first.err);
  // The checkout moves on between the two exports: the base, not the current branch, decides the starting state.
  put(dir, "package.json", JSON.stringify({ engines: { node: ">=24" } }));
  git(dir, "commit", "-q", "-am", "later");
  const second = exportTask({ dir, base });
  assert.equal(second.status, 0, second.err);
  assert.deepEqual(fieldsOf(second.manifest), fieldsOf(first.manifest));
  assert.deepEqual(second.manifest, first.manifest);
  const m = first.manifest;
  assert.deepEqual(m.checks.map((c) => [c.id, c.level, c.levelFrom]), [["AC-1", "unit", "default"], ["AC-2", "e2e", "proof"]]);
  assert.match(m.checks[0].expectation, /notes-order/);
  assert.deepEqual(m.previews, ["AC-3"]);
  assert.deepEqual(m.fence.paths, ["src/notes/", "test/"]);
  assert.deepEqual(m.base.toolchain, [{ source: "package.json engines.node", value: ">=22" }]);
  assert.equal(m.base.commit, base);
  // A branch name or a short ID can move, so it never stands in for the base.
  for (const moving of ["main", base.slice(0, 12)]) {
    const r = exportTask({ dir, base: moving });
    assert.equal(r.status, 1);
    assert.match(r.err, /refused, base: give the full commit ID/);
  }
  // Changed requirements are a different task, never the same digest.
  const changed = exportTask({ dir, base, record: issue(BODY().replace("lists first", "lists last")) });
  assert.notEqual(changed.manifest.digest, m.digest);
});

test("AC-2 replay-manifest-incomplete: WHEN a required fixture field is missing THEN export is refused with the affected field named", () => {
  const good = project();
  const cases = [
    ["base", { ...good, base: "0".repeat(40) }],
    ["expectations.AC-2", { ...good, record: issue(BODY(ACS.replace(/\n {2}Proof - `notes-count`[^\n]*/, ""))) }],
    ["checks.AC-1", { ...good, record: issue(BODY(`${ACS}- [ ] \`auto\` AC-1: WHEN twice THEN refused.\n  Proof - \`dup\` catches: x.\n`)) }],
    ["fence", { ...good, record: issue(BODY().replace(/- \*\*Modules:\*\*[^\n]*/, "")) }],
    ["fence", { ...good, record: issue(BODY().replace("## Out of scope\n\nLeave the importer alone.\n\n", "")) }],
    ["dependencies", project({ "README.md": "x\n" })],
    ["toolchain", project({ "package.json": "{}" })],
    ["slice", { ...good, record: issue(`### Slice 1: a\n\n${BODY()}`) }],
  ];
  for (const [field, args] of cases) {
    const r = exportTask(args);
    assert.equal(r.status, 1, `${field}: ${r.err}`);
    assert.match(r.err, new RegExp(`refused, ${field.replace(".", "\\.")}: `), field);
    assert.equal(existsSync(r.dest), false, `${field}: nothing is written`);
  }
  const sliced = exportTask({ ...good, record: issue(`### Slice 1: a\n\n${BODY()}### Slice 2: b\n\n${BODY("- [ ] `agent` AC-1: WHEN x THEN y.\n")}`), extra: ["--slice", "1"] });
  assert.equal(sliced.status, 0, sliced.err);
  assert.equal(sliced.manifest.issue.slice, 1);
});

/** A kit made from this repo's own files, so init installs what this branch ships. */
function repoKit() {
  const core = { "AGENTS.md": readFileSync(join(REPO, "AGENTS.md"), "utf8") };
  for (const dir of [".agents/skills/issues/scripts", ".agents/skills/ask/scripts", ".agents/skills/research/scripts"]) {
    for (const name of readdirSync(join(REPO, dir)).filter((f) => f.endsWith(".mjs"))) core[`${dir}/${name}`] = readFileSync(join(REPO, dir, name), "utf8");
  }
  core[".agents/skills/idea/templates/profile.toml"] = readFileSync(join(REPO, ".agents/skills/idea/templates/profile.toml"), "utf8");
  return makeKit("0.0.0-test", core);
}

test("AC-3 replay-profile-install: WHEN installed instructions and profiles are tested with replay eligible, opted out and malformed THEN the instructions explain the effective rule and only the eligible project can export", () => {
  const kitDir = repoKit();
  const template = readFileSync(join(REPO, ".agents/skills/idea/templates/profile.toml"), "utf8");
  const installed = (profile) => {
    const dir = tmp("replay-installed-");
    assert.equal(init(dir, { kitDir, home: tmp("replay-init-home-"), log: logger() }), 0);
    return project(profile === undefined ? { "package.json": '{"engines":{"node":">=22"}}' } : { "package.json": '{"engines":{"node":">=22"}}', "docs/profile.toml": profile }, dir);
  };
  const run = (p) => exportTask({ ...p, script: join(p.dir, ".agents/skills/issues/scripts/export-replay.mjs") });

  const rules = readFileSync(join(installed().dir, "AGENTS.md"), "utf8");
  assert.match(rules, /`export-replay\.mjs`[^\n]*outside the checkout[^\n]*`\[evals\] replay = false`[^\n]*Unset allows an explicit export; invalid refuses\. Merge checks never change\./);

  const eligible = run(installed(`${template}\n`.replace("# replay = false ", "replay = true   ")));
  assert.equal(eligible.status, 0, eligible.err);
  assert.equal(eligible.manifest.replay, "eligible");
  // The template as shipped (the line commented out) and no profile at all both allow an explicit export only.
  for (const p of [installed(template), installed()]) {
    const r = run(p);
    assert.equal(r.status, 0, r.err);
    assert.equal(r.manifest.replay, "explicit");
  }
  const refused = {
    "opted out": template.replace("# replay = false ", "replay = false   "),
    "not true or false": template.replace("# replay = false ", 'replay = "yes"   '),
    "other key": template.replace("# replay = false ", "replay = true\nmode = 1 "),
    "not valid TOML": `${template}\n[evals\n`,
  };
  for (const [why, profile] of Object.entries(refused)) {
    const r = run(installed(profile));
    assert.equal(r.status, 1, why);
    assert.match(r.err, /refused, profile: /, why);
    assert.equal(r.manifest, null, why);
  }
  // A candidate's uncommitted edit never enables replay: the profile is read at the base.
  const out = installed(refused["opted out"]);
  put(out.dir, "docs/profile.toml", template.replace("# replay = false ", "replay = true   "));
  const edited = run(out);
  assert.equal(edited.status, 1);
  assert.match(edited.err, /opted out/);
});

test("AC-4 replay-private-output: WHEN an export targets the checkout or contains an untrusted clarification THEN it is refused without writing private content to the project or diagnostics", () => {
  const { dir, base } = project();
  const clean = () => assert.equal(git(dir, "status", "--porcelain", "--ignored"), "", "the checkout is unchanged");
  // Both markers start PRIVATE: even a parser's ten-character excerpt of the issue would show it.
  const quiet = (r) => assert.ok(!`${r.out}${r.err}`.includes("PRIVATE"), "diagnostics never quote the issue");

  for (const out of [join(dir, "evals"), dir]) {
    const r = exportTask({ dir, base, out });
    assert.equal(r.status, 1);
    assert.match(r.err, /refused, out: the folder is inside the checkout/);
    quiet(r);
    clean();
  }
  const other = project().dir;
  const elsewhere = exportTask({ dir, base, out: join(other, "private") });
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.err, /refused, out: the folder is inside a git work tree/);
  assert.equal(existsSync(join(other, "private")), false);

  for (const id of ["102", "103", "999"]) {
    const r = exportTask({ dir, base, extra: ["--clarification", id] });
    assert.equal(r.status, 1, id);
    assert.match(r.err, new RegExp(`refused, clarifications\\.${id}: `));
    assert.equal(existsSync(r.dest), false);
    quiet(r);
  }
  const untrustedIssue = exportTask({ dir, base, record: { ...issue(), user: { login: "stranger-z", type: "User" } } });
  assert.equal(untrustedIssue.status, 1);
  assert.match(untrustedIssue.err, /refused, issue: /);
  quiet(untrustedIssue);
  const broken = exportTask({ dir, base, record: `${SECRET} is not JSON` });
  assert.equal(broken.status, 2);
  quiet(broken);

  const ok = exportTask({ dir, base, extra: ["--clarification", "101"] });
  assert.equal(ok.status, 0, ok.err);
  quiet(ok);
  assert.deepEqual(ok.manifest.clarifications.map((c) => c.id), [101]);
  assert.equal(statSync(join(ok.dest, "replay-task.json")).mode & 0o077, 0, "the task is private to its owner");
  clean();
  // A second export into the same folder finds the same bytes; a different task there is refused.
  assert.equal(exportTask({ dir, base, out: ok.dest, extra: ["--clarification", "101"] }).status, 0);
  const clash = exportTask({ dir, base, out: ok.dest });
  assert.equal(clash.status, 1);
  assert.match(clash.err, /refused, out: a different replay-task\.json/);
});
