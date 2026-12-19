// Tests for #2561: AGENTS.md keeps the check contract as a compact command list. The seven names, their order, the stages
// `check` runs and the check:related fallback must survive the shortening, and a reordered or dropped stage must be caught.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");

const NAMES = ["check", "check:related", "lint", "typecheck", "test", "test:e2e", "build"];
const STAGES = ["lint", "typecheck", "test", "build"];

/** The contract section of an AGENTS.md, as [{ name, runs }] in the order it lists them. */
function parseContract(agents) {
  const start = agents.indexOf("## The check contract");
  assert.ok(start >= 0, "AGENTS.md has a check contract section");
  const end = agents.indexOf("\n## ", start + 1);
  const body = agents.slice(start, end < 0 ? undefined : end);
  return [...body.matchAll(/^- `([^`]+)`(?::\s*(.*))?$/gm)].map((m) => ({ name: m[1], runs: m[2] ?? "" }));
}

/** What a builder runs for a kit with these package.json scripts: check:related where it exists, else check and its stages. */
function resolve(contract, scripts) {
  const row = (name) => contract.find((r) => r.name === name);
  if (scripts["check:related"] && row("check:related")) return { command: "check:related", stages: null };
  const fallback = row("check:related")?.runs.match(/Without it, the builder runs `([^`]+)`/)?.[1] ?? "check";
  const runs = row(fallback)?.runs ?? "";
  const listed = runs.match(/^(.+?), in order$/)?.[1];
  const stages = listed ? listed.split(/, | and /).map((s) => s.trim()) : [];
  return { command: fallback, stages };
}

/** Every way a contract differs from the seven names, the fallback and the stage order. Empty means it holds. */
function problems(agents) {
  const contract = parseContract(agents);
  const out = [];
  const names = contract.map((r) => r.name);
  if (names.join() !== NAMES.join()) out.push(`names: [${names.join(", ")}]`);
  const { command, stages } = resolve(contract, { lint: "x", typecheck: "x", test: "x", build: "x", check: "x" });
  if (command !== "check") out.push(`fallback selects ${command}`);
  if ((stages ?? []).join() !== STAGES.join()) out.push(`check stages: [${(stages ?? []).join(", ")}]`);
  if (!/^optional\b/.test(contract.find((r) => r.name === "check:related")?.runs ?? "")) out.push("check:related is not optional");
  return out;
}

test("AC-2561-1: WHEN a kit with no check:related command resolves the shortened contract THEN it still selects check in lint, typecheck, test and build order", () => {
  for (const path of ["AGENTS.md", "plugin/cli/kit/files/core/AGENTS.md"]) {
    const agents = read(path);
    assert.deepEqual(problems(agents), [], path);
    const contract = parseContract(agents);
    assert.deepEqual(resolve(contract, { check: "x", lint: "x", typecheck: "x", test: "x", "test:e2e": "x", build: "x" }), { command: "check", stages: STAGES }, path);
    assert.equal(resolve(contract, { check: "x", "check:related": "x" }).command, "check:related", `${path}: a kit with check:related runs it`);
  }
  assert.equal(read("plugin/cli/kit/files/core/AGENTS.md"), read("AGENTS.md"), "the kit's AGENTS.md matches the repo's");
});

test("AC-2561-1: WHEN a stage is reordered or dropped, or a command or the fallback goes missing THEN the check reports it", () => {
  const agents = read("AGENTS.md");
  const checkRow = "- `check`: lint, typecheck, test and build, in order";
  assert.ok(agents.includes(checkRow), "the check row is in AGENTS.md");
  const broken = {
    "reordered stage": agents.replace(checkRow, "- `check`: typecheck, lint, test and build, in order"),
    "dropped stage": agents.replace(checkRow, "- `check`: lint, typecheck and test, in order"),
    "dropped command": agents.replace(/^- `typecheck`.*\n/m, ""),
    "reordered commands": agents.replace(/^(- `lint`.*)\n(- `typecheck`.*)$/m, "$2\n$1"),
    "lost fallback": agents.replace("Without it, the builder runs `check`", "Without it, the builder runs `test`"),
  };
  for (const [what, text] of Object.entries(broken)) {
    assert.notEqual(text, agents, `${what}: the mutation applied`);
    assert.ok(problems(text).length > 0, `${what} is reported`);
  }
});

test("AC-2561-1: WHEN test:e2e is looked up THEN the build testing reference keeps its platform meanings", () => {
  const meaning = "a real browser for web, a simulator or device for mobile, the built app for desktop";
  for (const root of [".agents", ".claude"]) {
    for (const prefix of ["", "plugin/cli/kit/files/core/"]) {
      const path = `${prefix}${root}/skills/build/references/testing.md`;
      assert.match(read(path), new RegExp(`\\*\\*\`test:e2e\`\\*\\*.*${meaning}`), path);
    }
  }
  assert.match(read("AGENTS.md"), /^- `test:e2e`: .*`build`'s `references\/testing\.md`/m, "AGENTS.md points test:e2e at the reference");
});
