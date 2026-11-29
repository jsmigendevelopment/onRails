// #871 (part of #860, #838; split from #866): the review notes on the #855 lane check and the #848 scanner. The patch
// text is made up for a fake gh and never run; every host here is made up and never contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { rules } from "./pr-rules-fakes.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PACK = join(ROOT, "stacks", "tanstack-start");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

const LINK = "https://github.com/acme/app/pull/12";
const ALLOW = `// suspicious-code-allow dynamic-exec: runs a fixed script ${LINK}`;
const patch = (...lines) => `@@ -1,${lines.length} +1,${lines.length} @@\n${lines.join("\n")}`;
const lane = (patchText, name = "src/run.js") => rules({ files: [[name, 1, 1, "", "modified", patchText]] }).stdout;
const pad = (n) => Array.from({ length: n }, (_, i) => ` line${i}`);

test("AC-860-1: WHEN a pull request edits a line within 12 lines above an allow THEN the lane check puts it in the risky lane", () => {
  assert.match(lane(patch(" a", "+run(b);", " " + ALLOW)), /^Lane: risky\b.*src\/run\.js/m);
  assert.match(lane(patch("-run(a);", "+run(b);", " " + ALLOW)), /^Lane: risky\b/m);
  // The scanner pairs a decoder with a sink within 12 lines: 12 lines in between is the farthest an edit still counts.
  assert.match(lane(patch("+run(b);", ...pad(12), " " + ALLOW)), /^Lane: risky\b/m, "12 lines above");
  assert.doesNotMatch(lane(patch("+run(b);", ...pad(13), " " + ALLOW)), /Lane:/, "13 lines above is not reached");
  assert.match(lane(patch(" " + ALLOW, ...pad(12), "+run(b);")), /^Lane: risky\b/m, "12 lines below");
  assert.doesNotMatch(lane(patch(" " + ALLOW, ...pad(13), "+run(b);")), /Lane:/, "13 lines below is not reached");
  assert.doesNotMatch(lane(patch(" a", " b", " " + ALLOW)), /Lane:/, "an allow nothing changes near says nothing");
});

test("AC-860-3: WHEN the allow token is written in another letter case THEN the lane check reads it as an allow", () => {
  const upper = "// Suspicious-Code-ALLOW dynamic-exec: reviewed " + LINK;
  assert.match(lane(patch("+" + upper)), /^Lane: risky\b.*adds a suspicious-code-allow line/m);
  assert.match(lane(patch(" " + upper, "+run(b);")), /^Lane: risky\b/m);
  assert.match(lane(patch("+run(b);", " " + upper)), /^Lane: risky\b/m);
  // The scanner's own token is the same word, so a case the lane check reads is never one the scanner clears.
  assert.match(read("stacks", "tanstack-start", "scripts", "suspicious", "scan.ts"), /suspicious-code-allow\\s\+/);
});

test("AC-860-5: WHEN a pull request changes the allowed-domains list THEN the lane check puts it in the risky lane", () => {
  const listed = (status, text) => rules({ files: [["allowed-domains.txt", 1, 0, "", status, patch(text)]] }).stdout;
  assert.match(listed("modified", "+collector.badhost.dev"), /^Lane: risky\b.*allowed-domains\.txt/m);
  assert.match(listed("modified", "-api.goodhost.dev"), /^Lane: risky\b/m);
  assert.doesNotMatch(listed("modified", " api.goodhost.dev"), /Lane:/, "no changed line, nothing to review");
  const nested = rules({ files: [["apps/web/allowed-domains.txt", 1, 0, "", "modified", patch("+x.badhost.dev")]] }).stdout;
  assert.match(nested, /^Lane: risky\b/m, "the file in a sub-folder too");
});

const scan = (folder) =>
  spawnSync(process.execPath, [join(PACK, "scripts", "check-suspicious.ts"), `cli/test/fixtures/suspicious-code/${folder}`], {
    cwd: ROOT,
    encoding: "utf8",
    env: safeEnv(),
  });

test("AC-860-4: WHEN a string holding )=> sits in a timer's first argument beside a decoder THEN the scanner still fails it", () => {
  const hits = [...scan("fail").stderr.matchAll(/^(\S+):(\d+): (\S+): /gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`);
  assert.ok(hits.includes("timer-arrow-string.js:2 decode-then-run"), hits.join("\n"));
});

test("AC-860-4: WHEN a timer is given a real arrow function beside a decoder THEN the scanner passes it", () => {
  const r = scan("ok-arrow");
  assert.equal(r.status, 0, r.stderr);
});
