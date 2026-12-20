// #3310 slice 2: the m1-start-trade example runs the real context-delta.mjs on two synthetic context-size reports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = "scripts/lean/context-delta.mjs";
const DIR = "scripts/lean/examples/m1-start-trade";
const BEFORE = `${DIR}/before.json`;
const AFTER = `${DIR}/after.json`;
// Run from the repo root, exactly as the README's copyable command does.
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8", env: safeEnv() });
const load = (path) => JSON.parse(readFileSync(`${REPO}/${path}`, "utf8"));
const bytesOf = (report, part) => report.targets[0].parts.find((p) => p.part === part).bytes;

test("AC-3310-2: instructions 40 bytes shorter and a list 15 bytes longer, same hook, report 25 net bytes saved and a negative saving for the list", () => {
  const out = run("--json", BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  const json = JSON.parse(out.stdout);
  // Independent expected result, worked out by hand: saved = before - after per component.
  // instructions 1000 -> 960 saves 40; skill listings 500 -> 515 saves -15; hook 200 -> 200 saves 0; net 25.
  assert.deepEqual(json, {
    bytesPerToken: 4,
    targets: [
      {
        target: "claude-code",
        components: [
          { component: "instructions", before: 1000, after: 960, saved: 40 },
          { component: "skill listings", before: 500, after: 515, saved: -15 },
          { component: "hook output", before: 200, after: 200, saved: 0 },
        ],
        before: 1700,
        after: 1675,
        saved: 25,
      },
    ],
  });
  const list = json.targets[0].components.find((c) => c.component === "skill listings");
  assert.ok(list.saved < 0, "the list's saving is negative");
});

test("AC-3310-2: the README's command prints the worked result saved in the example folder", () => {
  const out = run(BEFORE, AFTER);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, readFileSync(`${REPO}/${DIR}/expected.txt`, "utf8"));
  assert.match(out.stdout, /^\s+500\s+515\s+-15\s+skill listings$/m);
  assert.match(out.stdout, /^\s+1700\s+1675\s+\+25\s+total$/m);
  const readme = readFileSync(`${REPO}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${SCRIPT} ${BEFORE} ${AFTER}`), "README holds the copyable command");
});

test("AC-3310-2: the example inputs differ by -40 instructions, +15 skill listings and the same hook, with consistent totals", () => {
  const before = load(BEFORE);
  const after = load(AFTER);
  for (const report of [before, after]) {
    assert.equal(report.targets.length, 1);
    const [t] = report.targets;
    assert.equal(t.bytes, t.parts.reduce((sum, p) => sum + p.bytes, 0));
  }
  assert.equal(bytesOf(after, "instructions") - bytesOf(before, "instructions"), -40);
  assert.equal(bytesOf(after, "skills") - bytesOf(before, "skills"), 15);
  assert.equal(bytesOf(after, "hook"), bytesOf(before, "hook"));
});
