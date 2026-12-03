// #1451: on ci = "actions" only, actions-audit.mjs reads a repo's Actions files and reports each gap against the safety
// list, and setup-github --actions prints the person's steps. Neither writes a file under .github/ or calls gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gh, repo, run, script, SETUP, UNIX } from "./secrets-fakes.mjs";
import { safeEnv } from "./helpers.mjs";

const AUDIT = script("name/scripts/actions-audit.mjs");
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";

// A file that follows every rule: the base each case changes one thing in.
const SAFE = `name: test
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
      - run: npm test
  deploy:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
      - uses: ./.github/actions/deploy
        with:
          token: \${{ secrets.DEPLOY_TOKEN }}
`;
const ACTION = `name: deploy
runs:
  using: composite
  steps:
    - uses: actions/setup-node@${SHA} # v7.1.0
    - run: npm run deploy
      shell: bash
`;

/** A repo on ci = "actions" (or ci) with these files under .github/. */
function fixture(files, ci = "actions") {
  const dir = repo(ci);
  for (const [path, text] of Object.entries({ ".github/actions/deploy/action.yml": ACTION, ...files })) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const audit = (dir, args = []) => run(AUDIT, dir, args);
const rules = (r) => r.stdout.trim().split("\n").filter(Boolean).map((l) => l.split(": ").slice(0, 2).join(": "));

test("AC-1451-1: WHEN a fixture workflow uses pull_request_target or an unpinned action THEN the audit fails, naming the file, line and rule", UNIX, () => {
  const target = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("  pull_request:\n", "  pull_request_target:\n") }));
  assert.equal(target.status, 1, target.stdout + target.stderr);
  assert.match(target.stdout, /^\.github\/workflows\/ci\.yml:3: pull-request-target: drop the pull_request_target trigger/m);
  const flowForm = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(/on:\n {2}pull_request:\n/, "on: [pull_request_target, push]\non_unused:\n").replace("  push:\n    branches: [main]\n", "") }));
  assert.match(flowForm.stdout, /ci\.yml:2: pull-request-target/);
  const unpinned = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(`checkout@${SHA} # v7.0.1\n      - run`, "checkout@v4\n      - run") }));
  assert.equal(unpinned.status, 1, unpinned.stdout + unpinned.stderr);
  assert.match(unpinned.stdout, /^\.github\/workflows\/ci\.yml:12: unpinned-action: pin actions\/checkout@v4 to a full 40-character commit SHA/m);
  const action = audit(fixture({ ".github/workflows/ci.yml": SAFE, ".github/actions/deploy/action.yml": ACTION.replace(`@${SHA}`, "@main") }));
  assert.match(action.stdout, /^\.github\/actions\/deploy\/action\.yml:5: unpinned-action: pin actions\/setup-node@main/m);
  const docker = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("      - run: npm test", "      - uses: docker://alpine:3.20") }));
  assert.match(docker.stdout, /ci\.yml:13: unpinned-action: pin docker:\/\/alpine:3\.20/);
});

test("AC-1451-2: WHEN a fixture job checks out the PR head and reads a secret THEN the audit reports pr-code-with-secrets", UNIX, () => {
  const head = SAFE.replace("  pull_request:\n  push:\n    branches: [main]\n", "  workflow_run:\n    workflows: [test]\n    types: [completed]\n").replace(
    `      - uses: actions/checkout@${SHA} # v7.0.1\n      - run: npm test`,
    `      - uses: actions/checkout@${SHA} # v7.0.1\n        with:\n          ref: \${{ github.event.workflow_run.head_sha }}\n      - run: npm test\n        env:\n          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}`,
  );
  const r = audit(fixture({ ".github/workflows/ci.yml": head }));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^\.github\/workflows\/ci\.yml:12: pr-code-with-secrets: job test checks out the pull request's code with secrets\.NPM_TOKEN in scope/m);
  // On pull_request a checkout with no ref is the pull request's code, and id-token: write counts as a secret.
  const oidc = SAFE.replace("    steps:\n      - uses: actions/checkout@" + SHA + " # v7.0.1\n      - run: npm test", "    permissions:\n      id-token: write\n    steps:\n      - uses: actions/checkout@" + SHA + " # v7.0.1\n      - run: npm test");
  assert.match(audit(fixture({ ".github/workflows/ci.yml": oidc })).stdout, /ci\.yml:14: pr-code-with-secrets: job test .* with id-token: write in scope/);
  // The same checkout with no secret in scope is fine.
  assert.doesNotMatch(audit(fixture({ ".github/workflows/ci.yml": head.replace(/\n {8}env:\n.*NPM_TOKEN.*/, "") })).stdout, /pr-code-with-secrets/);
  // On workflow_run, github.ref is always the default branch: a main-only if: doesn't keep the pull request's code out.
  const guarded = audit(fixture({ ".github/workflows/ci.yml": head.replace("  test:\n    runs-on:", "  test:\n    if: github.ref == 'refs/heads/main'\n    runs-on:") }));
  assert.equal(guarded.status, 1, guarded.stdout + guarded.stderr);
  assert.match(guarded.stdout, /ci\.yml:13: pr-code-with-secrets: job test/);
});

