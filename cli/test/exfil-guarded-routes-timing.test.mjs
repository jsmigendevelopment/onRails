// #1630: hostile-input timing for the scans #1630 adds or widens (the CTO's standing rule: every new gate scan gets one).
// Each input is patch text passed only to guarded(). A linear scan grows about 4x from 400 KB to 1.6 MB; each case
// must stay within 8x, and 5 MB of it must read in under 15 seconds of wall time.
import assert from "node:assert/strict";
import { test } from "node:test";
import { guarded } from "../../.agents/skills/coordinate/scripts/exfil-guarded.mjs";

/** The CPU milliseconds of guarded() over `files`, the fastest of three runs. */
function cpu(files) {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const started = process.cpuUsage();
    guarded(files);
    const { user, system } = process.cpuUsage(started);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}
const fill = (unit, size) => unit.repeat(Math.ceil(size / unit.length));
const lines = (unit, size) => fill(`${unit}\n`, size).split("\n").filter(Boolean);
const added = (path, rows) => [{ filename: path, status: "added", patch: `@@ -0,0 +1,${rows.length} @@\n${rows.map((r) => `+${r}`).join("\n")}` }];
const PIECE = "A".repeat(48);
const CLOSE_AFTER = ["*", "/ -->"].join(""); // Joined at run time, so this file adds no such line itself.
const HOSTILE = {
  "spaces in an .html file": (n) => added("web/a.html", [fill(" ", n)]),
  "<!-- on one line": (n) => added("src/a.js", [fill("<!--", n)]),
  "<!-- and backticks on every line": (n) => added("src/a.js", lines("<!-- ` x", n)),
  "line-start --> lines and --> after a block comment": (n) => added("src/a.js", lines(`  --> \` ${CLOSE_AFTER} /* ${CLOSE_AFTER}`, n)),
  "backticks": (n) => added("src/a.js", [fill("`", n)]),
  "pieces between block comments": (n) => added("src/a.ts", lines(`"${PIECE}" /* ${"*".repeat(40)} */ +`, n)),
  "pieces after an unclosed block comment": (n) => added("src/a.ts", lines(`"${PIECE}" /* ${"/".repeat(40)}`, n)),
  "quoted-key lines": (n) => added("a.json", lines(`"k": "${PIECE}",`, n)),
  "quoted keys with quotes, colons and keys inside": (n) => added("a.json", lines(`"${PIECE}" " k:":" k:"'a':"b" "`, n)),
  "on attributes": (n) => added("web/a.html", lines('<a onclick="go()" onmouseover=x on=\'y\'>', n)),
  "an unclosed on attribute": (n) => added("web/a.html", [`<a onclick="${fill("x ", n)}`]),
  "one long attribute name": (n) => added("web/a.html", [fill("a", n)]),
  "names with spaces before no =": (n) => added("web/a.html", lines(`on${" ".repeat(60)}x`, n)),
  "character references in a handler": (n) => added("web/a.svg", [`<a onclick="${fill("&#101;&lpar;&Tab;%65", n)}">`]),
  "javascript: URLs": (n) => added("web/a.html", lines('<a href="java&#x09;script:x()">', n)),
  "Worker chains with no Worker": (n) => added("src/a.js", [`new ${fill("a.b?.", n)}`]),
  "bare require and getBuiltinModule": (n) => added("src/a.js", [fill("(require)[getBuiltinModule] ", n)]),
  "prefixed script tags": (n) => added("web/a.svg", lines("<svg:script><x:script></svg:script>", n)),
  "an unknown #! with every language's rules": (n) => added("bin/run", ["#!/usr/bin/env zx", ...lines(`${["ev", "al"].join("")} ${["req", "uire"].join("")}(x) __import__ <!-- \``, n)]),
};

for (const [name, make] of Object.entries(HOSTILE)) {
  test(`AC-1630 timing: WHEN the input is ${name} THEN 1.6 MB takes at most 8 times as long as 400 KB, and 5 MB under 15 seconds`, () => {
    const small = make(400_000), large = make(1_600_000);
    cpu(small);
    const ratio = cpu(large) / Math.max(cpu(small), 1);
    assert.ok(ratio <= 8, `${name}: ratio ${ratio.toFixed(2)}`);
    const huge = make(5_000_000);
    const started = performance.now();
    guarded(huge);
    const wall = performance.now() - started;
    assert.ok(wall < 15_000, `${name}: ${Math.round(wall)} ms`);
  });
}
