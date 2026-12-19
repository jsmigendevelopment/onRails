// #3096 slice 5: scripts/lean/docs-reach.mjs counts, per mapped retired skill and guide, the sessions that still open
// the guide, the guide reads in all, and the sessions that opened only the skill's index. Synthetic offline
// transcripts, written here; one file is one session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { docsReach } from "../../scripts/lean/docs-reach.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/docs-reach.mjs", import.meta.url));
const PRIVATE = "/home/sekret-user/secret-app";
const PAIR = [{ skill: "web-security", guide: "web-security" }];

const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const slash = (skill) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill } }] } });
const user = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });

/** Writes each session's lines to its own file in a fresh folder; returns the folder and the file paths. */
function transcripts(sessions) {
  const dir = tmp("onrails-docs-reach-");
  const files = Object.entries(sessions).map(([name, lines]) => {
    const file = join(dir, `${name}.jsonl`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  });
  return { dir, files };
}

/** A docs folder holding the named guides only. */
function docsDir(...guides) {
  const dir = tmp("onrails-docs-reach-docs-");
  for (const g of guides) mkdirSync(join(dir, g));
  return dir;
}

const run = (args, docs = docsDir("web-security", "seo")) =>
  spawnSync(process.execPath, [SCRIPT, "--docs", docs, ...args], { encoding: "utf8", env: safeEnv() });

// The named example: two sessions open the mapped guide three times in all (one twice, one once, one of them after
// also opening the index), and a third opens only the skill index. A slash invocation opens no file.
const EXAMPLE = {
  a: [
    user("review the endpoints in secret-app"),
    read(`${PRIVATE}/.agents/docs/web-security/README.md`),
    bash("sed -n 1,40p .agents/docs/web-security/references/forms.md"),
  ],
  b: [read(".agents/skills/web-security/SKILL.md"), read(".agents/docs/web-security/README.md")],
  c: [read(`${PRIVATE}/.agents/skills/web-security/SKILL.md`), slash("web-security")],
};

// The contrast: nobody needs the guide. Two sessions open only the index (one of them twice), one reads another guide.
const CONTRAST = {
  a: [read(".agents/skills/web-security/SKILL.md"), bash("cat .agents/skills/web-security/SKILL.md")],
  b: [read(".agents/skills/web-security/SKILL.md"), read(".agents/skills/web-security/references/old.md")],
  c: [read(".agents/docs/seo/README.md"), read("docs/web-security/notes.md")],
};

test("AC-12-5: two of three sessions reached the guide with three reads, and the index-only session counts apart", () => {
  const { files } = transcripts(EXAMPLE);
  const res = run(["--map", "web-security=web-security", ...files]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| web-security \| web-security \| 2 \| 3 \| 1 \| 3 \|$/m);
  assert.deepEqual(docsReach(files, PAIR), {
    sessions: 3,
    pairs: [{ skill: "web-security", guide: "web-security", reached: 2, reads: 3, indexOnly: 1 }],
  });
});

test("AC-12-5 contrast: index reads and other guides never count as reaching the mapped guide", () => {
  const { files } = transcripts(CONTRAST);
  assert.deepEqual(docsReach(files, PAIR), {
    sessions: 3,
    pairs: [{ skill: "web-security", guide: "web-security", reached: 0, reads: 0, indexOnly: 2 }],
  });
  const both = docsReach(files, [...PAIR, { skill: "seo-skill", guide: "seo" }]);
  assert.deepEqual(both.pairs[1], { skill: "seo-skill", guide: "seo", reached: 1, reads: 1, indexOnly: 0 });
});

test("the same transcripts give the same counts as files, as their folder, and as --json", () => {
  const { dir, files } = transcripts(EXAMPLE);
  const expected = docsReach(files, PAIR);
  assert.deepEqual(docsReach([dir], PAIR), expected);
  const json = run(["--json", "--map", "web-security=web-security", dir]);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), expected);
});

test("an empty input is never counted as a measurement", () => {
  const empty = tmp("onrails-docs-reach-empty-");
  assert.throws(() => docsReach([empty], PAIR), /no session/);
  const res = run(["--map", "web-security=web-security", empty]);
  assert.equal(res.status, 2);
  assert.equal(res.stdout, "");
});

test("the report holds only the mapped names and counts, never a transcript line or path", () => {
  const { dir, files } = transcripts(EXAMPLE);
  const out = run(["--map", "web-security=web-security", ...files]).stdout;
  for (const text of ["sekret-user", "secret-app", "README.md", "forms.md", "SKILL.md", dir]) {
    assert.ok(!out.includes(text), `"${text}" leaked`);
  }
});

test("bad arguments, an unknown guide or a missing path fail with exit 2 and echo nothing private", () => {
  const { files } = transcripts(EXAMPLE);
  assert.equal(run([...files]).status, 2, "no mapping");
  assert.equal(run(["--map", "web-security=web-security"]).status, 2, "no transcript");
  assert.equal(run(["--map", "web-security", ...files]).status, 2, "a pair without a guide");
  assert.equal(run(["--map", "web-security=../secret-app", ...files]).status, 2, "a guide that is not a name");
  const unknown = run(["--map", "web-security=made-up-guide", ...files]);
  assert.equal(unknown.status, 2);
  assert.ok(!unknown.stderr.includes("made-up-guide"));
  const missing = run(["--map", "web-security=web-security", "/nowhere/secret-app/session.jsonl"]);
  assert.equal(missing.status, 2);
  assert.ok(!missing.stderr.includes("secret-app"));
});
