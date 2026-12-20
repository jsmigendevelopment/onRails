// #3342 slice 5 (M1), AC-3342-5: a rule observed once in two eligible cases before and twice in two after. The example
// in scripts/lean/examples/m1-delivery-window/ is run through the real CLI, scripts/lean/compliance-window.mjs. The
// expected counts are read here from the example's own Rules tables with a separate reader, never the CLI's parser.
// Synthetic inputs only; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "scripts/lean/compliance-window.mjs");
const DIR = "scripts/lean/examples/m1-delivery-window";
const FILES = ["before.md", "after.md"].map((f) => `${DIR}/${f}`);
const RULE = "review-verdict-present";

/** Independent reader: rule rows between the usage markers, as name -> { held, broke, unknown }. */
function rules(text) {
  const section = text.split("<!-- usage:start -->")[1].split("<!-- usage:end -->")[0];
  const out = new Map();
  for (const line of section.split("### Rules")[1].split("\n")) {
    const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
    if (cells.length === 4 && cells.slice(1).every((c) => /^\d+$/.test(c))) {
      const [held, broke, unknown] = cells.slice(1).map(Number);
      out.set(cells[0], { held, broke, unknown });
    }
  }
  return out;
}

const read = (rel) => readFileSync(join(REPO, rel), "utf8");

function run(args, files = FILES) {
  const out = spawnSync(process.execPath, [CLI, ...args, ...files], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

test("AC-3342-5: the example's inputs are the case: one of two eligible before, two of two after, for one rule", () => {
  const [before, after] = FILES.map((f) => rules(read(f)));
  assert.deepEqual([...before.keys()], [RULE]);
  assert.deepEqual([...after.keys()], [RULE]);
  const b = before.get(RULE);
  const a = after.get(RULE);
  assert.deepEqual([b.held, b.held + b.broke], [1, 2], "before: observed once in two eligible cases");
  assert.deepEqual([a.held, a.held + a.broke], [2, 2], "after: observed twice in two eligible cases");
  assert.equal(b.unknown + a.unknown, 0, "no unknown observations, so eligible is exactly held plus broke");
});

test("AC-3342-5: the real CLI shows the underlying 1 of 2 and 2 of 2 counts beside the rates", () => {
  const [before, after] = FILES.map((f) => rules(read(f)).get(RULE));
  const rows = JSON.parse(run(["--json"]));
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.rule, RULE);
  for (const [got, want] of [[row.before, before], [row.after, after]]) {
    assert.deepEqual({ held: got.held, broke: got.broke, unknown: got.unknown }, want);
    assert.equal(got.present, true);
    assert.equal(got.compliance, want.held / (want.held + want.broke));
  }
  assert.equal(row.before.compliance, 0.5);
  assert.equal(row.after.compliance, 1);
  assert.equal(row.change, 0.5);
});

test("AC-3342-5: the counts, not the rate, carry the sample: 2 of 4 gives the same 50% with different counts", () => {
  const file = join(tmp("onrails-delivery-window-"), "before.md");
  writeFileSync(file, read(FILES[0]).replace(`| ${RULE} | 1 | 1 | 0 |`, `| ${RULE} | 2 | 2 | 0 |`));
  const [row] = JSON.parse(run(["--json"], [file, FILES[1]]));
  assert.equal(row.before.compliance, 0.5, "the rate alone can't tell 1 of 2 from 2 of 4");
  assert.deepEqual([row.before.held, row.before.broke], [2, 2]);
  assert.match(run([], [file, FILES[1]]), /before: 50% \(held 2, broke 2\)/);
});

test("AC-3342-5: the README's command and worked result match the real CLI text output", () => {
  const readme = read(`${DIR}/README.md`);
  assert.ok(readme.includes(`node scripts/lean/compliance-window.mjs ${FILES.join(" ")}`), "the copyable command names the example files");
  const worked = /## Worked result\n\n```text\n([\s\S]*?)```/.exec(readme);
  assert.ok(worked, "the README holds a worked result");
  const out = run([]);
  assert.equal(out, worked[1]);
  assert.match(out, /^ {2}before: 50% \(held 1, broke 1\), unknown 0$/m);
  assert.match(out, /^ {2}after: 100% \(held 2, broke 0\), unknown 0$/m);
});
