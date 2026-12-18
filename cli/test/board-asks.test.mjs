// #1438: the board keeps every ask by its #1423 ID. An ask clears only on an answer, a withdrawal or a superseding
// decision that names its ID. Everything else keeps it and says what happened. Fixtures are hand-built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { fakePull } from "./trust-fixtures.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const BOARD = join(REPO, ".agents/skills/coordinate/scripts/board.mjs");
const NOW = "2026-12-02T12:00:00Z";
const A = "ask-000000001-0000a@r1", B = "ask-000000002-0000b@r1";
const URL_ = "https://github.com/acme/app";
const ev = (type, hour, extra) => ({ ts: `2026-12-02T${hour}:00:00Z`, type, ...extra });
const ask = (id, title, extra) => ev("needs-you", "07", { id, title, issue: 1, level: "decision", ...extra });
const issueRow = (labels, extra) => ({ number: 1, title: "One", url: `${URL_}/issues/1`, labels: labels.map((name) => ({ name })), updatedAt: NOW, ...extra });
const mergedRow = { number: 5, title: "Work", url: `${URL_}/pull/5`, headRefName: "feat/1-work", author: { login: "me" }, mergedAt: "2026-12-02T09:00:00Z" };

/** A checkout and a home whose event log holds exactly these events. */
function setup(events) {
  const checkout = tmp("onrails-asks-co-"), home = tmp("onrails-asks-home-"), cache = tmp("onrails-asks-cache-");
  execFileSync("git", ["-C", checkout, "init", "-q", "-b", "main"], { env: safeEnv() });
  mkdirSync(join(home, ".onrails", "boards"), { recursive: true });
  const log = join(home, ".onrails", "boards", "app.events.jsonl");
  writeFileSync(log, events.map((e) => `${JSON.stringify(e)}\n`).join(""));
  return { checkout, home, cache, log };
}
function run(s, args) {
  const r = spawnSync(process.execPath, [BOARD, ...args, "--project", "app"], {
    cwd: s.checkout, encoding: "utf8",
    env: safeEnv({ HOME: s.home, USERPROFILE: s.home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: NOW, ONRAILS_TRUSTED_ACCOUNTS: "me", TZ: "UTC" }),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}
function file(s, name, rows) {
  const path = join(s.cache, name);
  writeFileSync(path, JSON.stringify(rows));
  return path;
}
const render = (s, rows) => run(s, ["render", "--print", ...(rows ? ["--github", file(s, "rows.json", rows)] : [])]);
const section = (text, heading) => text.split(/^## /m).find((p) => p.startsWith(heading)) ?? "";
/** The ask lines under the two "needs the person" headings. */
const asks = (text) => [section(text, "🛑"), section(text, "⏳")].join("\n").split("\n").filter((l) => l.startsWith("- "));
const lineFor = (text, title) => asks(text).find((l) => l.includes(title)) ?? "";

test("AC-2091-7: the coordinator closes an ordinary ask only with a live, verified relay reply for its current revision", unixOnly, () => {
  for (const [body, graphError, closes] of [
    [`${A} Yes`, false, true],
    [`${A} Yes`, true, false],
    [`${A}0 Yes`, false, false],
  ]) {
    const s = setup([ask(A, "Relay question", { issue: 8 }), ask(B, "Sibling question", { issue: 8 })]);
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/app"], { cwd: s.checkout, env: safeEnv() });
    fakePull(s.cache, { isPull: false, graphError,
      comments: [{ id: 301, node_id: "IC_301", body, user: { login: "acme-relay[bot]", type: "Bot", id: 4242 },
        performed_via_github_app: { id: 77 } }],
      extra: {
        "api -H Accept: application/vnd.github.raw+json repos/acme/app/contents/docs/profile.toml":
          '[trust]\nrelay_app_login = "acme-relay[bot]"\nrelay_app_user_id = 4242\nrelay_app_id = 77\n',
        "api apps/acme-relay": JSON.stringify({ id: 77, owner: { login: "acme-owner" } }),
      },
    });
    assert.match(lineFor(render(s), "Relay question"), /ask-000000001-0000a@r1/);
    const result = spawnSync(process.execPath, [BOARD, "event", "decision", `id=${A}`, "issue=8", "relay=301", "--project", "app"], {
      cwd: s.checkout, encoding: "utf8",
      env: safeEnv({ HOME: s.home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: NOW, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: [s.cache] }),
    });
    assert.equal(result.status, closes ? 0 : 2, result.stdout + result.stderr);
    const after = render(s);
    assert.equal(Boolean(lineFor(after, "Relay question")), !closes, after);
    assert.ok(lineFor(after, "Sibling question"), after);
  }
});

test("AC-1438-1: WHEN two asks sit on one issue and one is answered by ID THEN the other survives an unrelated edit, a label removal, a merge and a new conversation", () => {
  for (const answer of [ev("resolved", "08", { id: A }), ev("decision", "08", { id: A, issue: 1 })]) {
    const s = setup([ask(A, "First question"), ask(B, "Second question")]);
    assert.equal(asks(render(s)).length, 2, "both asks show");
    writeFileSync(s.log, [answer,
      ev("review", "08", { issue: 1, pr: 5, verdict: "pass" }),
      ev("merged", "09", { issue: 1, pr: 5 }),
      ev("started", "10", { issue: 1, thread: "a-new-conversation" }),
    ].map((e) => `${JSON.stringify(e)}\n`).join(""), { flag: "a" });
    const after = render(s, [issueRow([])]);
    assert.equal(asks(after).length, 1, after);
    assert.match(lineFor(after, "Second question"), new RegExp(B));
    assert.equal(lineFor(after, "First question"), "");
  }
});

test("AC-1438-1: WHEN the needs-human label is still there THEN it adds no row beside an open sibling ask and never reopens a resolved one", () => {
  const s = setup([ask(A, "First question"), ask(B, "Second question"), ev("resolved", "08", { id: A })]);
  assert.equal(asks(render(s, [issueRow(["needs-human"])])).length, 1);
  writeFileSync(s.log, `${JSON.stringify(ev("resolved", "09", { id: B }))}\n`, { flag: "a" });
  const after = render(s, [issueRow(["needs-human"])]);
  assert.equal(asks(after).length, 1);
  assert.match(asks(after)[0], /labelled needs-human on GitHub/);
  assert.doesNotMatch(asks(after)[0], /ask-/, "a label row, not a reopened ask");
});

test("AC-1438-2: WHEN a decision event names no ID for the ask THEN it stays open and a discrepancy shows", () => {
  for (const id of [undefined, "ask-000000009-00000@r1"]) {
    const text = render(setup([ask(A, "First question"), ev("decision", "08", { issue: 1, id, title: "Something" })]));
    assert.match(lineFor(text, "First question"), /discrepancy: a decision was recorded without this ID/);
  }
});

test("AC-1438-2: WHEN an answer names another revision of the ID THEN the ask stays open and a discrepancy shows", () => {
  const second = A.replace("@r1", "@r2");
  const s = setup([ask(A, "First question"), ev("needs-you", "08", { id: second, title: "Reworded question", issue: 1 }), ev("resolved", "09", { id: A })]);
  const text = render(s);
  assert.equal(asks(text).length, 1, "a revision replaces the question: one ask");
  assert.match(lineFor(text, "Reworded question"), /discrepancy: a withdrawal named another revision/);
});

test("AC-1438-3: WHEN a merge event has no linked resolution THEN the ask stays open and a discrepancy shows", () => {
  const text = render(setup([ask(A, "First question"), ev("merged", "09", { issue: 1, pr: 5 })]));
  assert.match(lineFor(text, "First question"), /discrepancy: PR #5 was merged/);
  assert.match(section(text, "✅ Merged today"), /PR #5/);
});

test("AC-1438-4: WHEN a GitHub row shows a merge with no linked resolution THEN the ask stays open and a discrepancy shows", () => {
  const text = render(setup([ask(A, "First question")]), [mergedRow]);
  assert.match(lineFor(text, "First question"), /discrepancy: PR #5 shows as merged on GitHub/);
});

test("AC-1438-5: WHEN a newer GitHub row has no needs-human label THEN the ask stays open and a discrepancy shows", () => {
  const s = setup([ask(A, "First question")]);
  assert.match(lineFor(render(s, [issueRow([])]), "First question"), /discrepancy: #1 changed on GitHub and has no needs-human label/);
  const older = render(s, [issueRow([], { updatedAt: "2026-12-02T06:00:00Z" })]);
  assert.match(lineFor(older, "First question"), /ask-/);
  assert.doesNotMatch(older, /discrepancy/);
});

test("AC-1438-6: WHEN sync sees the linked issue or pull request close THEN the ask stays open with a discrepancy, written once", () => {
  const s = setup([
    ask(A, "Issue question", { issue: undefined, link: `${URL_}/issues/12` }),
    ask(B, "Pull question", { issue: undefined, link: `${URL_}/pull/13` }),
  ]);
  const closed = (number, path) => ({ number, state: "closed", merged_at: null, html_url: `${URL_}/${path}/${number}` });
  const sync = () => JSON.parse(run(s, ["sync", "--repo", "acme/app", "--prs-file", file(s, "prs.json", [closed(13, "pull")]), "--issues-file", file(s, "issues.json", [closed(12, "issues")])]));
  assert.deepEqual(sync().written.map((e) => [e.type, e.id]).sort(), [["discrepancy", A], ["discrepancy", B]]);
  const text = render(s);
  assert.match(lineFor(text, "Issue question"), /discrepancy: issue #12 is closed on GitHub/);
  assert.match(lineFor(text, "Pull question"), /discrepancy: PR #13 is closed on GitHub/);
  assert.deepEqual(sync().written, [], "a second run writes nothing");
  assert.doesNotMatch(readFileSync(s.log, "utf8"), /"resolved"/);
});

test("AC-1438-7: WHEN an ask event has no ID THEN the board lists it as legacy, ambiguous, until its local id is named", () => {
  const s = setup([
    ask(undefined, "Old question"),
    ask("handoff-000000003-00000@r1", "Mislabelled question"),
    ask(A, "New question"),
    ev("decision", "08", { issue: 1 }),
    ev("merged", "09", { issue: 1, pr: 5 }),
  ]);
  const text = render(s);
  assert.match(lineFor(text, "Old question"), /legacy, ambiguous/);
  assert.match(lineFor(text, "Mislabelled question"), /legacy, ambiguous/);
  assert.doesNotMatch(lineFor(text, "New question"), /legacy/);
  const local = /id ([0-9a-f]{8})\b/.exec(lineFor(text, "Old question"))[1];
  run(s, ["event", "resolved", `id=${local}`]);
  assert.equal(lineFor(render(s), "Old question"), "");
});

test("AC-1438-8: WHEN board.mjs is counted THEN it has 500 lines or fewer", () => {
  assert.ok(readFileSync(BOARD, "utf8").split("\n").length - 1 <= 500);
});
