// #3975 slice 2: scripts/lean/trigger-hosts-by-skill.mjs reuses trigger-hosts.mjs's reader and totals and breaks the
// scored host pairs down by first skill choice, naming which host chose which skill when the two disagree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { hostPairs } from "../../scripts/lean/trigger-hosts.mjs";
import { hostPairsBySkill } from "../../scripts/lean/trigger-hosts-by-skill.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/trigger-hosts-by-skill.mjs", import.meta.url));
const TOTALS = fileURLToPath(new URL("../../scripts/lean/trigger-hosts.mjs", import.meta.url));
const NAMES = ["build", "coordinate", "qa"];
const SECRET_PROMPT = "synthetic prompt text that must never be printed";
const KIT = "kit-rev-a1";

/** Synthetic sample for AC-1220202-2: two paired prompts at one revision both choose build on claude; on codex one
 * chooses build and the other coordinate. */
const CLAUDE = [
  { id: "p1", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "p2", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
];
const CODEX = [
  { id: "p1", kit: KIT, chosen: "build", prompt: SECRET_PROMPT },
  { id: "p2", kit: KIT, chosen: "coordinate", prompt: SECRET_PROMPT },
];

function skillsDir() {
  const dir = tmp("onrails-hosts-by-skill-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

function resultsFile(content) {
  const file = join(tmp("onrails-hosts-by-skill-in-"), "results.json");
  writeFileSync(file, content);
  return file;
}

const runScript = (script, args) => spawnSync(process.execPath, [script, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });
const run = (args) => runScript(SCRIPT, args);
const files = (a, b) => [`claude=${resultsFile(JSON.stringify(a))}`, `codex=${resultsFile(JSON.stringify(b))}`];

test("AC-1220202-2: build shows one agreement and one disagreement with coordinate chosen on the second host", () => {
  const args = files(CLAUDE, CODEX);
  const before = args.map((a) => readFileSync(a.split("=")[1], "utf8"));
  const res = run(args);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| Skill \| Agreements \| Chosen on claude only \| codex chose instead \| Chosen on codex only \| claude chose instead \|$/m);
  assert.match(res.stdout, /^\| build \| 1 \| 1 \| coordinate 1 \| 0 \| - \|$/m);
  assert.match(res.stdout, /^\| coordinate \| 0 \| 0 \| - \| 1 \| build 1 \|$/m);
  assert.doesNotMatch(res.stdout, /^\| qa \|/m);
  assert.doesNotMatch(res.stdout, /synthetic prompt|\bp\d\b|kit-rev/);
  assert.deepEqual(args.map((a) => readFileSync(a.split("=")[1], "utf8")), before, "input files are read-only");
  assert.deepEqual(hostPairsBySkill(CLAUDE, CODEX, NAMES).skills, [
    { skill: "build", agree: 1, firstOnly: 1, toSecond: { coordinate: 1 }, secondOnly: 0, fromFirst: {} },
    { skill: "coordinate", agree: 0, firstOnly: 0, toSecond: {}, secondOnly: 1, fromFirst: { build: 1 } },
  ]);
});

test("the totals are trigger-hosts.mjs's own report, printed first and unchanged", () => {
  const args = files(CLAUDE, CODEX);
  const totals = runScript(TOTALS, args);
  const res = run(args);
  assert.equal(totals.status, 0, totals.stderr);
  assert.ok(res.stdout.startsWith(totals.stdout.trimEnd()), "by-skill output starts with the totals report");
  assert.deepEqual(hostPairsBySkill(CLAUDE, CODEX, NAMES).totals, hostPairs(CLAUDE, CODEX, NAMES));
});

test("swapping the hosts swaps the sides, so the report keeps which host chose which skill", () => {
  const r = hostPairsBySkill(CODEX, CLAUDE, NAMES);
  assert.deepEqual(r.skills, [
    { skill: "build", agree: 1, firstOnly: 0, toSecond: {}, secondOnly: 1, fromFirst: { coordinate: 1 } },
    { skill: "coordinate", agree: 0, firstOnly: 1, toSecond: { build: 1 }, secondOnly: 0, fromFirst: {} },
  ]);
});

test("unavailable, unpaired and unknown-name cases stay in the totals, outside every row", () => {
  const claude = [
    ...CLAUDE,
    { id: "u", kit: KIT, chosen: "qa" },
    { id: "n", kit: KIT, chosen: "made-up-skill" },
    { id: "solo", kit: KIT, chosen: "qa" },
    { kit: KIT, chosen: "qa" },
  ];
  const codex = [...CODEX, { id: "u", kit: KIT, chosen: null }, { id: "n", kit: KIT, chosen: "qa" }];
  const r = hostPairsBySkill(claude, codex, NAMES);
  assert.equal(r.totals.unavailable, 2);
  assert.equal(r.totals.unpaired, 1);
  assert.equal(r.totals.unknown, 1);
  assert.equal(r.skills.reduce((n, s) => n + s.agree + s.firstOnly, 0), r.totals.agree + r.totals.disagree);
  assert.equal(r.skills.find((s) => s.skill === "qa"), undefined);
  const res = run(["--json", ...files(claude, codex)]);
  assert.equal(res.status, 0, res.stderr);
  const j = JSON.parse(res.stdout);
  assert.deepEqual(j.hosts, ["claude", "codex"]);
  assert.equal(j.totals.unavailable, 2);
  assert.doesNotMatch(res.stdout, /made-up-skill|synthetic prompt|"solo"|kit-rev/);
});

test("no scored pairs prints the totals and says so", () => {
  const res = run(files([{ id: "a", kit: KIT, chosen: "build" }], [{ id: "a", kit: KIT }]));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Unavailable \(no observed first choice, sample ID or kit revision\): 1$/m);
  assert.match(res.stdout, /^No scored pairs\.$/m);
});

test("usage and input errors exit 2 without printing input text", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--bogus", "x", "y"]).status, 2);
  assert.equal(run([`codex=${resultsFile("[]")}`, `codex=${resultsFile("[]")}`]).status, 2);
  const dup = { id: "a", kit: KIT, chosen: "build" };
  assert.equal(run(files([dup, dup], [dup])).status, 2);
  const missing = run([join(tmp("onrails-hosts-by-skill-none-"), "nope.json"), resultsFile("[]")]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.stderr, /nope/);
});
