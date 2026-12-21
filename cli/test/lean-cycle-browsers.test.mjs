import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3908 slice 1: mid-run, the browser stops answering. The reader of test-by-hand-as-the-user's browsers.md reads from
// the top down to "## Steps" (the routing line says so) and needs the retry limit, what to report, which tabs are theirs
// and when to close them. The built-in browser's tool names are setup, so they moved into step 1, below that stop.
// A shorter read must keep every recovery step, and both hosts must read the same file.
const SOURCE = ".agents/skills/test-by-hand-as-the-user/references/browsers.md";
const COPY = ".claude/skills/test-by-hand-as-the-user/references/browsers.md";
const url = (p) => new URL(`../../${p}`, import.meta.url);
const read = (p) => readFileSync(url(p), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain 8f6d3dee: the recovery read (top to "## Steps") 2,077 B; the whole file 3,028 B.
const PATH_BEFORE = 2077;
const FILE_BEFORE = 3028;

const recoveryPath = (doc) => {
  const end = doc.indexOf("\n## Steps\n");
  assert.ok(end > 0, "the setup steps stay below the recovery read");
  return doc.slice(0, end + 1);
};

// What a reader whose browser stopped answering must reach, with the words that make each step checkable.
const RECOVERY = {
  "the retry limit": ["Don't retry in a loop.", "The same action fails 2 or 3 times?", "Stop and say what you tried."],
  "the reporting step": ["Say so once.", "Below Full, ask how to go on.", "mark that row not tested, put what you tried in the FYI and go on with the rest"],
  "tab ownership and closure": ["close the tabs you opened (step 5) before you report"],
  "the account limit": ["never sign out, change a setting or act on an account beyond the test"],
  "the localhost limit": ["can't open `localhost` or `file://` from your shell"],
};
const BUILT_IN_TOOLS = "Tools: `mcp__Claude_Browser__*`, or `mcp__remote-devices__Claude_Browser__*` from a cloud session linked to the computer (only `enable__mcp__remote-devices__Claude_Browser` shows? Call it first).";

test("AC-12282110-1: WHEN the same task is repeated on both hosts THEN the instructions take fewer bytes and retain the required steps", () => {
  const source = read(SOURCE);
  assert.equal(read(COPY), source, "both hosts read the same browsers.md");

  const path = recoveryPath(source);
  for (const [what, words] of Object.entries(RECOVERY)) for (const w of words) assert.ok(path.includes(w), `the recovery read keeps ${what}: ${w}`);
  assert.ok(path.indexOf("## Stop and say so") < path.indexOf("## Which browser"), "the stop rules come first");

  // The built-in browser's tool names are first-run setup: still in step 1, no longer in the recovery read.
  assert.ok(!path.includes(BUILT_IN_TOOLS), "the recovery read skips the built-in browser's tool names");
  const step1 = source.split("\n").find((l) => l.startsWith("1. **Load the tools in one ToolSearch call.**")) ?? "";
  assert.ok(step1.includes(`The built-in browser: one query for the whole prefix. ${BUILT_IN_TOOLS}`), "step 1 names the built-in browser's tools");
  assert.ok(source.includes("5. **Close the tabs you opened** before you report."), "step 5 still closes your tabs");
  assert.ok(source.includes("Use one of the person's tabs only when they ask."), "step 2 still leaves the person's tabs alone");

  assert.ok(bytes(path) < PATH_BEFORE, `the recovery read is ${bytes(path)} B, under ${PATH_BEFORE} B on the base`);
  assert.ok(bytes(source) <= FILE_BEFORE, `the whole file is ${bytes(source)} B, not over ${FILE_BEFORE} B on the base`);
});
