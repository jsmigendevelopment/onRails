// #2390: the PM coordinates and never makes an advanced decision. One table (coordinate/references/who-decides.md)
// says who decides each kind; decision-signoff.mjs and pr-rules.mjs judge sign-offs by it, and cto-question.mjs drafts
// and checks the CTO question the PM files instead of deciding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { SCRIPTS, checkout, git, patchedFile, rules } from "./pr-rules-fakes.mjs";
import { REFUSAL, checkProblem, ctoLabel, draft } from "../../.agents/skills/coordinate/scripts/cto-question.mjs";
import { fileProblem } from "../../.agents/skills/coordinate/scripts/decision-signoff.mjs";
import { readTable, route } from "../../.agents/skills/coordinate/scripts/who-decides.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const CTO_SCRIPT = join(ROOT, SCRIPTS, "cto-question.mjs");
const WHO_SCRIPT = join(ROOT, SCRIPTS, "who-decides.mjs");

/** A decision file: `originator`, then a Kind line when `kind` is given, then `signOff`. */
const decision = (id, { kind, originator = "AI pick, not reviewed", signOff }) =>
  `# Decision ${id}\n\n- **Date:** 2026-12-18\n- **Decision:** New.\n- **Options considered:** a; b.\n- **Why:** Because.\n- **Originator:** ${originator}\n${kind ? `- **Kind:** ${kind}\n` : ""}- **Signed off:** ${signOff}\n`;

/** A PM sweep that meets a design choice the library doesn't cover. */
const REQUEST = {
  question: "Should the board cache issue lists per sweep?",
  kind: "design",
  context: "Each sweep reads every open issue; #1228 shows two lanes reading the same list.",
  options: ["Cache one list per sweep in .onrails/", "Read GitHub every time"],
  decides: "How the board reads issues, and the API budget per sweep.",
  library: { entries: ["autopilot-11", "cto-merge-bottleneck"], why: "neither covers caching the board's issue list" },
};

