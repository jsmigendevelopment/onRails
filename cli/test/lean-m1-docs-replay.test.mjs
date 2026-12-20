// #3096 slice 3: scripts/lean/docs-replay.mjs replays observed guide reads on an old and a new kit tree and pairs the
// two prices. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { LABEL, docsReplay, format } from "../../scripts/lean/docs-replay.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/docs-replay.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/docs/${path}` } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const paired = (reads, oldBytes, newBytes, savedBytes, status = "measured") => ({ reads, oldBytes, newBytes, savedBytes, status });
const side = (reads, bytes) => ({ reads, bytes });

/**
 * Old tree: guide alpha (900-byte README), guide beta (400-byte README, retired in the new tree).
 * New tree: alpha shrank to 600 bytes and gained a 250-byte reference; guide gamma (300-byte README) is new.
 */
function fixture(lines) {
  const dir = tmp("onrails-lean-docsreplay-");
  put(dir, "old/alpha/README.md", "a".repeat(900));
  put(dir, "old/beta/README.md", "b".repeat(400));
  put(dir, "old/README.md", "i".repeat(100));
  put(dir, "new/alpha/README.md", "a".repeat(600));
  put(dir, "new/alpha/references/deep.md", "d".repeat(250));
  put(dir, "new/gamma/README.md", "g".repeat(300));
  put(dir, "new/README.md", "i".repeat(80));
  put(dir, "logs/s1.jsonl", `${[...lines, "$ echo private-log-text"].join("\n")}\n`);
  return dir;
}

