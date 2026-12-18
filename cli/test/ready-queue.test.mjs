import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

test("AC-2362-1: the PM checks the ready queue before selecting work or moving to a pass gate", () => {
  const skill = readFileSync(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf("2. **Pick work.**");
  const pick = skill.slice(start, skill.indexOf("Then, for every pick:", start));
  assert.match(pick, /ready-queue\.mjs[\s\S]*Read the pass status/);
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

test("AC-2362-3: the PM asks the CTO for ready MVP work and records the trigger in the status post", () => {
  const skill = readFileSync(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url), "utf8");
  const handoff = skill.split("\n").find((line) => line.includes("On `request-planning`"));
  const status = skill.split("\n").find((line) => line.includes("In the PM status post"));
  assert.match(handoff, /CTO planning seat.*deferred work the MVP needs.*small new issues labelled `status:ready`/);
  assert.match(status, /`ready` and `threshold`.*trigger timestamp.*handoff link/);
});