test("AC-1451-2: WHEN a pull_request job's if: only looks main-only THEN pr-code-with-secrets is still reported", UNIX, () => {
  const withIf = (guard) => SAFE.replace("  test:\n    runs-on:", `  test:\n    if: ${guard}\n    runs-on:`).replace("      - run: npm test", "      - run: npm test\n        env:\n          NPM_TOKEN: ${{ secrets.NPM_TOKEN }}");
  for (const guard of ["github.ref == 'refs/heads/main' == false", "github.ref != 'refs/heads/main'", "${{ !(github.ref == 'refs/heads/main') }}", "github.ref_name == 'main' != true"]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": withIf(guard) }));
    assert.equal(r.status, 1, `${guard}\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /ci\.yml:13: pr-code-with-secrets: job test/, guard);
  }
  // The exact comparison, bare or in ${{ }}, single or double quotes, keeps the job off pull requests.
  for (const guard of ["github.ref == 'refs/heads/main'", '${{ github.ref == "refs/heads/main" }}', "github.ref_name == 'main'"])
    assert.doesNotMatch(audit(fixture({ ".github/workflows/ci.yml": withIf(guard) })).stdout, /pr-code-with-secrets/, guard);
});

test("AC-1451-3: WHEN a workflow has no top-level permissions: or grants more than contents: read THEN the audit reports token-permissions", UNIX, () => {
  const none = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("permissions:\n  contents: read\njobs:", "jobs:") }));
  assert.equal(none.status, 1, none.stdout + none.stderr);
  assert.match(none.stdout, /^\.github\/workflows\/ci\.yml:1: token-permissions: no top-level permissions:/m);
  const wide = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("permissions:\n  contents: read\njobs:", "permissions:\n  contents: write\n  pull-requests: read\njobs:") }));
  assert.deepEqual(rules(wide).filter((l) => l.includes("token-permissions")), [".github/workflows/ci.yml:7: token-permissions", ".github/workflows/ci.yml:8: token-permissions"]);
  for (const all of ["write-all", "read-all", "{ contents: read, packages: write }"])
    assert.match(audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("permissions:\n  contents: read\njobs:", `permissions: ${all}\njobs:`) })).stdout, /ci\.yml:6: token-permissions/, all);
  assert.equal(audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("permissions:\n  contents: read\njobs:", "permissions: {}\njobs:") })).status, 0);
});

test("AC-1451-4: WHEN a job reads a secret with no environment:, or a production job can run off main THEN the audit reports it", UNIX, () => {
  const noEnv = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("    environment: production\n", "") }));
  assert.equal(noEnv.status, 1, noEnv.stdout + noEnv.stderr);
  assert.match(noEnv.stdout, /^\.github\/workflows\/ci\.yml:24: secret-outside-environment: job deploy reads secrets\.DEPLOY_TOKEN with no environment:/m);
  const topEnv = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("jobs:\n", "env:\n  KEY: ${{ secrets.API_KEY }}\njobs:\n") }));
  assert.match(topEnv.stdout, /ci\.yml:9: secret-outside-environment: job test reads secrets\.API_KEY/);
  const offMain = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("    if: github.ref == 'refs/heads/main'\n", "") }));
  assert.equal(offMain.status, 1, offMain.stdout + offMain.stderr);
  assert.match(offMain.stdout, /^\.github\/workflows\/ci\.yml:16: deploy-off-main: job deploy deploys to production and can run from a ref other than main/m);
  const nameForm = SAFE.replace("    if: github.ref == 'refs/heads/main'\n", "").replace("    environment: production\n", "    environment:\n      name: production\n      url: https://example.com\n");
  assert.match(audit(fixture({ ".github/workflows/ci.yml": nameForm })).stdout, /ci\.yml:16: deploy-off-main/);
  // Push to main alone needs no if:, and a tag push can run off main.
  const pushOnly = SAFE.replace("  pull_request:\n", "").replace("    if: github.ref == 'refs/heads/main'\n", "");
  assert.doesNotMatch(audit(fixture({ ".github/workflows/ci.yml": pushOnly })).stdout, /deploy-off-main/);
  assert.match(audit(fixture({ ".github/workflows/ci.yml": pushOnly.replace("branches: [main]", "branches: [main]\n    tags: ['v*']") })).stdout, /deploy-off-main/);
  assert.match(audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("github.ref == 'refs/heads/main'", "github.ref == 'refs/heads/main' || github.event_name == 'workflow_dispatch'") })).stdout, /deploy-off-main/);
});

test("AC-1451-5: WHEN a workflow uses AWS_SECRET_ACCESS_KEY THEN the audit reports long-lived-cloud-key with an OIDC fix", UNIX, () => {
  const r = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("token: ${{ secrets.DEPLOY_TOKEN }}", "token: ${{ secrets.AWS_SECRET_ACCESS_KEY }}") }));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^\.github\/workflows\/ci\.yml:25: long-lived-cloud-key: secrets\.AWS_SECRET_ACCESS_KEY is a static cloud key: use OIDC: aws-actions\/configure-aws-credentials/m);
  for (const name of ["GCP_SA_KEY", "AZURE_CLIENT_SECRET", "CLOUDFLARE_API_TOKEN"])
    assert.match(audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("DEPLOY_TOKEN", name) })).stdout, new RegExp(`long-lived-cloud-key: secrets\\.${name} .*OIDC`), name);
  // A shell comment in a run block still expands ${{ }}, so it counts.
  const comment = SAFE.replace("      - run: npm test", "      - run: |\n          npm test # ${{ secrets.AWS_SECRET_ACCESS_KEY }}");
  assert.match(audit(fixture({ ".github/workflows/ci.yml": comment })).stdout, /ci\.yml:14: long-lived-cloud-key/);
});

test("AC-1451-6: WHEN every workflow in a fixture follows the list THEN the audit exits 0", UNIX, () => {
  const dir = fixture({ ".github/workflows/ci.yml": SAFE, ".github/workflows/lint.yaml": SAFE.replace("name: test", "name: lint") });
  const r = audit(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /No gaps in 3 file\(s\)\./);
  const json = audit(dir, ["--json"]);
  assert.deepEqual(JSON.parse(json.stdout), { status: "ok", findings: [], errors: [] });
  const bad = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(`@${SHA} # v7.0.1\n      - run`, "@v4\n      - run") }), ["--json"]);
  assert.equal(bad.status, 1);
  assert.deepEqual(JSON.parse(bad.stdout).findings.map((f) => [f.file, f.line, f.rule]), [[".github/workflows/ci.yml", 12, "unpinned-action"]]);
});

const ON_BLOCK = "on:\n  pull_request:\n  push:\n    branches: [main]\n";

test("AC-1451-1: WHEN the trigger is a flow map THEN pull_request_target is still reported, and a nested one exits 2", UNIX, () => {
  for (const on of ["on: {pull_request_target: null}\n", "on: { push: null, pull_request_target: null }\n"]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(ON_BLOCK, on) }));
    assert.equal(r.status, 1, `${on}${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^\.github\/workflows\/ci\.yml:2: pull-request-target/m, on);
  }
  const nested = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(ON_BLOCK, "on: {pull_request_target: {types: [opened]}}\n") }));
  assert.equal(nested.status, 2, nested.stdout + nested.stderr);
  assert.match(nested.stderr, /ci\.yml:2: can't parse: a nested or unclosed flow value/);
});

test("AC-1451-1: WHEN a step is written as a flow map THEN the audit exits 2, never hiding its uses:", UNIX, () => {
  const item = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("      - run: npm test", "      - {uses: actions/checkout@v4}") }));
  assert.equal(item.status, 2, item.stdout + item.stderr);
  assert.match(item.stderr, /ci\.yml:13: can't parse: a flow map as a list item/);
  const list = SAFE.replace(`    steps:\n      - uses: actions/checkout@${SHA} # v7.0.1\n      - run: npm test\n`, "    steps: [{uses: actions/checkout@v4}, {run: npm test}]\n");
  const r = audit(fixture({ ".github/workflows/ci.yml": list }));
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /ci\.yml:11: can't parse: a nested or unclosed flow value/);
});

test("AC-1451-1: WHEN an anchor, alias or tag sits inside a flow value THEN the audit exits 2", UNIX, () => {
  for (const [on, line] of [["env: {T: &t pull_request_target}\non: [*t]\n", 2], ["on: [!!str pull_request_target]\n", 2]]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(ON_BLOCK, on) }));
    assert.equal(r.status, 2, `${on}${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /can't parse: an anchor, alias or tag/, on);
    assert.match(r.stderr, new RegExp(`ci\\.yml:(?:${line}|${line - 1}):`), on);
  }
});

test("AC-1451-1: WHEN a key uses the explicit ? form THEN the audit exits 2, never losing the key", UNIX, () => {
  for (const on of ["on: {? pull_request_target: null}\n", "on: {? pull_request_target : null}\n"]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace(ON_BLOCK, on) }));
    assert.equal(r.status, 2, `${on}${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /ci\.yml:2: can't parse: an explicit key \(\? or :\)/, on);
  }
  const step = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("      - run: npm test", "      - ? uses\n        : actions/checkout@v4") }));
  assert.equal(step.status, 2, step.stdout + step.stderr);
  assert.match(step.stderr, /ci\.yml:13: can't parse: an explicit key \(\? or :\)/);
});

