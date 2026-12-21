// #2437: the project brain's private index, refreshed deterministically on every merge with no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, logger, put, safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { brain } from "../src/brain.mjs";
import { buildIndex, decisionChoices, refresh } from "../src/brain-index.mjs";
import { treeReader } from "../src/brain-read.mjs";
import { replacements } from "../src/brain-topics.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(CLI, "..");
const decisionText = (id) => readFileSync(join(KIT, "docs", "decisions", `${id}.md`), "utf8");

/** A repo whose first commit holds `before` and second commit adds `after` (path → text). Returns its folder. */
function history(before, after) {
  const dir = tmp("onrails-brain-");
  git(dir, "init", "-q");
  for (const [path, text] of Object.entries(before)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "before");
  for (const [path, text] of Object.entries(after)) put(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "after");
  return dir;
}

function run(argv) {
  const out = logger(), err = logger();
  const code = brain(argv, out, err);
  return { code, out: out.text(), err: err.text() };
}

const MAP = "# Map\n\n## Usage records\n\nRun records carry no usage readings (decision 1098-1).\n\n## Builds\n\nBuilds run in the session.\n";

test("AC-2437-1: replaying merge b66328e4 keeps 1098-1's active part, applies 2079-1 and names the changed rule in one run", () => {
  const dir = history(
    { "docs/decisions/1098-1.md": decisionText("1098-1"), "docs/decisions/129-1.md": decisionText("129-1"), "docs/cto/map.md": MAP },
    { "docs/decisions/2079-1.md": decisionText("2079-1") },
  );
  const { code, out } = run(["index", dir, "--rev", "HEAD", "--against", "HEAD~1", "--dry-run", "--json"]);
  assert.equal(code, 0);
  const report = JSON.parse(out);
  assert.deepEqual(report.added, ["decision:2079-1"]);
  assert.deepEqual(report.changed, [], "1098-1's file did not change, yet the new decision reconciles it");
  assert.ok(report.restatus.includes("decision:1098-1"));
  const r = report.reconcile.find((c) => c.replaces === "1098-1");
  assert.equal(r.decision, "2079-1");
  assert.equal(r.scope, "partial");
  assert.equal(r.part, "recording");
  assert.match(r.kept, /no-stopping/);
  assert.equal(r.status, "active-in-part");
  assert.match(r.rule, /^onRails never stops/);
  assert.deepEqual(report.stale, ["map:usage-records"], "only the claim that cites 1098-1 goes stale");
  assert.equal(existsSync(join(dir, ".onrails")), false, "--dry-run writes nothing");

  const index = buildIndex(treeReader(dir));
  assert.equal(index.topics["decision:1098-1"].status, "active-in-part");
  assert.deepEqual(index.topics["decision:1098-1"].replaced_parts.map((p) => p.by), ["2079-1"]);
  assert.equal(index.topics["decision:2079-1"].status, "active");
});

test("AC-2437-1: the same replay over the kit's own merge b66328e4, when this checkout has it", (t) => {
  try { execFileSync("git", ["-C", KIT, "cat-file", "-e", "b66328e4^{commit}"], { stdio: "ignore" }); } catch { return t.skip("b66328e4 is not in this checkout's history"); }
  const { code, out } = run(["index", KIT, "--rev", "b66328e4", "--against", "b66328e4^1", "--dry-run", "--json"]);
  assert.equal(code, 0);
  const r = JSON.parse(out).reconcile.find((c) => c.replaces === "1098-1");
  assert.equal(r.decision, "2079-1");
  assert.equal(r.status, "active-in-part");
  assert.match(r.rule, /^onRails never stops/);
});

const contracts = (signature) => JSON.stringify({ contracts: [
  { id: "api-v1", signature, consumers: ["map:api", "src/client.ts"] },
  { id: "events", signature: "track(name, props)", consumers: ["src/track.ts"] },
] }, null, 2);

