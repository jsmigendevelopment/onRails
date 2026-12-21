// #360: the kit's own repo records Full automation in docs/stack.md (decision 259-1). The agent-file guard, run as
// `gate` from main, reads the level from main's docs/stack.md, so on a pull request that changes a skill it asks for
// a writer's weakening-review pass instead of a label. In the kit repo the one code review writes that line
// (decision 28). The test feeds the repo's real docs/stack.md to the real script through the fake gh, as main's file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { level } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";
import { addPack } from "../src/add.mjs";
import { fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { guardCheckout, onMain } from "./full-row-fakes.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const STACK = join(REPO, "docs/stack.md");
const stack = () => (existsSync(STACK) ? readFileSync(STACK, "utf8") : null);
const read = (path) => readFileSync(join(REPO, path), "utf8");
const HEAD = "c".repeat(40);
const P = "repos/acme/kit";
const PASS = { body: `Code review: approve @ ${HEAD}\nNeeds the person: no\nWeakening review: pass @ ${HEAD}`, user: { login: "writer" } };

// `gate` on a pull request that changes a skill. Main's docs/stack.md is the repo's own; none in the repo is the 404
// the contents API gives for a missing file.
function gate(comments) {
  const text = stack();
  // Main's commit holds the repo's own docs/stack.md and decisions, so the person's row naming Full is the kit's real one (#1607).
  const decisions = existsSync(join(REPO, "docs/decisions")) ? readdirSync(join(REPO, "docs/decisions")).filter((name) => name.endsWith(".md")).map((name) => `docs/decisions/${name}`) : [];
  const guard = guardCheckout(undefined, Object.fromEntries(["docs/stack.md", "docs/decisions.md", ...decisions].filter((p) => existsSync(join(REPO, p))).map((p) => [p, read(p)])));
  const main = text === null ? {} : { [`${P}/contents/docs/stack.md`]: { type: "file", encoding: "base64", path: "docs/stack.md", content: Buffer.from(text).toString("base64") } };
  const fake = fakeGh(tmp("onrails-gh-"), { // gh outside the folder it runs in (#274)
    ...onMain(P, guard.sha),
    [P]: { owner: { login: "writer" }, default_branch: "main" },
    [`${P}/pulls/9`]: { head: { sha: HEAD }, base: { sha: "e".repeat(40), ref: "main" }, changed_files: 1 },
    [`${P}/pulls/9/files`]: [{ filename: ".agents/skills/pr-review/SKILL.md", status: "modified" }],
    [`${P}/issues/9/comments`]: comments,
    [`${P}/issues/9/labels`]: [],
    [`${P}/collaborators/writer/permission`]: { permission: "write" },
    ...main,
  });
  return spawnSync(process.execPath, [guard.script, "gate", "9", "--repo", "acme/kit", "--head", HEAD], { cwd: tmp("onrails-gate-kit-"), encoding: "utf8", env: fake.env });
}

test("AC-360-1: WHEN main has docs/stack.md with Level full and the kit's review switches THEN gate passes a skill change with a writer's weakening pass, and fails one without it", unixOnly, () => {
  const passed = gate([PASS]);
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, new RegExp(`the weakening review passed at ${HEAD}`));
  const missing = gate([]);
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stderr, new RegExp(`Weakening review: pass @ ${HEAD}`));
  assert.match(missing.stderr, /\.agents\/skills\/pr-review\/SKILL\.md/);
  assert.doesNotMatch(missing.stderr, /need the human-approved label/);
  const text = stack();
  assert.equal(level(text), "full", "the guard reads Full from it");
  for (const line of ["- **Loop:** on", "- **Merges, risky lane:** agents", "- **Overnight loop:** on", "- **Ping level:** blockers",
    "- **Code reviews per pull request:** one", "- **Weakening review:** written by the one code review"]) {
    assert.ok(text.includes(line), `docs/stack.md has "${line}"`);
  }
});

test("AC-360-2: WHEN docs/stack.md is read THEN it says Full, cites decisions 259-1 and 28, and says the one code review writes the weakening line", () => {
  const text = stack() ?? "";
  assert.match(text, /- \*\*Level:\*\* full/);
  assert.match(text, /decision 259-1/);
  assert.match(text, /decision 28\b/);
  assert.match(text, /the one code review writes the `Weakening review:` line/);
});

