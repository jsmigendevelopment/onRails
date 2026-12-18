// #2416: kit lessons leave a project only through lesson check and stay local, and retro actions carry over by ID.
// AC-1 runs the staging script with a fake gh (the upstream) and a fake npx that runs this CLI's own lesson check.
// AC-2 replays dated retros in a temp repo. Local only: temp folders, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";
import { CLI, good, small } from "./lesson-fixture.mjs";
import { parseActions, retroActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";
import { dueLines } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { gather, render } from "../../.agents/skills/retro/scripts/retro-gather.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const STAGE = join(REPO, ".agents/skills/retro/scripts/kit-lesson.mjs");
const PRIVATE = "Quillmoor"; // a made-up private name, planted in the project's own docs
const SKILL_COPIES = ["", "plugin/cli/kit/files/core/"].flatMap((base) => [".agents", ".claude"].map((dir) => `${base}${dir}/skills`));

/** A project that names PRIVATE, a fake upstream gh that logs every call, and a fake npx running this CLI. */
function setup() {
  const dir = small("quillmoor-app", { "docs/vision.md": `# ${PRIVATE}\n\nThe app ${PRIVATE} keeps a shop's lists in one place.\n` });
  const bin = tmp("onrails-2416-bin-");
  const log = join(tmp("onrails-2416-log-"), "gh.log");
  fake(bin, "gh", `#!/bin/sh\necho "$@" >> '${log}'\n`);
  fake(bin, "npx", `#!/bin/sh\nshift 2\nexec '${process.execPath}' '${CLI}' "$@"\n`);
  return { dir, bin, log };
}

function stage(record, { dir, bin }) {
  const folder = tmp("onrails-2416-draft-");
  put(folder, "draft.json", JSON.stringify(record, null, 2));
  const home = tmp("onrails-2416-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1" }, { bins: [bin], cwd: folder });
  return spawnSync(process.execPath, [STAGE, "stage", join(folder, "draft.json"), "--dir", dir, "--now", "2026-12-18T12:00:00Z"],
    { cwd: folder, encoding: "utf8", env });
}

const kept = (dir) => {
  const folder = join(dir, ".git", "onrails", "kit-lessons");
  return existsSync(folder) ? readdirSync(folder) : [];
};

for (const [where, record] of [
  ["title", { ...good(), title: `${PRIVATE} sync stalls the retro` }],
  ["body", good({ lesson: `The retro missed the ${PRIVATE} step before the merge.` })],
]) {
  test(`AC-1: WHEN a kit lesson's ${where} holds a private name THEN lesson check refuses it, upstream gets no call, diagnostics omit the name and the local fix is offered`, () => {
    const s = setup();
    const out = stage(record, s);
    assert.equal(out.status, 1, out.stdout + out.stderr);
    const said = out.stdout + out.stderr;
    assert.doesNotMatch(said, new RegExp(PRIVATE, "i"), "no diagnostic repeats the name");
    assert.match(said, /Nothing was kept or sent/);
    assert.match(said, /project issue/, "the local fix is still offered");
    assert.equal(existsSync(s.log), false, "the fake upstream received no search, issue or comment");
    assert.deepEqual(kept(s.dir), []);
  });
}

test("AC-1: WHEN a clean kit lesson is staged THEN it is kept in the clone's git folder and nothing goes upstream", () => {
  const s = setup();
  const out = stage(good(), s);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /Nothing was sent upstream/);
  assert.equal(existsSync(s.log), false);
  assert.deepEqual(kept(s.dir), ["2026-12-18-1.json"]);
});

