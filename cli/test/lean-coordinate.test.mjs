// Tests for coordinate's cloud decision packet (#2740, slice 5): the packet procedure loads only when the loop dispatches
// a cloud job. Reads both mirrors of the installed kit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

// The checked-in plugin CLI carries the bundled core kit, so this installs what a person gets.
const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const ROOTS = [".agents/skills", ".claude/skills"];
const REFERENCE = "references/cloud-packet.md";
// The loop's step 2 ("Pick work") on aimain d595d40, in UTF-8 bytes, before the packet procedure moved.
const BEFORE_STEP_BYTES = 9397;
// Detail only a cloud dispatch needs: none of it may stay inline.
const PACKET_DETAILS = [
  "Cloud briefs carry a decision packet (#2068).",
  "It holds decisions and opaque `r-` references only: never the library's name, slugs or paths.",
  "A job that needs more reports an access gap.",
];

/** The loop's step 2, from "2. **Pick work.**" up to step 3. */
function pickWork(entry) {
  const loop = entry.split("\n## The loop\n")[1] ?? "";
  return loop.split(/^2\. \*\*Pick work\.\*\*/m)[1]?.split(/^3\. /m)[0] ?? "";
}

/** The References table: path → its "Load when" text. */
function indexed(entry) {
  const table = entry.split(/^## References$/m)[1]?.split(/^## /m)[0] ?? "";
  return new Map([...table.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)].map((m) => [m[1], m[2]]));
}

function install() {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

test("AC-12182005-1: WHEN a worker reads coordinate without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    const step = pickWork(entry);
    assert.ok(step, `${root}: found step 2`);
    const bytes = Buffer.byteLength(`2. **Pick work.**${step}`, "utf8");
    assert.ok(bytes < BEFORE_STEP_BYTES, `${root}: step 2 is ${bytes} B, under ${BEFORE_STEP_BYTES} B`);
    assert.match(step, /^ {3}- \*\*Dispatching a cloud job\?\*\* Load `references\/cloud-packet\.md` first/m, `${root}: the trigger stays in step 2`);
    for (const detail of PACKET_DETAILS) assert.ok(!entry.includes(detail), `${root}: no inline copy of "${detail}"`);
  }
});

test("AC-12182005-2: WHEN preparing a cloud brief for a job with no library access THEN the entry point routes to readable instructions preserving the packet command, opaque references only and access-gap outcome", () => {
  const dir = install();
  for (const root of ROOTS) {
    const entry = readFileSync(`${dir}/${root}/coordinate/SKILL.md`, "utf8");
    assert.match(indexed(entry).get(REFERENCE) ?? "", /^Step 2: dispatching a cloud job/, `${root}: the References row loads ${REFERENCE}`);
    const path = posix.join(root, "coordinate", REFERENCE);
    assert.ok(exists(dir, path), `${path} is installed`);
    const ref = readFileSync(`${dir}/${path}`, "utf8");
    assert.ok(ref.includes("`node .agents/skills/research/scripts/research-lookup.mjs packet \"<the issue's open questions>\" --task <owner>/<repo>#<n>`"), `${path}: the packet command`);
    assert.ok(ref.includes("Paste the JSON into the brief"), `${path}: the packet goes in the brief`);
    assert.ok(ref.includes(PACKET_DETAILS[1]), `${path}: opaque references only`);
    assert.ok(ref.includes(PACKET_DETAILS[2]), `${path}: the access-gap outcome`);
    // The script the command runs is installed beside the skills.
    assert.ok(exists(dir, posix.join(root, "research/scripts/research-lookup.mjs")), `${root}: research-lookup.mjs is installed`);
  }
});
