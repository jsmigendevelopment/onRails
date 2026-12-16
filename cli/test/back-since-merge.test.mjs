// #2268: /back's first line says how long ago the last merge was. Cases are written out, not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { sinceMerge } from "../../.agents/skills/back/scripts/since-merge.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/back/scripts/since-merge.mjs", import.meta.url));
const BACK = readFileSync(fileURLToPath(new URL("../../.agents/skills/back/SKILL.md", import.meta.url)), "utf8");
const dir = tmp("onrails-since-merge-");
const NOW = Date.parse("2026-12-15T12:00:00Z");

function run(content, name = "prs-all.json") {
  const file = join(dir, name);
  if (content !== undefined) writeFileSync(file, content);
  const r = spawnSync(process.execPath, [SCRIPT, "--github", file], { encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const pr = (number, headRefName, mergedAt) => ({ number, headRefName, mergedAt });

test("AC-2268-1: WHEN the newest merge was 5 h 20 min ago THEN it prints whole hours", () => {
  const list = [pr(9, "feat/9-x", "2026-12-15T06:40:00Z"), pr(8, "feat/8-x", "2026-12-14T01:00:00Z")];
  assert.equal(sinceMerge(list, NOW), "Last merge: 5 h ago (#9, 2026-12-15 06:40 UTC)");
});

test("AC-2268-2: WHEN the newest merge was under an hour ago THEN it prints minutes", () => {
  assert.equal(sinceMerge([pr(7, "fix/7-x", "2026-12-15T11:20:00Z")], NOW), "Last merge: 40 min ago (#7, 2026-12-15 11:20 UTC)");
});

test("AC-2268-3: WHEN the newest merge is from a chore/insights- branch THEN the next merged one counts", () => {
  const list = [pr(10, "chore/insights-2268", "2026-12-15T11:50:00Z"), pr(6, "feat/6-x", "2026-12-15T09:00:00Z"), pr(5, "feat/5-x", null)];
  assert.equal(sinceMerge(list, NOW), "Last merge: 3 h ago (#6, 2026-12-15 09:00 UTC)");
});

test("AC-2268-4: WHEN no pull request merged THEN it says none and the count", () => {
  const list = [pr(3, "feat/3-x", null), pr(4, "chore/insights-4", "2026-12-15T11:00:00Z")];
  assert.equal(sinceMerge(list, NOW), "Last merge: none in the last 2 pull requests");
  assert.deepEqual(run(JSON.stringify([pr(3, "feat/3-x", null)])), { code: 0, out: "Last merge: none in the last 1 pull requests", err: "" });
});

test("AC-2268-5: WHEN the file is missing, not JSON, not a list or another shape THEN it exits 2 with a reason", () => {
  for (const bad of ["nope", "{}", "[1]", '[{"number":"1","headRefName":"a","mergedAt":null}]', '[{"number":1,"headRefName":"a","mergedAt":"soon"}]', "[null]"]) {
    const r = run(bad);
    assert.equal(r.code, 2, bad);
    assert.match(r.err, /^since-merge: .+/, bad);
  }
  const missing = spawnSync(process.execPath, [SCRIPT, "--github", join(dir, "absent.json")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
});

test("AC-2268-6: WHEN /back writes its report THEN step 5 runs since-merge.mjs on prs-all.json and puts that line first", () => {
  const step5 = BACK.slice(BACK.indexOf("5. **Report"));
  assert.match(step5, /since-merge\.mjs --github <C>\/prs-all\.json/);
  assert.match(step5, /first line[^\n]*ahead of the newer-onRails line/);
  assert.match(BACK, /newer onRails[\s\S]*Put that line second in the report/);
});
