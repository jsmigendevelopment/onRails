// #1465: both arms of a scenario run at once and append to one calls.jsonl, so the fake can read the other arm's
// line half-written. It still counts this arm's earlier complete runs and picks its plan by that count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanSetup, skipWin } from "./harness.mjs";

const FIRST = { steps: [{ text: "first plan" }] };
const SECOND = { steps: [{ text: "second plan" }] };
const OTHER = { steps: [{ text: "the other arm's plan" }] };

test("AC-1465-1: WHEN calls.jsonl ends in a half-written line from the other arm THEN the fake picks this arm's run by its earlier complete runs and prints a result", { skip: skipWin }, (t) => {
  const { root } = cleanSetup(t, { alpha: { with: [FIRST, SECOND], without: OTHER } });
  // The runner's layout: evals-<scenario>-XXXXXX/<arm>/repo, and the "with" arm's repo holds .onrails.json. Inside
  // setup()'s folder, so it goes when the test ends (#142).
  const repo = join(root, "evals-alpha-Ab12Cd", "with", "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, ".onrails.json"), "{}");
  const line = (arm) => JSON.stringify({ scenario: "alpha", arm, argv: [], prompt: "p", env: { names: [] } }) + "\n";
  writeFileSync(join(root, "bin", "calls.jsonl"), line("with") + line("without") + '{"scenario":"alpha","arm":"witho');

  const r = spawnSync(process.execPath, [join(root, "bin", "claude"), "-p", "--model", "fake-model", "--output-format", "stream-json"],
    { cwd: repo, input: "the prompt", encoding: "utf8", timeout: 30_000 });
  const events = r.stdout.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  const result = events.find((e) => e.type === "result");
  assert.ok(result, `no result event; exit ${r.status}\n${r.stderr}`);
  assert.equal(result.result, "second plan");
  assert.equal(r.status, 0, r.stderr);
});