test("AC-2437-2: a changed contract marks its consumers stale until each consumer itself changes", () => {
  const dir = tmp("onrails-brain-");
  git(dir, "init", "-q");
  put(dir, "docs/cto/contracts.json", contracts("GET /v1/items -> Item[]"));
  put(dir, "docs/cto/map.md", "# Map\n\n## API\n\nThe client reads items through contract:api-v1.\n");
  put(dir, "src/client.ts", "export const items = () => fetch('/v1/items');\n");
  put(dir, "src/track.ts", "export const track = () => {};\n");
  assert.equal(run(["index", dir]).code, 0);
  assert.equal(readFileSync(join(dir, ".onrails", ".gitignore"), "utf8"), "*\n", "the index folder ignores itself");

  put(dir, "docs/cto/contracts.json", contracts("GET /v1/items -> Page<Item>"));
  const second = run(["index", dir, "--json"]);
  const report = JSON.parse(second.out);
  assert.deepEqual(report.changed, ["contract:api-v1"]);
  assert.deepEqual(report.stale, ["file:src/client.ts", "map:api"]);
  const saved = JSON.parse(readFileSync(join(dir, ".onrails", "brain", "index.json"), "utf8"));
  assert.deepEqual(saved.stale["map:api"].because, ["contract:api-v1"]);
  assert.equal(saved.topics["file:src/track.ts"].freshness, "fresh", "an unchanged contract's consumer stays fresh");

  put(dir, "src/client.ts", "export const items = () => fetch('/v1/items?page=1');\n");
  const third = JSON.parse(run(["index", dir, "--json"]).out);
  assert.deepEqual(third.stale, ["map:api"], "the updated consumer is fresh again; the untouched claim stays stale");
});