test("AC-1451-5: WHEN a quoted run: value holds an escaped quote or a # THEN the secret read is still seen, and a quote that runs past its line exits 2", UNIX, () => {
  for (const run of [
    '      - run: "echo \\"x # ${{ secrets.AWS_SECRET_ACCESS_KEY }}"',
    "      - run: 'it''s # ${{ secrets.AWS_SECRET_ACCESS_KEY }}'",
  ]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": SAFE.replace("      - run: npm test", run) }));
    assert.equal(r.status, 1, `${run}\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /ci\.yml:13: long-lived-cloud-key: secrets\.AWS_SECRET_ACCESS_KEY/, run);
  }
  const wrapped = SAFE.replace("      - run: npm test", '      - run: "echo x\n          # ${{ secrets.AWS_SECRET_ACCESS_KEY }}"');
  const r = audit(fixture({ ".github/workflows/ci.yml": wrapped }));
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /ci\.yml:13: can't parse: a quoted value that doesn't close on its line/);
});

test("#1451: a file the reader can't parse or read exits 2, never a silent pass", UNIX, () => {
  for (const [text, why] of [
    [SAFE.replace("    steps:\n      - uses", "    steps:\n\t- uses"), "a tab in the indent"],
    [SAFE.replace("permissions:\n  contents: read\n", "base: &base\n  contents: read\npermissions: *base\n"), "an anchor, alias or tag"],
    [SAFE.replace("jobs:", "permissions:\n  actions: write\njobs:"), "a duplicate key (permissions)"],
    ["name: x\n", "no on: trigger"],
  ]) {
    const r = audit(fixture({ ".github/workflows/ci.yml": text }));
    assert.equal(r.status, 2, `${why}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`ci\\.yml:\\d+: can't parse: ${why.replace(/[()]/g, "\\$&")}`));
  }
  // A link to nothing can't be read, whoever runs it (root reads past chmod 000).
  const dir = fixture({ ".github/workflows/ci.yml": SAFE });
  symlinkSync(join(dir, "nowhere.yml"), join(dir, ".github/workflows/gone.yml"));
  const unreadable = audit(dir);
  assert.equal(unreadable.status, 2, unreadable.stdout + unreadable.stderr);
  assert.match(unreadable.stderr, /^\.github\/workflows\/gone\.yml:0: can't read: ENOENT/m);
});

