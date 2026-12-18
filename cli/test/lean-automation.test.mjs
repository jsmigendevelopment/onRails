// #2581: automation's entry file keeps the levels and switches; the Full one-prompt kickoff lives in
// references/full-kickoff.md, which the References table indexes for Full only. The lookup below reads files only:
// it installs the kit into a temp folder, runs no skill and calls no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const ENTRY = "automation/SKILL.md";
const DISCLOSURE = '*"Type your idea once. Agents decide everything else and keep going. You take on the risk of what they do. You can steer any time."*';
const KICKOFF = 'On Full, `/idea "<pitch>"` runs the whole kickoff with no person step:';
// The entry file's UTF-8 bytes on both targets before #2581 moved the kickoff out.
const BYTES_BEFORE = 7656;
const ROW = /^\| `(references\/[\w-]+\.md)` \| (.+) \|$/gm;

/** What a session at `level` loads from automation in `skills`: the text it reads and every problem found. */
function resolve(skills, level) {
  const dir = join(skills, "automation");
  const entry = readFileSync(join(skills, ENTRY), "utf8");
  const problems = [];
  if (entry.includes(DISCLOSURE) || entry.includes(KICKOFF)) problems.push("eager copy of the kickoff in the entry file");
  const table = entry.slice(entry.indexOf("## References"));
  const rows = [...table.matchAll(ROW)].map(([, file, when]) => ({ file, when }));
  const forFull = (when) => /^(Full is picked|On Full)\b/.test(when);
  let text = entry;
  for (const { file, when } of rows) {
    if (forFull(when) && level !== "Full") continue;
    if (!existsSync(join(dir, file))) { problems.push(`missing destination: ${file}`); continue; }
    if (level === "Full" && /^Full is picked/.test(when)) text += readFileSync(join(dir, file), "utf8");
  }
  return { text, problems };
}

/** A writer of files under `root`. */
const writer = (root) => (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

function install() {
  const dir = tmp("onrails-lean-automation-");
  const home = tmp("onrails-lean-automation-home-");
  const cli = join(REPO, "plugin/cli/bin/cli.mjs");
  const child = spawnSync(process.execPath, [cli, "init", "--no-start"], { cwd: dir, env: safeEnv({ HOME: home, USERPROFILE: home }, { cwd: dir }), encoding: "utf8" });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  return dir;
}

test("AC-2581-1: WHEN a Hands-on and a Full selection use the same kit THEN only Full resolves the one-prompt walkthrough with the original disclosure", () => {
  const kit = install();
  for (const root of [kit, REPO]) {
    for (const mirror of MIRRORS) {
      const skills = join(root, mirror);
      const handsOn = resolve(skills, "Hands-on");
      const full = resolve(skills, "Full");
      assert.deepEqual(handsOn.problems, [], `${root} ${mirror} Hands-on`);
      assert.deepEqual(full.problems, [], `${root} ${mirror} Full`);
      assert.ok(!handsOn.text.includes(DISCLOSURE) && !handsOn.text.includes(KICKOFF), `${mirror}: Hands-on loads no kickoff`);
      assert.ok(full.text.includes(DISCLOSURE) && full.text.includes(KICKOFF), `${mirror}: Full loads the kickoff and its disclosure`);
      assert.match(full.text, /\*\*Still never:\*\* the always-stop list\./);
      assert.match(full.text, /every pick marked "AI pick, not reviewed"/);
      const bytes = statSync(join(skills, ENTRY)).size;
      assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file is ${bytes} B, under ${BYTES_BEFORE} B`);
    }
    assert.equal(readFileSync(join(root, MIRRORS[1], ENTRY), "utf8"), readFileSync(join(root, MIRRORS[0], ENTRY), "utf8"), root);
  }
});

test("AC-2581-1: the lookup catches a missing destination and an eager copy left in the entry file", () => {
  const entry = readFileSync(join(REPO, MIRRORS[0], ENTRY), "utf8");
  const kickoff = readFileSync(join(REPO, MIRRORS[0], "automation/references/full-kickoff.md"), "utf8");
  const full = readFileSync(join(REPO, MIRRORS[0], "automation/references/full.md"), "utf8");
  const root = tmp();
  const put = writer(root);
  put("automation/references/full.md", full);
  put(ENTRY, entry);
  assert.deepEqual(resolve(root, "Hands-on").problems, []);
  assert.deepEqual(resolve(root, "Full").problems, ["missing destination: references/full-kickoff.md"]);

  put("automation/references/full-kickoff.md", kickoff);
  assert.deepEqual(resolve(root, "Full").problems, []);
  put(ENTRY, entry.replace("## References", `${kickoff}\n## References`));
  assert.deepEqual(resolve(root, "Hands-on").problems, ["eager copy of the kickoff in the entry file"]);
});
