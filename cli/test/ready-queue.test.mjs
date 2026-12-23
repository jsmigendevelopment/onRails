import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";

test("AC-2362-1: the PM checks the ready queue before selecting work or moving to a pass gate", () => {
  const skill = coordinateText();
  const start = skill.indexOf("2. **Pick work.**");
  const pick = skill.slice(start, skill.indexOf("Then, for every pick:", start));
  assert.match(pick, /ready-queue\.mjs[\s\S]*Read the pass status/);
  assert.match(pick, /ready-queue\.mjs --local --lanes .* --last-trigger .*docs\/issues\//);
});

const script = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/ready-queue.mjs", import.meta.url));
const lastTrigger = "2026-12-18T04:00:00Z";
const issues = [{ labels: [{ name: "status:ready" }] }, { labels: [{ name: "status:in-progress" }] }];

function run(openIssues, lanes, previous, now) {
  return spawnSync(process.execPath, [script, "--lanes", lanes, "--last-trigger", previous], {
    env: safeEnv({ ONRAILS_NOW: now }),
    input: JSON.stringify(openIssues),
    encoding: "utf8",
  });
}

function queue(openIssues, lanes, previous = "never", now = lastTrigger) {
  const result = run(openIssues, lanes, previous, now);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("AC-2362-1: with four builder lanes the sweep counts only ready issues and uses eight as the threshold", () => {
  const openIssues = [...issues, ...Array.from({ length: 74 }, () => ({ labels: [] }))];
  assert.deepEqual(queue(openIssues, "4"), { ready: 1, threshold: 8, action: "request-planning" });
  const fullQueue = Array.from({ length: 8 }, () => issues[0]);
  assert.deepEqual(queue(fullQueue, "4"), { ready: 8, threshold: 8, action: "enough" });
  assert.deepEqual(queue([], "2"), { ready: 0, threshold: 4, action: "request-planning" });
});

test("AC-2443-1: a held, blocked, deferred or claimed ready issue contributes zero to the planning trigger", () => {
  const ready = { name: "status:ready" };
  const live = { labels: [ready, { name: "lane:normal" }] };
  for (const hold of ["deferred:post-mvp", "on-hold", "needs-human", "status:blocked", "agent-working"]) {
    for (const labels of [[ready, { name: hold }], [{ name: hold }, ready]]) {
      assert.deepEqual(queue([live, { labels }], "1"), { ready: 1, threshold: 2, action: "request-planning" }, hold);
    }
    // Removing the hold makes the row count again.
    assert.deepEqual(queue([live, { labels: [ready] }], "1"), { ready: 2, threshold: 2, action: "enough" }, hold);
  }
});

test("AC-2362-2: a low queue requests planning again only after six hours", () => {
  const before = queue(issues, "4", lastTrigger, "2026-12-18T09:59:59.999Z");
  const at = queue(issues, "4", lastTrigger, "2026-12-18T10:00:00Z");
  assert.deepEqual(before, { ready: 1, threshold: 8, action: "cooldown" });
  assert.deepEqual(at, { ready: 1, threshold: 8, action: "request-planning" });
});

test("AC-2362-2: a malformed sweep snapshot or previous trigger gives no planning decision", () => {
  for (const [openIssues, lanes, previous] of [
    [[{ labels: null }], "4", "never"],
    [issues, "0", "never"],
    [issues, "4", "yesterday"],
  ]) {
    const result = run(openIssues, lanes, previous, lastTrigger);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
  }
});

test("a first local sweep with no issue directory requests planning for one builder lane", () => {
  const cwd = tmp("onrails-local-ready-");
  assert.deepEqual(localQueue(cwd), { ready: 0, threshold: 2, action: "request-planning" });
});

test("local issue statuses use the same threshold and planning cooldown", () => {
  const cwd = tmp("onrails-local-ready-");
  const directory = join(cwd, "docs", "issues");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "001-ready.md"), "# Ready\r\n\r\nStatus: ready\r\n");
  writeFileSync(join(directory, "002-blocked.md"), "# Blocked\nStatus: blocked\n\n## Comments\nStatus: ready\n");
  writeFileSync(join(directory, "003-claimed.md"), "# Claimed\nStatus: in-progress · claimed by builder\n");
  writeFileSync(join(directory, "004-done.md"), "# Done\nStatus: done\n");
  writeFileSync(join(directory, "README.md"), "# Issue files\n");
  assert.deepEqual(localQueue(cwd, lastTrigger, "2026-12-18T09:59:59.999Z"), {
    ready: 1, threshold: 2, action: "cooldown",
  });
  assert.deepEqual(localQueue(cwd, lastTrigger, "2026-12-18T10:00:00Z"), {
    ready: 1, threshold: 2, action: "request-planning",
  });
  writeFileSync(join(directory, "005-legacy.md"), "# Issue without a status line\n\n## Goal\n");
  assert.deepEqual(localQueue(cwd), { ready: 2, threshold: 2, action: "enough" });
});

function localQueue(cwd, previous = "never", now = lastTrigger) {
  const result = spawnSync(process.execPath, [script, "--local", "--lanes", "1", "--last-trigger", previous], {
    cwd,
    env: safeEnv({ ONRAILS_NOW: now }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("AC-2362-3: the PM asks the CTO for ready MVP work and records the trigger in the status post", () => {
  const skill = coordinateText();
  const handoff = skill.split("\n").find((line) => line.includes("On `request-planning`"));
  const status = skill.split("\n").find((line) => line.includes("In the PM status post"));
  assert.match(handoff, /CTO planning seat.*deferred work the MVP needs.*small new issues labelled `status:ready`/);
  assert.match(status, /`ready` and `threshold`.*trigger timestamp.*handoff link/);
});

test("a sweep requests planning before the last approved build runs out, even with other open issues", () => {
  const result = spawnSync(process.execPath, [script, "--lanes", "1", "--last-trigger", "never", "--dispatch"], {
    env: safeEnv(), input: JSON.stringify({ approved: [17], proofs: [16], claim: [17] }), encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ready: 1, threshold: 2, action: "request-planning" });
});