test("AC-1: WHEN retro, back and afk are read on Full THEN no step searches, files or comments in the kit repo, and retro stages kit lessons through lesson check", () => {
  for (const base of SKILL_COPIES) {
    const text = (name) => readFileSync(join(REPO, base, name, "SKILL.md"), "utf8");
    for (const name of ["retro", "back", "afk"]) {
      assert.doesNotMatch(text(name), /gh (issue|search|api)[^`\n]*--repo jsmigendevelopment\/onRails|gh issue create|the retro filed them/i, `${base}/${name}`);
    }
    // #2579: afk's hard stop, which runs the retro, lives in references/overnight.md.
    assert.doesNotMatch(readFileSync(join(REPO, base, "afk", "references", "overnight.md"), "utf8"), /gh (issue|search|api)[^`\n]*--repo jsmigendevelopment\/onRails|gh issue create|the retro filed them/i, `${base}/afk/references/overnight.md`);
    // #2672: the staging procedure lives in retro/references/kit-lesson.md, loaded only for a kit finding.
    const lesson = readFileSync(join(REPO, base, "retro", "references", "kit-lesson.md"), "utf8");
    assert.doesNotMatch(lesson, /gh (issue|search|api)[^`\n]*--repo jsmigendevelopment\/onRails|gh issue create|the retro filed them/i, `${base}/retro/references/kit-lesson.md`);
    assert.match(lesson, /kit-lesson\.mjs stage/, `${base}/retro/references/kit-lesson.md`);
    assert.match(text("retro"), /`references\/kit-lesson\.md`/, `${base}/retro`);
    assert.match(text("retro"), /At every level, Full included, nothing goes upstream/, `${base}/retro`);
    assert.match(lesson, /At every level, Full included, nothing goes upstream/, `${base}/retro/references/kit-lesson.md`);
  }
});

// AC-2: three dated retros (two that carry actions, one unrelated newer one), then two quiet returns.
const table = (rows) => `# Retro\n\n## Actions\n\n| ID | Finding | Action | Owner | Due | Disposition | Check on a future run | Link | Verified |\n|---|---|---|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n\n## Previous retro\n\nnone\n`;

function retros() {
  const dir = small("retro-app", { "README.md": "app\n" });
  put(dir, "docs/retros/2026-12-10-run.md", table([
    ["RA-20261210-1", "Size send-backs", "project: split the slices", "loop", "next run", "act", "send-backs: 0", "#41", ""],
    ["RA-20261210-2", "Stale preview", "project: refresh the preview", "Ada", "2026-12-12", "act", "preview age under 1 h", "#42", ""],
  ]));
  put(dir, "docs/retros/2026-12-12-run.md", table([
    ["RA-20261210-1", "Size send-backs", "project: split the slices", "builder skill", "next run", "act", "send-backs: 0", "#41", "no eligible case"],
    ["RA-20261212-1", "Slow gate", "project: cache the install", "loop", "2026-12-30", "defer", "gate under 10 min", "", ""],
  ]));
  put(dir, "docs/retros/2026-12-14-window-4h.md", table([
    ["RA-20261214-1", "Old note", "project: drop the note", "loop", "next run", "retire", "none", "", ""],
  ]));
  return dir;
}

test("AC-2: WHEN two retros carry actions and an unrelated one is newer THEN each carried action appears once, with its original owner", () => {
  const dir = retros();
  const { actions } = retroActions(dir, "2026-12-18");
  assert.deepEqual(actions.map((a) => a.id).sort(), ["RA-20261210-1", "RA-20261210-2", "RA-20261212-1", "RA-20261214-1"]);
  const carried = actions.filter((a) => a.open);
  assert.deepEqual(carried.map((a) => a.id).sort(), ["RA-20261210-1", "RA-20261210-2", "RA-20261212-1"]);
  assert.equal(carried.find((a) => a.id === "RA-20261210-1").owner, "loop", "the first retro's owner stays");
  assert.equal(carried.find((a) => a.id === "RA-20261210-1").verified, "no eligible case", "the later verdict is kept");
});

test("AC-2: WHEN /back returns twice with nothing new THEN each due action is listed exactly once each time, and issue closed and no eligible case are different outcomes", () => {
  const dir = retros();
  const issues = [{ number: 41, state: "OPEN" }, { number: 42, state: "CLOSED" }];
  for (const now of ["2026-12-18T09:00:00Z", "2026-12-18T15:00:00Z"]) {
    const lines = dueLines({ dir, now: Date.parse(now), issues });
    assert.equal(lines[0], "due retro actions: 2", lines.join("\n"));
    for (const id of ["RA-20261210-1", "RA-20261210-2"]) assert.equal(lines.filter((l) => l.includes(id)).length, 1, id);
    assert.doesNotMatch(lines.join("\n"), /RA-20261212-1|RA-20261214-1/, "a deferred action before its date and a retired one are not due");
    const sends = lines.find((l) => l.includes("RA-20261210-1"));
    const preview = lines.find((l) => l.includes("RA-20261210-2"));
    assert.match(sends, /owner loop · .*issue open; no eligible case/);
    assert.match(preview, /owner Ada · .*issue closed; not verified/);
  }
});

test("AC-2: WHEN no retro holds an open action THEN the due list is one line, so a caller starts no model", () => {
  const dir = small("quiet-app", { "README.md": "app\n" });
  assert.deepEqual(dueLines({ dir, now: Date.parse("2026-12-18T12:00:00Z") }), ["no due retro actions"]);
});

test("AC-2: WHEN the gatherer runs THEN it lists every carried action once with its outcome", () => {
  const dir = retros();
  const now = Date.parse("2026-12-18T12:00:00Z");
  const data = gather({ scope: "run", window: { from: now - 30 * 864e5, to: now }, dir, now, issues: [{ number: 42, state: "CLOSED" }] });
  assert.deepEqual(data.carried.map((a) => a.id).sort(), ["RA-20261210-1", "RA-20261210-2", "RA-20261212-1"]);
  if (!data.quiet) assert.match(render(data), /carried actions: 3/);
});

test("AC-2: WHEN an older five-column Actions table is read THEN it still parses, with no ID", () => {
  const old = "## Actions\n\n| Finding | Action | Owner | Check on a future run | Link |\n|---|---|---|---|---|\n| Slow | project: cache | loop | under 10 min | #7 |\n";
  const [row] = parseActions(old);
  assert.equal(row.id, "");
  assert.equal(row.owner, "loop");
  assert.deepEqual(row.refs, [7]);
});