test("AC-360-3: WHEN pr-review is read THEN, where docs/stack.md says so, as in the kit's own repo, the code review writes the Weakening review line", () => {
  const skill = read(".agents/skills/pr-review/SKILL.md");
  assert.match(skill, /\*\*`docs\/stack\.md` says the one code review writes the weakening line\*\* \(the kit's own repo, decision 28\)/);
  assert.match(skill, /`Weakening review: pass @ <full head sha>`/);
});

test("AC-474-1: WHEN the Weakening review bullet in docs/stack.md is read THEN the one code review writes the line on every pull request, not only on a protected-file one", () => {
  const bullet = (stack() ?? "").split("\n").find((line) => line.startsWith("- **Weakening review:**")) ?? "";
  assert.match(bullet, /the one code review writes the `Weakening review:` line in its verdict comment/);
  assert.match(bullet, /on every pull request/);
  assert.doesNotMatch(bullet, /On a pull request that changes a file the guard protects/);
  assert.match(bullet, /`Weakening review: pass @ <full head sha>`/);
  assert.match(bullet, /`Weakening review: fail @ <sha>`/);
  assert.match(bullet, /The guard reads only that line on Full/);
});

// #3630 slice 2, AC-4: the web pack installed from the bundled kit carries local/server-fn-protection, wired the same
// way, and its fixture suite gives the source's results there. A rule file left out of the bundle, a stale cli/kit
// (run `npm --prefix cli run bundle`) or config wiring that differs fails here. Linting needs the pack's ESLint, so
// the fixture run uses the source pack's node_modules and is skipped, with the reason, where they are not installed.
const PACK = join(REPO, "stacks/tanstack-start");
const PROTECTION = ["eslint-rules.server-fn-protection.js", "eslint-rules.js", "eslint.config.js",
  "scripts/lint/server-fn-protection.fixtures.ts", "scripts/lint/server-fn-protection.run.ts"];
const packDeps = existsSync(join(PACK, "node_modules/eslint/package.json")) && existsSync(join(PACK, "node_modules/typescript-eslint/package.json"));

function installPack() {
  const dir = tmp("onrails-web-pack-");
  assert.equal(addPack("tanstack-start", dir, { log: () => {} }), 0);
  return dir;
}

/** The runner's JSON in `cwd`: the rule's reports per fixture, or with `--expected` what the fixtures expect. */
function fixtureRun(cwd, ...args) {
  const r = spawnSync(process.execPath, ["scripts/lint/server-fn-protection.run.ts", ...args], { cwd, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("AC-3630-4: WHEN the web pack is installed from the bundled kit THEN the protection rule, its fixtures and its wiring match the source", () => {
  const dir = installPack();
  for (const path of PROTECTION) {
    assert.ok(existsSync(join(dir, path)), `${path} is installed`);
    assert.equal(readFileSync(join(dir, path), "utf8"), read(`stacks/tanstack-start/${path}`), `${path} matches the source (stale cli/kit? run npm --prefix cli run bundle)`);
  }
  assert.match(readFileSync(join(dir, "eslint-rules.js"), "utf8"), /'server-fn-protection': serverFnProtection,/);
  assert.match(readFileSync(join(dir, "eslint.config.js"), "utf8"), /'local\/server-fn-protection': \[\s*'error',\s*\{ public: \[\{ file: 'src\/server\/public-config\.functions\.ts', export: 'getPublicConfig' \}\] \},/);
});

test("AC-3630-4: WHEN the installed pack lints the protection fixtures THEN it gives the source's results, and both match what the fixtures expect", { skip: packDeps ? false : "the pack's dependencies are not installed: pnpm install --ignore-scripts in stacks/tanstack-start" }, () => {
  const dir = installPack();
  symlinkSync(join(PACK, "node_modules"), join(dir, "node_modules"), "dir");
  const expected = fixtureRun(PACK, "--expected");
  assert.ok(expected.some((c) => c.reports.length) && expected.some((c) => !c.reports.length), "the fixtures hold passing and failing cases");
  const source = fixtureRun(PACK);
  const installed = fixtureRun(dir);
  assert.deepEqual(source, expected, "the source pack reports where the fixtures say");
  assert.deepEqual(installed, source, "the installed copy reports exactly as the source does");
});

// #3630 slice 1, AC-3: the web pack installed from the bundled kit carries the logger, its tests and its portable
// fixtures unchanged, and the installed logger, imported from the temporary project alone (no checkout path), writes
// exactly the records the fixtures expect. A stale cli/kit (run `npm --prefix cli run bundle`), a file left out of
// the bundle or a logger that imports from outside the pack fails here. logger.test.ts keeps the application logger.
const LOGGER = ["src/lib/logger.ts", "src/lib/logger.test.ts", "src/lib/logger-operation.test.ts",
  "src/lib/logger-vectors.test.ts", "src/lib/logger-vectors.json"];
const reviveError = (_key, value) => (value && typeof value === "object" && "$error" in value ? new Error(String(value.$error)) : value);

test("AC-3630-3: WHEN the web pack is installed from the bundled kit THEN its logger and fixtures match the source and replay to the expected records", async () => {
  const dir = installPack();
  for (const path of LOGGER) {
    assert.ok(existsSync(join(dir, path)), `${path} is installed`);
    assert.equal(readFileSync(join(dir, path), "utf8"), read(`stacks/tanstack-start/${path}`), `${path} matches the source (stale cli/kit? run npm --prefix cli run bundle)`);
  }
  const installed = readFileSync(join(dir, "src/lib/logger.ts"), "utf8");
  assert.doesNotMatch(installed, /^\s*import\s/m, "the logger stands alone: no import a project copy cannot resolve");
  const { createLogger, createOperationLogger, LOGGER_SOURCE } = await import(pathToFileURL(join(dir, "src/lib/logger.ts")).href);
  const vectors = JSON.parse(readFileSync(join(dir, "src/lib/logger-vectors.json"), "utf8"));
  assert.equal(vectors.source, LOGGER_SOURCE, "the installed fixtures name the installed logger's version");
  for (const c of vectors.cases) {
    const lines = [];
    createOperationLogger(vectors.declared, (_level, line) => lines.push(line))(JSON.parse(JSON.stringify(c.entry), reviveError));
    assert.equal(lines.length, 1, c.name);
    const { ts, ...record } = JSON.parse(lines[0]);
    assert.match(ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, c.name);
    assert.deepEqual(record, c.expect, c.name);
    assert.doesNotMatch(lines[0], /canary/i, c.name);
  }
  const app = [];
  createLogger((level, line) => app.push([level, JSON.parse(line)])).warn("sign_in_failed", { email: "a@example.test", attempt: 2 });
  assert.equal(app.length, 1);
  assert.deepEqual({ ...app[0][1], ts: "" }, { ts: "", level: "warn", event: "sign_in_failed", email: "[redacted]", attempt: 2 }, "application logging is unchanged");
});