test("AC-2437-3: a healthy run makes zero model calls", () => {
  const dir = history({ "docs/decisions/1-1.md": "# Decision 1-1\n\n- **Decision:** One rule.\n" }, { "docs/decisions/2-1.md": "# Decision 2-1\n\n- **Decision:** Replaces decision 1-1.\n" });
  const bin = tmp("onrails-brain-bin-");
  const mark = join(tmp("onrails-brain-mark-"), "called");
  for (const name of ["claude", "codex"]) fake(bin, name, `#!/bin/sh\necho ${name} >> "${mark}"\n`);
  const out = execFileSync(process.execPath, [join(CLI, "bin", "cli.mjs"), "brain", "index", dir, "--json"], {
    encoding: "utf8", env: safeEnv({}, { bins: [bin, dirname(execFileSync("which", ["git"], { encoding: "utf8" }).trim())] }),
  });
  assert.equal(JSON.parse(out).model_calls, 0);
  assert.equal(existsSync(mark), false, "no model CLI was started");
  for (const file of ["brain.mjs", "brain-index.mjs", "brain-read.mjs", "brain-topics.mjs"]) {
    const source = readFileSync(join(CLI, "src", file), "utf8");
    assert.doesNotMatch(source, /\bfetch\(|node:https?|node:net|spawn\(/, `${file} reaches no network and starts no agent`);
    for (const call of source.matchAll(/execFileSync\(\s*("[^"]*"|\w+)/g)) assert.equal(call[1], '"git"', `${file} runs only git`);
  }
});

test("missing catalogue entries are unavailable, never absent, and the index is the same bytes every run", () => {
  const dir = history({ "docs/decisions/1-1.md": "# Decision 1-1\n\n- **Decision:** One rule.\n" }, {});
  const first = run(["index", dir]);
  assert.match(first.out, /– map: unavailable \(docs\/cto\/map\.md not found\)/);
  const file = join(dir, ".onrails", "brain", "index.json");
  const bytes = readFileSync(file, "utf8");
  const index = JSON.parse(bytes);
  for (const id of ["map", "contracts", "traps", "digest"]) assert.equal(index.sources[id].status, "unavailable");
  assert.equal(index.sources.decisions.status, "available");
  assert.doesNotMatch(bytes, /absent/);
  assert.equal(index.topics["decision:1-1"].revision, git(dir, "rev-parse", "HEAD~1").trim());
  const again = refresh(index, buildIndex(treeReader(dir)));
  assert.deepEqual(again.last_run.added, []);
  run(["index", dir]);
  const rerun = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual({ ...rerun, last_run: null }, { ...index, last_run: null }, "no clock or path changes the index");
});

test("a moved topic is reported as moved, and claims citing its old id go stale", () => {
  const dir = tmp("onrails-brain-");
  git(dir, "init", "-q");
  const text = "# Decision 7-1\n\n- **Decision:** Keep it small.\n";
  put(dir, "docs/decisions/7-1.md", text);
  put(dir, "docs/cto/traps.md", "# Traps\n\n## Size\n\nSee decision 7-1.\n");
  run(["index", dir]);
  git(dir, "add", "-A");
  git(dir, "mv", "docs/decisions/7-1.md", "docs/decisions/7-2.md");
  const report = JSON.parse(run(["index", dir, "--json"]).out);
  assert.deepEqual(report.moved, [{ from: "decision:7-1", to: "decision:7-2", path: "docs/decisions/7-2.md" }]);
  assert.deepEqual(report.stale, ["trap:size"]);
});

test("replacements: whole, in part, and the part that stays", () => {
  assert.deepEqual(replacements("Replaces decision 12.").map((r) => [r.id, r.scope, r.part]), [["12", "full", null]]);
  const [r] = replacements("Replaces decision 5-1 in its naming part only: its tone part stays as it is.");
  assert.deepEqual([r.id, r.scope, r.part, r.kept], ["5-1", "partial", "naming", "tone"]);
  assert.deepEqual(replacements("a later one that replaces it"), []);
});

test("brain index refuses to write through a link or into a tracked folder", () => {
  const dir = tmp("onrails-brain-");
  git(dir, "init", "-q");
  put(dir, ".onrails/brain/index.json", "{}\n");
  git(dir, "add", "-f", ".onrails/brain/index.json");
  const r = run(["index", dir]);
  assert.equal(r.code, 1);
  assert.match(r.err, /git tracks files in \.onrails\/brain/);
  const linked = tmp("onrails-brain-");
  git(linked, "init", "-q");
  symlinkSync(tmp("onrails-brain-elsewhere-"), join(linked, ".onrails"));
  assert.match(run(["index", linked]).err, /\.onrails is a link/);
  assert.equal(run(["index", dir, "--bogus"]).code, 1);
  assert.equal(run(["index", dir, "--rev"]).code, 1);
});

test("#3634: decisionChoices reads the frozen table and the files under their native aliases, and leaves the index alone", () => {
  const dir = history({
    "docs/decisions.md": "# Decisions\n\nThe marker after the last row (`<!-- decisions-table-end -->`) ends the file.\n\n| # | Date | Decision | Options considered | Why | Originator |\n|---|---|---|---|---|---|\n"
      + "| 1 | 2026-11-25 | Decisions live here. | a; b | why | person |\n"
      + "| 2 | 2026-11-25 | Preflight has no dependencies. Replaces decision 1. | a | why | AI pick, not reviewed · Signed off: PM loop |\n"
      + "<!-- decisions-table-end -->\n| 3 | after the marker | ignored | x | y | person |\n",
    "docs/decisions/165-1.md": "# Decision 165-1\n\n- **Decision:** Builds run in the session.\n- **Signed off:** CTO gate\n",
  }, {});
  const reader = treeReader(dir);
  const choices = decisionChoices(reader);
  assert.deepEqual(choices.map((c) => [c.alias, c.locator, c.owner]), [
    ["decision 1", "docs/decisions.md#1", "person"],
    ["decision 2", "docs/decisions.md#2", "PM loop"],
    ["decision 165-1", "docs/decisions/165-1.md", "CTO gate"],
  ]);
  assert.deepEqual(choices[1].replaces.map((r) => [r.id, r.scope]), [["1", "full"]]);
  assert.deepEqual(Object.keys(buildIndex(reader).topics), ["decision:165-1"], "table rows stay out of the index's topics");
});
