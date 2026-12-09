// #521: every count the README states about the kit is read from the tree and compared. The README said 17 evals
// while the tree held 33 scenarios (20 by default, 13 opt-in); this test fails when any stated count drifts.
// The eval numbers come from `evals/run.mjs --dry-run`, the runner's own selection, not from a second reading of the
// scenario folders. cli/README.md is made from README.md, and it is checked on its own as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { ENTRY_SKILLS } from "../src/global.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8");
const dirs = (path) => readdirSync(join(REPO, path), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const section = (text, title) => text.split(`## ${title}`)[1].split("\n## ")[0];
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** The eval numbers as the runner counts them: its dry run prints the default runs (two arms each) and the opt-in names.
 * The runner refuses more than 40 runs (20 scenarios) by default, so a 21st default scenario fails here with its message. */
function evalCounts() {
  const run = spawnSync(process.execPath, [join(REPO, "evals", "run.mjs"), "--dry-run"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(run.status, 0, `node evals/run.mjs --dry-run failed: ${run.stderr}`);
  const runs = Number(run.stdout.match(/^Dry run: (\d+) run\(s\)/m)?.[1]);
  const optIn = run.stdout.match(/^Opt-in, not in this run: (.+)\. Name them with --scenario\.$/m)?.[1].split(", ") ?? [];
  assert.ok(runs > 0, "the dry run printed no run count");
  return { byDefault: runs / 2, optIn: optIn.length, total: runs / 2 + optIn.length, folders: dirs("evals/scenarios").length };
}

/** What the tree holds, for every count the README states. */
function treeCounts() {
  const agents = read("AGENTS.md");
  const skills = dirs(".agents/skills").filter((n) => existsSync(join(REPO, ".agents/skills", n, "SKILL.md")));
  const entry = dirs("plugin/skills");
  // #813: the entry skills are the plugin's skill folders except `update`, which the README names apart ("the four entry skills, `update` and ...").
  const entryNames = entry.filter((n) => n !== "update").sort();
  const packs = dirs("stacks").filter((n) => !n.endsWith("-addons"));
  const stubs = packs.filter((n) => existsSync(join(REPO, "stacks", n, "PACK.md")) && /^# Stub pack/.test(read(`stacks/${n}/PACK.md`)));
  const contract = section(agents, "The check contract").split("\n").filter((l) => /^\| `/.test(l));
  return {
    evals: evalCounts(),
    skills,
    entry: entry.length,
    entryNames,
    rules: section(agents, "Standing rules").match(/^\d+\. /gm).length,
    alwaysStop: section(agents, "Always stop and ask the person before").match(/^- /gm).length,
    providers: readdirSync(join(REPO, ".agents/skills/secrets/providers")).filter((f) => f.endsWith(".md")).length,
    packs: packs.length,
    stubs: stubs.length,
    addons: dirs("stacks/tanstack-start-addons").filter((n) => existsSync(join(REPO, "stacks/tanstack-start-addons", n, "ADDON.md"))).length,
    principles: read("guide/principles.md").match(/^## \d+\. /gm).length,
    commands: contract.length,
  };
}

/** Every match of `re` in `text` as its captured numbers, one entry per place the README says it. */
const found = (text, re) => [...text.matchAll(re)].map((m) => m.slice(1).map((v) => WORDS[v] ?? Number(v)));

/** The README's own statements, as [what, regex, expected values from the tree]. A regex captures the stated numbers in order. */
function statements(t) {
  const other = t.skills.length - t.entry;
  return [
    ["standing rules in the AGENTS.md row", /\| (\d+) standing rules, the code rules/g, [t.rules]],
    ["the counts summary line", /includes (\d+) standing rules, (\d+) skills, (\d+) eval scenarios and (\d+) always-stop actions/g, [t.rules, t.skills.length, t.evals.total, t.alwaysStop]],
    ["skills you can run yourself", /the other (\d+) skills yourself/g, [other]],
    ["evals folder summary", /contains (\d+) scenarios\. The runner schedules (\d+) by default and lists (\d+) opt-in scenarios/g, [t.evals.total, t.evals.byDefault, t.evals.optIn]],
    ["provider guides", /comes with (\d+) \[provider guides\]/g, [t.providers]],
    ["stack packs", /There are (\d+) packs: (\d+) ready, (\d+) stubs/g, [t.packs, t.packs - t.stubs, t.stubs]],
    ["add-ons", /has (\d+) optional \*\*add-ons\*\*/g, [t.addons]],
    ["principles", /The (\d+) ideas behind the kit/g, [t.principles]],
    ["skills in the folder tree", /the (\d+) skills, master copy/g, [t.skills.length]],
    ["packs and add-ons in the folder tree", /← (\d+) stack packs and (\d+) add-ons/g, [t.packs, t.addons]],
  ];
}

/** The skills table: each row's number and the names it lists must agree with each other and with the skill folders. */
function skillTableProblems(text, t) {
  const rows = [...text.matchAll(/^\| \*\*[^*|]+\*\*[^|(]*\((\d+)\) \| (.+) \|$/gm)].map((m) => ({ said: Number(m[1]), names: [...m[2].matchAll(/`([^`]+)`/g)].map((n) => n[1]) }));
  if (rows.length === 0) return ["the skills table (rows like `| **You type** (5) | ...`) is not in the README"];
  const problems = rows.filter((r) => r.said !== r.names.length).map((r) => `a skills table row says ${r.said} and lists ${r.names.length}: ${r.names.join(", ")}`);
  const listed = rows.flatMap((r) => r.names).sort();
  const want = [...t.skills].sort();
  if (listed.join() !== want.join()) problems.push(`the skills table lists [${listed.join(", ")}] but the skill folders are [${want.join(", ")}]`);
  return problems;
}

/** The check contract sentence: the number word, the commands it names and the contract table in AGENTS.md must agree. */
function contractProblems(text, t) {
  const m = text.match(/the same (\w+) commands, whatever the stack: ((?:`[^`]+`(?:, )?)+)\./);
  if (!m) return ["the README no longer states the check contract (\"the same N commands, whatever the stack: `a`, `b`.\"): update this test with the new wording"];
  const said = WORDS[m[1]] ?? Number(m[1]);
  const named = m[2].match(/`[^`]+`/g).length;
  return [said !== named && `check contract: the README says ${m[1]} commands but names ${named}`, said !== t.commands && `check contract: the README says ${m[1]} commands but AGENTS.md has ${t.commands}`].filter(Boolean);
}

/** #813: the quick-start heading ("The four commands"), its table rows and every "the four entry skills" sentence must name
 * the entry skills the plugin ships, apart from `update`. A statement the README stops making is reported, not skipped. */
function entryProblems(text, t) {
  const want = t.entryNames;
  const say = (v) => WORDS[v] ?? Number(v);
  const problems = [];
  const heading = [...text.matchAll(/^## [^\n]*?The (\w+) commands$/gm)];
  if (heading.length === 0) problems.push('the README no longer states the quick-start heading ("## The four commands"): update this test with the new wording');
  for (const [, n] of heading) if (say(n) !== want.length) problems.push(`the quick-start heading says ${n} commands but the plugin has ${want.length} entry skills (${want.join(", ")})`);
  const rows = [...text.matchAll(/^\| \[`\/(\w+)`\]\([^)]*\) · `\$(\w+)` \|/gm)];
  if (rows.length === 0) problems.push("the README no longer lists the commands as quick-start rows (`| [`/idea`](...) · `$idea` | ...`): update this test with the new wording");
  const typed = rows.map((r) => r[1]).sort();
  if (rows.length > 0 && typed.join() !== want.join()) problems.push(`the quick-start table lists [${typed.join(", ")}] but the entry skills are [${want.join(", ")}]`);
  for (const [, slash, dollar] of rows) if (slash !== dollar) problems.push(`a quick-start row types /${slash} for Claude Code but $${dollar} for Codex`);
  const tree = [...text.matchAll(/the (\w+) entry skills, `update` and a copy/g)];
  if (tree.length === 0) problems.push('the README no longer states the plugin line in the folder tree ("the four entry skills, `update` and a copy ..."): update this test with the new wording');
  for (const [, n] of tree) if (say(n) !== want.length) problems.push(`the plugin line says ${n} entry skills but the plugin has ${want.length} (${want.join(", ")})`);
  const named = [...text.matchAll(/the (\w+) entry skills \(((?:`\w+`(?:, )?)+)\)/g)];
  if (text.includes("`npx onrails init --global`") && named.length === 0) problems.push('the init --global row no longer states "the four entry skills (`idea`, ...)": update this test with the new wording');
  for (const [, n, list] of named) {
    const names = [...list.matchAll(/`(\w+)`/g)].map((m) => m[1]);
    if (say(n) !== names.length) problems.push(`the init --global row says ${n} entry skills but names ${names.length}`);
    if ([...names].sort().join() !== want.join()) problems.push(`the init --global row names [${names.join(", ")}] but the entry skills are [${want.join(", ")}]`);
  }
  return problems;
}

/** The problems with the README `text` against the tree `t`, as messages; empty when every stated count is right. */
export function drift(text, t) {
  const problems = [];
  for (const [what, re, want] of statements(t)) {
    const all = found(text, re);
    if (all.length === 0) problems.push(`the README no longer states ${what}: update this test with the new wording`);
    for (const got of all) if (got.join() !== want.join()) problems.push(`${what}: the README says ${got.join(", ")} but the tree has ${want.join(", ")}`);
  }
  return [...problems, ...contractProblems(text, t), ...skillTableProblems(text, t), ...entryProblems(text, t)];
}

let counted;
const tree = () => (counted ??= treeCounts());

test("AC-521-1: every count in README.md matches the tree", () => {
  assert.deepEqual(drift(read("README.md"), tree()), []);
});

test("AC-521-2: every count in cli/README.md (the npm page) matches the tree too", () => {
  assert.deepEqual(drift(read("cli/README.md"), tree()), []);
});

test("AC-521-3: the eval counts are the runner's own: default plus opt-in is every scenario folder, and the README states them", () => {
  const { byDefault, optIn, total, folders } = tree().evals;
  assert.equal(total, folders, "the dry run schedules or lists every scenario folder");
  assert.equal(byDefault + optIn, total);
  assert.ok(byDefault > 0 && optIn > 0);
  assert.match(read("README.md"), new RegExp(`contains ${total} scenarios\\. The runner schedules ${byDefault} by default and lists ${optIn} opt-in scenarios`));
});

test("AC-521-4: a README count that drifts from the tree is reported, whichever count it is", () => {
  const good = read("README.md");
  assert.deepEqual(drift(good, tree()), []);
  const one = (before, after) => {
    assert.ok(good.includes(before), `README.md has no "${before}"`);
    return drift(good.replace(before, after), tree());
  };
  const { evals: e, skills, rules, alwaysStop, providers, packs, stubs, addons, principles } = tree();
  assert.match(one(`contains ${e.total} scenarios`, `contains ${e.total - 1} scenarios`).join("\n"), /evals folder summary/);
  assert.match(one(`schedules ${e.byDefault} by default`, `schedules ${e.byDefault + 1} by default`).join("\n"), /evals folder summary/);
  assert.match(one(`lists ${e.optIn} opt-in`, `lists ${e.optIn + 1} opt-in`).join("\n"), /evals folder summary/);
  assert.match(one(`includes ${rules} standing rules, ${skills.length} skills`, `includes ${rules} standing rules, ${skills.length + 1} skills`).join("\n"), /summary/);
  assert.match(one(`${e.total} eval scenarios and ${alwaysStop} always-stop`, `${e.total + 1} eval scenarios and ${alwaysStop} always-stop`).join("\n"), /summary/);
  assert.match(one(`${rules} standing rules, the code rules`, `${rules - 1} standing rules, the code rules`).join("\n"), /AGENTS\.md row/);
  assert.match(one(`${alwaysStop} always-stop`, `${alwaysStop + 1} always-stop`).join("\n"), /summary/);
  assert.match(one(`comes with ${providers} [provider`, `comes with ${providers + 1} [provider`).join("\n"), /provider guides/);
  assert.match(one(`There are ${packs} packs: ${packs - stubs} ready, ${stubs} stubs`, `There are ${packs} packs: ${packs - stubs + 1} ready, ${stubs - 1} stubs`).join("\n"), /stack packs/);
  assert.match(one(`has ${addons} optional`, `has ${addons + 1} optional`).join("\n"), /add-ons/);
  assert.match(one(`The ${principles} ideas`, `The ${principles + 1} ideas`).join("\n"), /principles/);
  assert.match(one(`the other ${skills.length - tree().entry} skills`, `the other ${skills.length} skills`).join("\n"), /skills you can run/);
  assert.match(one(`the ${skills.length} skills, master copy`, `the ${skills.length - 1} skills, master copy`).join("\n"), /folder tree/);
  assert.match(one("**You type** (6)", "**You type** (5)").join("\n"), /skills table row says 5/);
  assert.match(one("`idea` · `join`", "`idea`").join("\n"), /skills table/);
  assert.match(one("the same seven commands", "the same eight commands").join("\n"), /check contract/);
});

test("AC-521-5: a README that stops stating a count is reported, so a rewording cannot hide a drift", () => {
  const problems = drift("# onRails\n\nNo numbers here.\n", tree());
  assert.ok(problems.length >= 10, problems.join("\n"));
  assert.match(problems.join("\n"), /no longer states/);
});

test("AC-813-1: a changed count of the four commands or the four entry skills, in either README, or a fifth entry skill folder, is reported", () => {
  const t = tree();
  assert.equal(t.entryNames.length, 4, `the entry skills are ${t.entryNames.join(", ")}`);
  assert.deepEqual([...ENTRY_SKILLS].sort(), t.entryNames, "init --global copies the entry skills the plugin ships (cli/src/global.mjs)");
  const mutate = (path, before, after, want) => {
    const good = read(path);
    assert.ok(good.includes(before), `${path} has no "${before}"`);
    assert.deepEqual(drift(good, t), [], `${path} is clean before the mutation`);
    assert.match(drift(good.replace(before, after), t).join("\n"), want, `${path}: "${before}" -> "${after}"`);
  };
  for (const path of ["README.md", "cli/README.md"]) {
    mutate(path, "## 💬 The four commands", "## 💬 The five commands", /quick-start heading says five commands/);
    mutate(path, "## 💬 The four commands", "## 💬 Commands", /no longer states the quick-start heading/);
    mutate(path, "the four entry skills, `update`", "the five entry skills, `update`", /plugin line says five entry skills/);
    mutate(path, "the four entry skills, `update`", "the four starter skills, `update`", /no longer states the plugin line/);
    mutate(path, "· `$afk` |", "· `$away` |", /a quick-start row types \/afk for Claude Code but \$away/);
    mutate(path, "\n\nType `/update`", "\n| [`/extra`](x) · `$extra` | a | b |\n\nType `/update`", /quick-start table lists \[afk, back, extra, idea, join\]/);
  }
  const row = "the four entry skills (`idea`, `join`, `back`, `afk`)";
  mutate("cli/README.md", row, row.replace("four", "five"), /init --global row says five entry skills but names 4/);
  mutate("cli/README.md", row, row.replace("`afk`", "`help`"), /init --global row names \[idea, join, back, help\]/);
  mutate("cli/README.md", row, row.replace("entry", "starter"), /init --global row no longer states/);
  // A fifth entry skill folder: the tree then says five, and every place the README says four is reported.
  const withFifth = { ...t, entryNames: [...t.entryNames, "extra"].sort() };
  for (const path of ["README.md", "cli/README.md"]) {
    const out = drift(read(path), withFifth).join("\n");
    assert.match(out, /quick-start heading says four commands but the plugin has 5 entry skills/, path);
    assert.match(out, /plugin line says four entry skills but the plugin has 5/, path);
    assert.match(out, /quick-start table lists \[afk, back, idea, join\] but the entry skills are \[afk, back, extra, idea, join\]/, path);
  }
  assert.match(drift(read("cli/README.md"), withFifth).join("\n"), /init --global row names \[idea, join, back, afk\] but the entry skills are \[afk, back, extra, idea, join\]/);
});