test("#1451: the audit reads main's docs/stack.md, so a branch can't opt out of it", UNIX, () => {
  const dir = fixture({ ".github/workflows/ci.yml": SAFE.replace("@" + SHA, "@v4") });
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { env: safeEnv() });
  git("checkout", "-q", "-b", "main");
  git("add", "docs/stack.md");
  git("commit", "-q", "-m", "stack");
  git("checkout", "-q", "-b", "feature");
  writeFileSync(join(dir, "docs", "stack.md"), '## CI\n\nci = "local"\n');
  assert.equal(audit(dir).status, 1, "main says actions: the branch's local line doesn't count");
});

/** Every file under dir/.github with its size, time and contents. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const s = statSync(p);
      out[p] = s.isDirectory() ? "dir" : `${s.size}:${s.mtimeMs}:${readFileSync(p, "utf8")}`;
      if (s.isDirectory()) walk(p);
    }
  };
  walk(join(dir, ".github"));
  return out;
}

test('AC-1451-7: WHEN docs/stack.md says ci = "local" THEN the audit prints that Actions are not opted in and exits 0, and setup-github --actions refuses', UNIX, () => {
  for (const stack of ['## CI\n\nci = "local"\n', "## CI\n\nno line\n"]) {
    const dir = fixture({ ".github/workflows/ci.yml": SAFE.replace("  pull_request:\n", "  pull_request_target:\n") }, "local");
    writeFileSync(join(dir, "docs", "stack.md"), stack);
    const r = audit(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), "Actions not opted in: nothing to audit");
    const setup = run(SETUP, dir, ["--actions"]);
    assert.equal(setup.status, 1, setup.stdout + setup.stderr);
    assert.match(setup.stderr, /setup-github --actions refuses: Actions are not opted in/);
    assert.deepEqual(gh(setup.calls), []);
  }
});

test("AC-1451-8: WHEN the audit or setup-github --actions runs THEN no file under .github/ is created or changed, and no settings API is called", UNIX, () => {
  const dir = fixture({ ".github/workflows/ci.yml": SAFE.replace("permissions:\n  contents: read\njobs:", "jobs:").replace("    environment: production\n", "") });
  const before = snapshot(dir);
  const r = audit(dir);
  const json = audit(dir, ["--json"]);
  const setup = run(SETUP, dir, ["--actions"]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(json.status, 1);
  assert.equal(setup.status, 1, setup.stdout + setup.stderr);
  assert.deepEqual(snapshot(dir), before, "nothing under .github/ changed");
  assert.deepEqual(gh(setup.calls), [], "the fake gh on PATH logged no call");
  assert.deepEqual(gh(json.calls), []);
  // The steps the person makes: one per rule found, and the settings the audit can't read.
  assert.match(setup.stdout, /token-permissions: Put `permissions:` with `contents: read` at the top/);
  assert.match(setup.stdout, /secret-outside-environment: Give each job named above `environment: production`/);
  assert.match(setup.stdout, /S1\. .*New environment, name it `production`, tick "Required reviewers"/);
  assert.match(setup.stdout, /S2\. Move deploy secrets into it/);
  assert.match(setup.stdout, /S3\. .*"Workflow permissions" by picking "Read repository contents and packages permissions"/);
  assert.match(setup.stdout, /S4\. .*`\/\.github\/ @acme` to \.github\/CODEOWNERS.*"Require review from Code Owners"/);
});

test("AC-1451-9: WHEN the skills are synced THEN the copies match, and stack step 11 names setup-github --actions", () => {
  const sync = spawnSync(process.execPath, ["scripts/sync-skills.mjs", "--check"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
  const sentence = 'With `ci = "actions"`, run `node .agents/skills/name/scripts/setup-github.mjs --actions` and give the person its steps';
  for (const dir of [".agents", ".claude"]) assert.ok(readFileSync(join(REPO, dir, "skills/stack/SKILL.md"), "utf8").includes(sentence), dir);
  for (const name of ["actions-audit.mjs", "actions-steps.mjs", "workflow-read.mjs", "setup-github.mjs"])
    assert.equal(readFileSync(join(REPO, ".claude/skills/name/scripts", name), "utf8"), readFileSync(join(REPO, ".agents/skills/name/scripts", name), "utf8"), name);
});