test("AC-2390-1: WHEN the PM's skill is read THEN it carries the rule, points at the one table, and the builder's question goes through the PM", () => {
  const coordinate = read(".agents/skills/coordinate/SKILL.md");
  assert.match(coordinate, /\*\*The PM coordinates, and decides only the pipeline\*\* \(#2390\)/);
  for (const words of ["references/who-decides.md", "cto-question.mjs draft", "cto-question.mjs check", "`research:astra`", "[cto] label"]) {
    assert.ok(coordinate.includes(words), words);
  }
  assert.match(read(".agents/skills/build/SKILL.md"), /Don't pick: ask the PM that dispatched you[^\n]*who-decides\.md/);
  const table = read(".agents/skills/coordinate/references/who-decides.md");
  assert.match(table, /Builder questions take the same route/);
});

test("AC-2390-2: WHEN a PM sweep meets a design choice the library doesn't cover THEN it drafts a CTO issue, labelled, with the Library checked line, instead of deciding", () => {
  assert.equal(route("design").goes, false, "below Full a design choice waits for the CTO");
  const issue = draft(REQUEST);
  assert.equal(issue.title, "CTO: Should the board cache issue lists per sweep?");
  assert.deepEqual(issue.labels, ["research:astra"]);
  for (const words of ["Kind: design", "## Context", "## Options", "1. Cache one list per sweep in .onrails/", "2. Read GitHub every time", "## What it decides",
    "Library checked: autopilot-11, cto-merge-bottleneck - not covered because neither covers caching the board's issue list"]) {
    assert.ok(issue.body.includes(words), words);
  }
  assert.equal(checkProblem(issue.body), null, "the drafted question passes the CTO's check");
  assert.throws(() => draft({ ...REQUEST, covered: "decision 1228-1" }), /covers it \(decision 1228-1\): apply that entry and cite it/);
  assert.throws(() => draft({ ...REQUEST, kind: "pipeline" }), /pipeline isn't a CTO kind: The PM decides it/);
  assert.throws(() => draft({ ...REQUEST, kind: "go-live" }), /go-live isn't a CTO kind: Stop: ask the owner/);
  assert.throws(() => draft({ ...REQUEST, library: { entries: [], why: "x" } }), /library entries searched/);
});

test("AC-2390-2: WHEN docs/profile.toml sets [cto] label THEN the drafted CTO issue carries that label, else research:astra", () => {
  assert.equal(ctoLabel(""), "research:astra");
  assert.equal(ctoLabel("[cto]\nlabel = \"research:cto\"\n"), "research:cto");
  const dir = tmp("onrails-cto-");
  put(dir, "docs/profile.toml", "[cto]\nlabel = \"research:cto\"\n");
  writeFileSync(join(dir, "request.json"), JSON.stringify(REQUEST));
  const r = spawnSync(process.execPath, [CTO_SCRIPT, "draft", "request.json"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).labels, ["research:cto"]);
});

test("AC-2390-3: WHEN a CTO question has no Library checked line THEN check exits 1 and prints the refusal comment; with one it exits 0", () => {
  const dir = tmp("onrails-cto-");
  const without = draft(REQUEST).body.replace(/^Library checked:.*$/m, "");
  for (const body of [without, without + "Library checked: autopilot-11\n", without + "Library checked: - not covered because x\n"]) {
    writeFileSync(join(dir, "body.md"), body);
    const r = spawnSync(process.execPath, [CTO_SCRIPT, "check", "body.md"], { cwd: dir, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.stdout.trim(), REFUSAL);
  }
  writeFileSync(join(dir, "body.md"), draft(REQUEST).body);
  const r = spawnSync(process.execPath, [CTO_SCRIPT, "check", "body.md"], { cwd: dir, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stdout);
});

/** pr-rules.mjs on pull request 9 whose head adds `added` ({ path: text }) on top of main's checkout. */
function pullRequest(added) {
  const dir = checkout();
  const base = git(dir, "rev-parse", "HEAD").trim();
  for (const [path, text] of Object.entries(added)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "head");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const files = Object.entries(added).map(([path, text]) => patchedFile(path, text.replace(/\n$/, "").split("\n").map((l) => `+${l}`), { status: "added" }));
  // #2482: the description cites each decision file it adds, as rule 4's guard requires, so only the sign-off is judged.
  const cites = Object.keys(added).map((p) => /^docs\/decisions\/(.+)\.md$/.exec(p)?.[1]).filter(Boolean).map((id) => `decision ${id}`);
  const body = `Adds sharing${cites.length ? ` per ${cites.join(", ")}` : ""}.\n\nCloses #5`;
  return rules({ dir, sha: head, base, files, body, args: ["9", "--repo", "acme/app", "--head", head] });
}

test("AC-2390-4: WHEN a pull request adds a PM-signed or builder-signed architecture decision THEN pr-rules fails it; a CTO-signed one passes", () => {
  const pm = pullRequest({ "docs/decisions/5-1.md": decision("5-1", { kind: "architecture", signOff: "PM coord-a" }) });
  assert.equal(pm.status, 1, pm.stdout);
  assert.match(pm.stderr, /docs\/decisions\/5-1\.md: architecture is a CTO kind: it needs a CTO sign-off, not a PM one \(who-decides\.md, #2390\)/);
  const builder = pullRequest({ "docs/decisions/5-1.md": decision("5-1", { kind: "architecture", signOff: "PM build-5" }) });
  assert.equal(builder.status, 1, builder.stdout);
  assert.match(builder.stderr, /names a builder's session \(build-5\)/);
  const cto = pullRequest({ "docs/decisions/5-1.md": decision("5-1", { kind: "architecture", signOff: "CTO cto-onrails-1" }) });
  assert.equal(cto.status, 0, cto.stderr);
  const row = pullRequest({ "docs/decisions.md": "# Decisions\n\n| # | Date | Decision | Originator |\n|---|---|---|---|\n| 1 | 2026-12-18 | New. | AI pick, not reviewed · Kind: architecture · Signed off: PM coord-a |\n" });
  assert.equal(row.status, 1, row.stdout);
  assert.match(row.stderr, /row 1: architecture is a CTO kind: it needs a CTO sign-off/);
});

test("AC-2390-4: WHEN a PM signs an AI pick THEN only a pipeline kind passes; the owner's own decision may be signed by either", () => {
  assert.equal(fileProblem(decision("5-1", { kind: "pipeline", signOff: "PM coord-a" })), null);
  assert.match(fileProblem(decision("5-1", { signOff: "PM coord-a" })), /names a Kind the PM owns \(pipeline\)/);
  assert.match(fileProblem(decision("5-1", { kind: "flavour", signOff: "CTO c" })), /Kind "flavour" isn't a kind in who-decides\.md/);
  assert.equal(fileProblem(decision("5-1", { kind: "architecture", originator: "person (the owner, #2390)", signOff: "PM coord-a" })), null);
  assert.match(fileProblem(decision("5-1", { kind: "design", originator: "person (the quote). AI pick, not reviewed (the rest)", signOff: "PM coord-a" })), /needs a CTO sign-off/);
});

test("AC-2390-5: WHEN on Full an architecture default has no answer THEN it goes ahead with its label, while a go-live and a data restore each stop for the owner", () => {
  assert.deepEqual(route("architecture", { full: true }), { who: "CTO", goes: true, label: "AI pick, not reviewed", fyi: true, next: "The CTO's reversible default goes ahead, with an FYI." });
  for (const kind of ["go-live", "data-restore"]) {
    const r = route(kind, { full: true });
    assert.equal(r.goes, false, kind);
    assert.equal(r.who, "owner", kind);
    const cli = spawnSync(process.execPath, [WHO_SCRIPT, "route", kind, "--full"], { encoding: "utf8", env: safeEnv() });
    assert.equal(cli.status, 1, kind);
    assert.match(cli.stdout, /owner\. Stop: ask the owner the smallest question that decides it\./);
  }
  const cli = spawnSync(process.execPath, [WHO_SCRIPT, "route", "architecture", "--full"], { encoding: "utf8", env: safeEnv() });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /Record it as "AI pick, not reviewed"\./);
  assert.equal(fileProblem(decision("5-1", { kind: "architecture", signOff: "CTO cto-onrails-1" })), null, "the labelled default is recorded and passes");
  for (const kind of ["go-live", "data-restore"]) {
    assert.match(fileProblem(decision("5-1", { kind, signOff: "CTO cto-onrails-1" })), new RegExp(`${kind} is the owner's to decide`), kind);
    assert.equal(fileProblem(decision("5-1", { kind, originator: "person (the owner's go, #2390)", signOff: "PM coord-a" })), null, kind);
  }
});

test("AC-2390-6: WHEN the table is read THEN scripts own structural facts, the CTO technical choices and the owner the commitments", () => {
  const kinds = readTable();
  const by = (who) => [...kinds].filter(([, w]) => w === who).map(([k]) => k);
  assert.deepEqual(by("script"), ["dependency-graph", "coverage", "gate-result"]);
  assert.deepEqual(by("PM"), ["pipeline"]);
  assert.deepEqual(by("CTO"), ["architecture", "scope", "design", "security", "technology"]);
  assert.deepEqual(by("owner"), ["scope-promise", "customer-date", "go-live", "data-restore", "residual-risk", "publication", "money", "credentials", "delete"]);
  assert.throws(() => readTable("no table here"), /no rows of kinds/);
});
