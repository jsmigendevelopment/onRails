// Tests for scripts/lean/qa-coverage.mjs (#2568): ready-to-try notices credited only by QA at their own revision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkQa } from "../../scripts/lean/qa-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/qa-coverage.mjs", import.meta.url));
const FIRST = "a".repeat(40);
const SECOND = "b".repeat(40);
const notice = (sha, window = "after") => ({ issue: 12, sha, window });

function run(notices, qa, ...flags) {
  const dir = tmp("onrails-lean-qa-");
  put(dir, "notices.json", typeof notices === "string" ? notices : JSON.stringify(notices));
  put(dir, "qa.json", JSON.stringify(qa));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "notices.json"), join(dir, "qa.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-2568-1: one QA pass at the first revision credits exactly one of two identical notices", () => {
  const out = run({ notices: [notice(FIRST), notice(SECOND)] }, { records: [`QA: pass @ ${FIRST}`] }, "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.credited, [{ issue: 12, sha: FIRST, window: "after" }]);
  assert.deepEqual(r.gaps, [{ issue: 12, sha: SECOND, window: "after", reason: "no QA record at this revision" }]);
  assert.deepEqual(r.windows.after, { notices: 2, withProof: 1, withoutProof: 1, measured: true, share: 0.5 });
  const text = run({ notices: [notice(FIRST), notice(SECOND)] }, { records: [`QA: pass @ ${FIRST}`] });
  assert.match(text.stdout, /^after: notices 2, with QA proof at their revision 1, without 1 \(50%\)$/m);
  assert.match(text.stdout, new RegExp(`^no proof: #12 @ ${SECOND} \\(after\\)`, "m"));
});

test("a window with no notices is unmeasured, never zero percent", () => {
  const r = checkQa({ notices: [notice(FIRST)] }, { records: [`QA: pass @ ${FIRST}`] });
  assert.deepEqual(r.windows.before, { notices: 0, withProof: 0, withoutProof: 0, measured: false, share: null });
  assert.match(run({ notices: [notice(FIRST)] }, { records: [] }).stdout, /^before: unmeasured \(no notices\)$/m);
});

test("a failed or flaky QA at the revision is no proof", () => {
  const r = checkQa(
    { notices: [notice(FIRST, "before"), notice(SECOND, "before")] },
    { records: [`QA: fail @ ${FIRST}`, `QA: pass @ ${SECOND}`, `QA: fail @ ${SECOND}`] },
  );
  assert.deepEqual(r.gaps.map((g) => g.reason), ["QA failed at this revision", "QA flaky at this revision"]);
  assert.equal(r.windows.before.withProof, 0);
});

test("bad input exits 2 with a field path, never a value", () => {
  const short = run({ notices: [notice("abc1234")] }, { records: [] });
  assert.equal(short.status, 2);
  assert.match(short.stderr, /notices\.notices\[0\]\.sha: expected a full 40-character sha/);
  assert.doesNotMatch(short.stderr, /abc1234/);
  const record = run({ notices: [] }, { records: [`QA: pass @ ${FIRST.slice(0, 7)}`] });
  assert.equal(record.status, 2);
  assert.match(record.stderr, /qa\.records\[0\]/);
  assert.equal(run({ notices: [{ ...notice(FIRST), window: "later" }] }, { records: [] }).status, 2);
  assert.equal(run("{not json", { records: [] }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "one.json"], { encoding: "utf8", env: safeEnv() }).status, 2);
});
