// #3513: a retro action that links another repository's #42 keeps that repository's identity. The local issue list
// holds only this repository's issues, so the other one's state is unknown, never the local #42's. Offline fixtures only:
// temp repos with a made-up origin, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { parseActions, refsOf, retroActions } from "../../.agents/skills/retro/scripts/retro-sources.mjs";
import { dueLines } from "../../.agents/skills/retro/scripts/retro-actions.mjs";
import { gather, render } from "../../.agents/skills/retro/scripts/retro-gather.mjs";

// The checkout's origin is github.com/cedar-lane/retro-refs-app; the second repository is a synthetic one no fixture serves.
const SELF = "cedar-lane/retro-refs-app";

/** A git repo with that origin and one commit inside the gather window, so the report is not the quiet line. */
function small() {
  const dir = tmp("onrails-3513-");
  put(dir, "README.md", "app\n");
  const at = "2026-12-15T12:00:00Z";
  const env = safeEnv({ GIT_AUTHOR_NAME: "Ada Quill", GIT_AUTHOR_EMAIL: "ada@quill.test", GIT_COMMITTER_NAME: "Ada Quill", GIT_COMMITTER_EMAIL: "ada@quill.test",
    GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at, GIT_CONFIG_NOSYSTEM: "1" });
  for (const args of [["init", "-q"], ["remote", "add", "origin", `https://github.com/${SELF}.git`], ["add", "README.md"], ["commit", "-q", "--no-verify", "-m", "start"]]) {
    execFileSync("git", args, { cwd: dir, env });
  }
  return dir;
}
const UPSTREAM = "https://github.com/acme-upstream/widgets/issues/42";
const NOW = Date.parse("2026-12-18T12:00:00Z");

const table = (rows) => `# Retro\n\n## Actions\n\n| ID | Finding | Action | Owner | Due | Disposition | Check on a future run | Link | Verified |\n|---|---|---|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;

/** Two dated retros: RA-…-1 names the local #42, RA-…-2 links the upstream #42, and both come back in the later retro. */
function retros() {
  const dir = small();
  put(dir, "docs/retros/2026-12-10-run.md", table([
    ["RA-20261210-1", "Local flake", "project: fix the flake", "loop", "next run", "act", "flake: 0", "#42", ""],
    ["RA-20261210-2", "Upstream bug", "project: track the fix", "loop", "next run", "act", "bug gone", `[upstream #42](${UPSTREAM})`, ""],
  ]));
  put(dir, "docs/retros/2026-12-12-run.md", table([
    ["RA-20261210-1", "Local flake", "project: fix the flake", "loop", "next run", "act", "flake: 0", "#42", ""],
    ["RA-20261210-2", "Upstream bug", "project: track the fix", "loop", "next run", "act", "bug gone", `[upstream #42](${UPSTREAM}#issuecomment-1)`, "no"],
  ]));
  return dir;
}

const byId = (list, id) => list.find((a) => a.id === id);

for (const local of ["OPEN", "CLOSED"]) {
  const want = local.toLowerCase();
  test(`AC-1: WHEN local #42 is ${want} and an action links "upstream #42" in another repository THEN both states survive parsing, deduplication and reporting`, () => {
    const dir = retros();
    const issues = [{ number: 42, state: local }];

    const { actions } = retroActions(dir, "2026-12-18");
    assert.deepEqual(byId(actions, "RA-20261210-1").refs, [42], "the bare #42 is the local one");
    assert.deepEqual(byId(actions, "RA-20261210-2").refs, ["acme-upstream/widgets#42"], "deduplication keeps the upstream key, and adds no local #42");

    const data = gather({ scope: "run", window: { from: NOW - 30 * 864e5, to: NOW }, dir, now: NOW, issues });
    assert.match(byId(data.carried, "RA-20261210-1").outcome, new RegExp(`^issue ${want};`));
    assert.equal(byId(data.carried, "RA-20261210-2").outcome, "issue state unknown; check failed", "the upstream issue never takes the local state");

    const prev = data.previous.actions;
    assert.deepEqual(byId(prev, "RA-20261210-1").issues, [{ ref: "#42", number: 42, state: want }]);
    assert.deepEqual(byId(prev, "RA-20261210-2").issues, [{ ref: "acme-upstream/widgets#42", number: null, state: "unknown" }]);
    const text = render(data);
    assert.match(text, /fix the flake · owner loop · check: flake: 0 · #42 /);
    assert.match(text, /track the fix · owner loop · check: bug gone · acme-upstream\/widgets#42 unknown$/m);
    assert.match(text, /RA-20261210-2 .* issue state unknown; check failed/);

    const due = dueLines({ dir, now: NOW, issues }).join("\n");
    assert.match(due, new RegExp(`RA-20261210-1 .* issue ${want}; not verified`));
    assert.match(due, /RA-20261210-2 .* issue state unknown; check failed/);
  });
}

test("AC-2: WHEN references are keyed by owner, repo and number THEN only this repository's resolve locally, and a bare #42 still does", () => {
  assert.deepEqual(refsOf("#42", SELF), [42], "a bare #42");
  assert.deepEqual(refsOf(`[#42](https://github.com/${SELF}/issues/42)`, SELF), [42], "a link to this repository");
  assert.deepEqual(refsOf(`[#42](https://github.com/Cedar-Lane/Retro-Refs-App/pull/42#issuecomment-9)`, SELF), [42], "owner and repo compare without case");
  assert.deepEqual(refsOf(`[upstream #42](${UPSTREAM})`, SELF), ["acme-upstream/widgets#42"], "the label's #42 is not read");
  assert.deepEqual(refsOf(`see ${UPSTREAM} and acme-upstream/gears#7`, SELF), ["acme-upstream/widgets#42", "acme-upstream/gears#7"], "a plain URL and a shorthand");
  assert.deepEqual(refsOf(`[upstream #42](${UPSTREAM})`), ["acme-upstream/widgets#42"], "with no known origin, a link is another repository's");
  assert.deepEqual(refsOf("[Main](https://github.com/acme-upstream/widgets/commit/abc) #9", SELF), [9], "a link that names no issue adds none");

  const [row] = parseActions(table([["RA-20261210-3", "Both", "project: #42 and acme-upstream/widgets#42", "loop", "next run", "act", "x", "", ""]]), SELF);
  assert.deepEqual(row.refs, ["acme-upstream/widgets#42", 42]);
});

test("AC-2: WHEN only local data is available THEN the external reference reports unknown and the test fails on any substitution of the local state", () => {
  const dir = small();
  put(dir, "docs/retros/2026-12-10-run.md", table([
    ["RA-20261210-1", "Upstream only", "project: wait for upstream", "loop", "next run", "act", "fixed", `[upstream #42](${UPSTREAM})`, ""],
    ["RA-20261210-2", "Own link", "project: close the loop", "loop", "next run", "act", "done", `[#42](https://github.com/${SELF}/issues/42)`, ""],
  ]));
  for (const state of ["OPEN", "CLOSED"]) {
    const lines = dueLines({ dir, now: NOW, issues: [{ number: 42, state }] });
    const upstream = lines.find((l) => l.includes("RA-20261210-1"));
    assert.match(upstream, /issue state unknown; not verified/, `local #42 ${state} leaked into the upstream #42: ${upstream}`);
    assert.match(lines.find((l) => l.includes("RA-20261210-2")), new RegExp(`issue ${state.toLowerCase()}; not verified`), "a link to this repository still resolves locally");
  }
});