const run = (dir, ...flags) => spawnSync(process.execPath, [SCRIPT, ...flags, "--old", join(dir, "old"), "--new", join(dir, "new"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });
const json = (dir) => {
  const out = run(dir, "--json");
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

test("AC-12-3: a guide that shrank from 900 to 600 bytes and was opened twice saves 600 bytes in the paired estimate", () => {
  const r = json(fixture([read("alpha/README.md"), bash("cat .agents/docs/alpha/README.md"), bash("ls")]));
  assert.equal(r.label, LABEL);
  assert.deepEqual([r.files, r.calls], [1, 4]); // the fixture's private echo line is a Bash call too
  assert.deepEqual(r.guides.alpha, { trees: "both", paired: paired(2, 1800, 1200, 600), oldOnly: side(0, 0), newOnly: side(0, 0), unresolved: 0 });
  assert.deepEqual(r.paired, paired(2, 1800, 1200, 600));
  assert.deepEqual(r.unpaired, { oldOnly: side(0, 0), newOnly: side(0, 0) });
  const text = run(fixture([read("alpha/README.md"), bash("cat .agents/docs/alpha/README.md")]));
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^\| alpha \| both \| 2 \| 1800 \| 1200 \| 600 \| 0 \| 0 \| 0 \| 0 \| 0 \|$/m);
  assert.match(text.stdout, /^Paired estimate: saves 600 bytes \(old 1800 − new 1200\) over 2 reads of files in both trees\.$/m);
});

test("AC-12-3: a guide absent from one tree is reported separately and never enters the paired estimate", () => {
  const r = json(fixture([
    read("alpha/README.md"), read("alpha/README.md"),
    read("beta/README.md"), // retired: in the old tree only
    read("gamma/README.md"), read("alpha/references/deep.md"), // added: in the new tree only
  ]));
  assert.deepEqual(r.paired, paired(2, 1800, 1200, 600)); // unchanged by the unpaired reads
  assert.deepEqual(r.guides.beta, { trees: "old only", paired: paired(0, 0, 0, null, "unavailable"), oldOnly: side(1, 400), newOnly: side(0, 0), unresolved: 0 });
  assert.deepEqual(r.guides.gamma, { trees: "new only", paired: paired(0, 0, 0, null, "unavailable"), oldOnly: side(0, 0), newOnly: side(1, 300), unresolved: 0 });
  assert.deepEqual(r.guides.alpha.newOnly, side(1, 250)); // a file new under a guide both trees keep is also apart
  assert.deepEqual(r.unpaired, { oldOnly: side(1, 400), newOnly: side(2, 550) });
  assert.match(format(r), /^Reported apart, outside the paired estimate: 1 old-only reads \(400 bytes\), 2 new-only reads \(550 bytes\), 0 unresolved\. Docs index reads: 0\.$/m);
  assert.match(format(r), /^\| beta \| old only \| 0 \| 0 \| 0 \| unavailable \| 1 \| 400 \| 0 \| 0 \| 0 \|$/m);
});

test("AC-12-3: contrasting input, a guide that grew, shows a negative saving with exact totals", () => {
  const dir = fixture([read("alpha/README.md")]);
  put(dir, "new/alpha/README.md", "a".repeat(1000));
  const r = json(dir);
  assert.deepEqual(r.paired, paired(1, 900, 1000, -100));
});

test("AC-12-3: unresolved reads, index reads and repeated names in one call are counted apart, and output holds no log text or path", () => {
  const r = json(fixture([
    read("alpha/missing.md"), read("alpha/../../../secret.md"), read("README.md"),
    bash("cat .agents/docs/alpha/README.md .agents/docs/alpha/README.md"), read("private-name/README.md"),
  ]));
  assert.deepEqual([r.guides.alpha.unresolved, r.unresolved, r.indexReads], [2, 2, 1]);
  assert.deepEqual(r.paired, paired(1, 900, 600, 300));
  assert.deepEqual(Object.keys(r.guides), ["alpha", "beta", "gamma"]);
  const text = run(fixture([read("alpha/README.md"), read("private-name/README.md")]));
  assert.doesNotMatch(text.stdout, /private|\/kit|\.jsonl|README\.md/);
});

test("AC-12-3: empty input is unmeasured, never a zero or full saving", () => {
  // No tool calls at all: exit 3.
  const quiet = fixture([]);
  put(quiet, "logs/s1.jsonl", "plain prose with no tool call\n");
  const none = run(quiet);
  assert.equal(none.status, 3);
  assert.match(none.stderr, /unmeasured, not zero/);
  assert.equal(none.stdout, "");
  // Tool calls but no read of a file in both trees: the paired estimate is unavailable, not 0.
  const r = json(fixture([bash("ls"), read("beta/README.md")]));
  assert.deepEqual(r.paired, paired(0, 0, 0, null, "unavailable"));
  assert.deepEqual(r.unpaired.oldOnly, side(1, 400));
  assert.match(run(fixture([bash("ls")])).stdout, /^Paired estimate: unavailable \(no observed read of a file in both trees\)\.$/m);
});

test("docsReplay sums several sessions and agrees with format", () => {
  const dir = fixture([read("alpha/README.md")]);
  put(dir, "logs/s2.jsonl", `${read("alpha/README.md")}\n${read("gamma/README.md")}\n`);
  const r = docsReplay([join(dir, "logs")], join(dir, "old"), join(dir, "new"));
  assert.deepEqual([r.files, r.calls], [2, 4]);
  assert.deepEqual(r.paired, paired(2, 1800, 1200, 600));
  assert.match(format(r), /^\| Total \| — \| 2 \| 1800 \| 1200 \| 600 \| 0 \| 0 \| 1 \| 300 \| 0 \|$/m);
});

test("bad arguments and missing paths exit 2", () => {
  const opts = { encoding: "utf8", env: safeEnv() };
  const dir = fixture([read("alpha/README.md")]);
  const go = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], opts);
  assert.equal(go().status, 2);
  assert.equal(go("--old", join(dir, "old"), join(dir, "logs")).status, 2); // no --new
  assert.equal(go("--old", join(dir, "old"), "--new", join(dir, "new")).status, 2); // no logs
  assert.equal(go("--nope", "--old", join(dir, "old"), "--new", join(dir, "new"), join(dir, "logs")).status, 2);
  assert.match(go("--old", join(dir, "absent"), "--new", join(dir, "new"), join(dir, "logs")).stderr, /docs folder does not exist/);
  assert.match(go("--old", join(dir, "old"), "--new", join(dir, "new"), join(dir, "absent")).stderr, /log path does not exist/);
});
