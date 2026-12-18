// Tests for `onrails bootstrap-check` (#2087): authority rows on main, GitHub capability probes, deploy prerequisites,
// the write-once bootstrap receipt and the coordinator's in-flight limit before the first test deploy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorityChecks, bootstrapCheck, inFlightLimit } from "../src/bootstrap-check.mjs";
import { MARKS } from "../src/marks.mjs";

const STACK = `## Automation level

- **Level:** full  <!-- recommended | full | hands-on | custom -->
- **Merges, tiny lane:** agents
- **Merges, normal lane:** agents
- **Merges, risky lane:** agents
- **In flight at once:** 3
`;
const REPO = "owner/app";
const PERMS = { pull: true, push: true };

// A fake GitHub: every probe answers 200 unless `status` overrides its path; `pulls` are the closed pull requests.
function fakeApi({ status = {}, pulls = [], perms = PERMS } = {}) {
  return (path) => {
    if (status[path]) return { status: status[path] };
    if (path === `repos/${REPO}`) return { status: 200, json: { permissions: perms, created_at: "2026-12-01T09:00:00Z", default_branch: "main" } };
    if (path.startsWith(`repos/${REPO}/pulls?state=closed&base=`)) return { status: 200, json: pulls };
    return { status: 200, json: [] };
  };
}

// Every input bootstrapCheck reads, held in memory. `written` collects each receipt write.
function io({ stack = STACK, api = fakeApi(), deploy, receipt = {}, now = "2026-12-18T15:00:00Z" } = {}) {
  const state = { receipt, written: [] };
  return {
    state,
    io: {
      now, api,
      git: (args) => (args[0] === "remote" ? `https://github.com/${REPO}.git\n` : ""),
      mainStack: () => stack,
      deploy: () => deploy ?? { scripts: { "deploy:test": "x" }, example: "CLOUDFLARE_ACCOUNT_ID=\n", env: { CLOUDFLARE_ACCOUNT_ID: "set" },
        files: ["src/routes/api/version.ts"] },
      stackLimit: () => 3,
      readReceipt: () => state.receipt,
      writeReceipt: (r) => { state.receipt = r; state.written.push(r); },
    },
  };
}

const failures = (r) => r.checks.filter((c) => c.status === MARKS.FAIL).map((c) => c.label);

test("a project that has everything passes every check", () => {
  const { io: x } = io();
  assert.deepEqual(failures(bootstrapCheck(x)), []);
});

test("AC-2087-1: WHEN docs/stack.md on main has an automation row the parser rejects THEN bootstrap-check fails quoting the row", () => {
  const bad = STACK.replace("**Level:** full", "**Level:** fully-automatic-please");
  const { io: x } = io({ stack: bad });
  const f = failures(bootstrapCheck(x));
  assert.equal(f.length, 1);
  assert.ok(f[0].includes("- **Level:** fully-automatic-please  <!-- recommended | full | hands-on | custom -->"), f[0]);
});

test("AC-2087-1: a merge row that doesn't say agents on Full fails quoting the row", () => {
  const [label] = authorityChecks(STACK.replace("**Merges, risky lane:** agents", "**Merges, risky lane:** person")).map((c) => c.label);
  assert.match(label, /Full is set, but this row doesn't let agents merge: - \*\*Merges, risky lane:\*\* person/);
});

test("AC-2087-1: a missing stack.md or Level line fails", () => {
  assert.equal(authorityChecks(null)[0].status, MARKS.FAIL);
  assert.equal(authorityChecks("# Stack\n")[0].status, MARKS.FAIL);
});

test("AC-2087-2: WHEN the merge probe returns 403 THEN it fails naming the missing capability", () => {
  const api = fakeApi({ status: { [`repos/${REPO}/pulls?state=closed&per_page=1`]: 403 } });
  const { io: x } = io({ api });
  assert.deepEqual(failures(bootstrapCheck(x)), ["GitHub: missing capability: merge pull requests (GitHub answered 403)"]);
});

test("AC-2087-2: a token without push permission fails naming each write capability", () => {
  const { io: x } = io({ api: fakeApi({ perms: { pull: true, push: false } }) });
  const f = failures(bootstrapCheck(x));
  assert.deepEqual(f, ["create branches", "open pull requests", "merge pull requests"]
    .map((c) => `GitHub: missing capability: ${c} (the token lacks push permission)`));
});

test("AC-2087-3: WHEN .env.example names a deploy variable that is unset THEN it lists that variable and exits non-zero", () => {
  const deploy = { scripts: { "deploy:test": "x" }, example: "CLOUDFLARE_ACCOUNT_ID=\nAPP_NAME=demo\n", env: {}, files: ["src/routes/api/version.ts"] };
  const { io: x } = io({ deploy });
  const r = bootstrapCheck(x);
  assert.deepEqual(failures(r), ["Deploy: missing CLOUDFLARE_ACCOUNT_ID (named in .env.example, unset here)"]);
});

test("AC-2087-3: a missing deploy:test script and version endpoint are named", () => {
  const { io: x } = io({ deploy: { scripts: {}, example: null, env: {}, files: ["src/main.ts"] } });
  const f = failures(bootstrapCheck(x)).join("\n");
  assert.match(f, /the test-deploy command/);
  assert.match(f, /a version endpoint/);
});

test("AC-2087-4: WHEN the first merge lands THEN the receipt gains first_merge once; a second run leaves it unchanged", () => {
  const pulls = [{ merged_at: null }, { merged_at: "2026-12-10T12:00:00Z" }, { merged_at: "2026-12-09T08:30:00Z" }];
  const t = io({ api: fakeApi({ pulls }) });
  const first = bootstrapCheck(t.io);
  assert.equal(first.receipt.first_merge, "2026-12-09T08:30:00Z");
  assert.equal(first.receipt.repo_created, "2026-12-01T09:00:00Z");
  assert.equal(t.state.written.length, 1);
  // A later run, after another merge and at a later time, changes nothing.
  t.io.api = fakeApi({ pulls: [...pulls, { merged_at: "2026-12-01T10:00:00Z" }] });
  t.io.now = "2026-12-19T00:00:00Z";
  const second = bootstrapCheck(t.io);
  assert.equal(second.changed, false);
  assert.equal(t.state.written.length, 1);
  assert.deepEqual(second.receipt, first.receipt);
});

test("AC-2087-4: --record writes first_test_deploy once at the run's time", () => {
  const t = io();
  assert.equal(bootstrapCheck(t.io, { record: "first_test_deploy" }).receipt.first_test_deploy, "2026-12-18T15:00:00Z");
  t.io.now = "2026-12-20T00:00:00Z";
  assert.equal(bootstrapCheck(t.io, { record: "first_test_deploy" }).receipt.first_test_deploy, "2026-12-18T15:00:00Z");
});

test("AC-2087-5: WHEN the receipt has no first_test_deploy THEN the coordinator's in-flight limit reads 1", () => {
  assert.equal(inFlightLimit({}, 3), 1);
  assert.equal(inFlightLimit({ first_merge: "2026-12-09T08:30:00Z" }, 3), 1);
  assert.equal(inFlightLimit({ first_test_deploy: "2026-12-10T00:00:00Z" }, 3), 3);
  const { io: x } = io();
  assert.equal(bootstrapCheck(x).inFlight, 1);
});
