// #3339 slice 4: the m1-busy-refs example replays through the real load-kinds.mjs CLI. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-busy-refs";
const LOG = `${DIR}/session.jsonl`;
const README = readFileSync(new URL(`../../${DIR}/README.md`, import.meta.url), "utf8");

/** The README's copyable command, run from the repo root with the real CLI. */
function readmeCommand() {
  const m = /```sh\n(node scripts\/lean\/load-kinds\.mjs [^\n]+)\n```/.exec(README);
  assert.ok(m, "README has a copyable load-kinds command");
  return m[1].split(" ").slice(1);
}
const run = (args) => spawnSync(process.execPath, args, { cwd: REPO, encoding: "utf8", env: safeEnv() });

/** Independent count: reads each line's Read path directly, without the tool's parser or regex. */
function expected(text, skill) {
  const row = { loads: 0, entry: 0, reference: 0 };
  for (const line of text.split("\n").filter(Boolean)) {
    for (const part of JSON.parse(line).message.content) {
      const parts = part.input.file_path.split("/");
      const at = parts.indexOf("skills");
      if (parts[at + 1] !== skill) continue;
      row.loads += 1;
      if (parts[at + 2] === "SKILL.md") row.entry += 1;
      else if (parts[at + 2] === "references") row.reference += 1;
    }
  }
  return row;
}

test("AC-3339-4: one build entry read and two build references show one entry and two reference reads of three loads", () => {
  const args = readmeCommand();
  assert.ok(args.includes(LOG), "the README command reads the example's log");
  const out = run(args);
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.deepEqual(report, { files: 1, skills: { build: { loads: 3, entry: 1, reference: 2 } } });
  assert.deepEqual(report.skills.build, expected(readFileSync(`${REPO}/${LOG}`, "utf8"), "build"));
});

test("AC-3339-4: the README's worked result is exactly what the CLI prints", () => {
  const shown = /\*\*Expected result:\*\*\n\n```json\n([\s\S]+?)\n```/.exec(README);
  assert.ok(shown, "README shows the expected JSON");
  const out = run(readmeCommand());
  assert.deepEqual(JSON.parse(out.stdout), JSON.parse(shown[1]));
});

test("AC-3339-4: the counts follow the input, so a third reference read changes the split", () => {
  const dir = tmp("onrails-busy-refs-");
  const text = readFileSync(`${REPO}/${LOG}`, "utf8");
  const extra = text.split("\n")[2].replace("evidence.md", "show-it.md");
  put(dir, "session.jsonl", `${text}${extra}\n`);
  const out = run(["scripts/lean/load-kinds.mjs", "--json", "--skill", "build", `${dir}/session.jsonl`]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).skills.build, { loads: 4, entry: 1, reference: 3 });
});
