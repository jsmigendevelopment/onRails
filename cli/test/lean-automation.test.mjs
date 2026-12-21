// #2581: automation's entry file keeps the levels and switches; the Full one-prompt kickoff lives in
// references/full-kickoff.md, which the References table indexes for Full only. The lookup below reads files only:
// it installs the kit into a temp folder, runs no skill and calls no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
const ENTRY = "automation/SKILL.md";
const DISCLOSURE = '*"Type your idea once. Agents decide everything else and keep going. You take on the risk of what they do. You can steer any time."*';
const KICKOFF = 'On Full, `/idea "<pitch>"` runs the whole kickoff with no person step:';
// The entry file's UTF-8 bytes on both targets before #2581 moved the kickoff out.
const BYTES_BEFORE = 7656;
const ROW = /^\| `(references\/[\w-]+\.md)` \| (.+) \|$/gm;

/** What a session at `level` loads from automation in `skills`: the text it reads and every problem found. */
function resolve(skills, level) {
  const dir = join(skills, "automation");
  const entry = readFileSync(join(skills, ENTRY), "utf8");
  const problems = [];
  if (entry.includes(DISCLOSURE) || entry.includes(KICKOFF)) problems.push("eager copy of the kickoff in the entry file");
  const table = entry.slice(entry.indexOf("## References"));
  const rows = [...table.matchAll(ROW)].map(([, file, when]) => ({ file, when }));
  const forFull = (when) => /^(Full is picked|On Full)\b/.test(when);
  let text = entry;
  for (const { file, when } of rows) {
    if (forFull(when) && level !== "Full") continue;
    if (!existsSync(join(dir, file))) { problems.push(`missing destination: ${file}`); continue; }
    if (level === "Full" && /^Full is picked/.test(when)) text += readFileSync(join(dir, file), "utf8");
  }
  return { text, problems };
}

/** A writer of files under `root`. */
const writer = (root) => (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

function install() {
  const dir = tmp("onrails-lean-automation-");
  const home = tmp("onrails-lean-automation-home-");
  const cli = join(REPO, "plugin/cli/bin/cli.mjs");
  const child = spawnSync(process.execPath, [cli, "init", "--no-start"], { cwd: dir, env: safeEnv({ HOME: home, USERPROFILE: home }, { cwd: dir }), encoding: "utf8" });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  return dir;
}

test("AC-2581-1: WHEN a Hands-on and a Full selection use the same kit THEN only Full resolves the one-prompt walkthrough with the original disclosure", () => {
  const kit = install();
  for (const root of [kit, REPO]) {
    for (const mirror of MIRRORS) {
      const skills = join(root, mirror);
      const handsOn = resolve(skills, "Hands-on");
      const full = resolve(skills, "Full");
      assert.deepEqual(handsOn.problems, [], `${root} ${mirror} Hands-on`);
      assert.deepEqual(full.problems, [], `${root} ${mirror} Full`);
      assert.ok(!handsOn.text.includes(DISCLOSURE) && !handsOn.text.includes(KICKOFF), `${mirror}: Hands-on loads no kickoff`);
      assert.ok(full.text.includes(DISCLOSURE) && full.text.includes(KICKOFF), `${mirror}: Full loads the kickoff and its disclosure`);
      assert.match(full.text, /\*\*Still never:\*\* the always-stop list\./);
      assert.match(full.text, /every pick marked "AI pick, not reviewed"/);
      const bytes = statSync(join(skills, ENTRY)).size;
      assert.ok(bytes < BYTES_BEFORE, `${mirror}: entry file is ${bytes} B, under ${BYTES_BEFORE} B`);
    }
    assert.equal(readFileSync(join(root, MIRRORS[1], ENTRY), "utf8"), readFileSync(join(root, MIRRORS[0], ENTRY), "utf8"), root);
  }
});

test("AC-2581-1: the lookup catches a missing destination and an eager copy left in the entry file", () => {
  const entry = readFileSync(join(REPO, MIRRORS[0], ENTRY), "utf8");
  const kickoff = readFileSync(join(REPO, MIRRORS[0], "automation/references/full-kickoff.md"), "utf8");
  const full = readFileSync(join(REPO, MIRRORS[0], "automation/references/full.md"), "utf8");
  const root = tmp();
  const put = writer(root);
  put("automation/references/full.md", full);
  put("automation/references/who-reads-it.md", readFileSync(join(REPO, MIRRORS[0], "automation/references/who-reads-it.md"), "utf8"));
  put("automation/references/switches.md", readFileSync(join(REPO, MIRRORS[0], "automation/references/switches.md"), "utf8"));
  put(ENTRY, entry);
  assert.deepEqual(resolve(root, "Hands-on").problems, []);
  assert.deepEqual(resolve(root, "Full").problems, ["missing destination: references/full-kickoff.md"]);

  put("automation/references/full-kickoff.md", kickoff);
  assert.deepEqual(resolve(root, "Full").problems, []);
  put(ENTRY, entry.replace("## References", `${kickoff}\n## References`));
  assert.deepEqual(resolve(root, "Hands-on").problems, ["eager copy of the kickoff in the entry file"]);
});

// #2737 slice 4: the Who reads it map lives in references/who-reads-it.md; the entry file keeps how to pick a level,
// write it and tell the loop, and routes a switch trace there.
const MAP = "references/who-reads-it.md";
const MAP_DETAIL = "| `pr-review` | Whether the verdict says the person must look before merge";
// The entry file's UTF-8 bytes on aimain before #2737 slice 4 moved the map out.
const MAP_BYTES_BEFORE = 6750;

/** What a session tracing a switch in `skills` reaches from automation's entry file: the map text and every problem. */
function trace(skills) {
  const entry = readFileSync(join(skills, ENTRY), "utf8");
  const problems = [];
  if (entry.includes(MAP_DETAIL) || /^## Who reads it$/m.test(entry)) problems.push("eager copy of the map in the entry file");
  const table = entry.slice(entry.indexOf("## References"));
  const row = [...table.matchAll(ROW)].find(([, file]) => file === MAP);
  if (!row) return { text: "", problems: [...problems, `no References row for ${MAP}`] };
  if (!/which skill reads a switch/.test(row[2]) || !/ping level/.test(row[2]) || !/lane/.test(row[2])) problems.push("row trigger misses the switch trace");
  if (!entry.slice(0, entry.indexOf("## References")).includes(`Which skill reads a switch? Load \`${MAP}\`.`)) problems.push("no pointer at the switches");
  const path = join(skills, "automation", MAP);
  if (!existsSync(path)) return { text: "", problems: [...problems, `missing destination: ${MAP}`] };
  return { text: readFileSync(path, "utf8"), problems };
}

test("AC-12181914-1: WHEN someone traces which skill reads a switch THEN the installed skill points to the Who reads it map, ping level and lanes included", () => {
  const kit = install();
  for (const root of [kit, REPO]) {
    for (const mirror of MIRRORS) {
      const { text, problems } = trace(join(root, mirror));
      assert.deepEqual(problems, [], `${root} ${mirror}`);
      assert.match(text, /^# Who reads it$/m);
      assert.ok(text.includes(MAP_DETAIL), `${mirror}: the map keeps every reader`);
      for (const skill of ["coordinate", "build", "pr-review", "issues", "afk"]) assert.ok(text.includes(`| \`${skill}\` |`), `${mirror}: ${skill}`);
      assert.match(text, /\| Ping level \| `notify\.mjs` \(via `ask`\) \|/);
      assert.match(text, /\| `notify\.mjs` \(via `ask`\) \| The ping level\. \|/);
      assert.match(text, /\| Merges, tiny, normal and risky lane \| `coordinate` merges/);
      assert.match(text, /`issues` writes who merges into each issue's lane/);
    }
    for (const file of [ENTRY, `automation/${MAP}`]) {
      assert.equal(readFileSync(join(root, MIRRORS[1], file), "utf8"), readFileSync(join(root, MIRRORS[0], file), "utf8"), `${root} ${file}`);
    }
  }
});

test("AC-12181914-2: WHEN the agent reads the current level THEN the entry file keeps pick, write and tell the loop, and leaves the map out", () => {
  for (const mirror of MIRRORS) {
    const entry = readFileSync(join(REPO, mirror, ENTRY), "utf8");
    assert.match(entry, /1\. \*\*Read the current level\*\* from "Automation level" in `docs\/stack\.md`/);
    assert.match(entry, /2\. \*\*Show the four-level table,\*\* then ask which one/);
    assert.match(entry, /4\. \*\*Write it\*\* to the "Automation level" section of `docs\/stack\.md`/);
    assert.match(entry, /5\. \*\*Tell the loop\.\*\* The coordinator reads `docs\/stack\.md` on every sweep/);
    assert.match(entry, /\| Ping level \| decisions \| blockers \| decisions \|/);
    assert.ok(!entry.includes(MAP_DETAIL), `${mirror}: the map's detail lives only in ${MAP}`);
    assert.ok(!/^## Who reads it$/m.test(entry), `${mirror}: no Who reads it section`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < MAP_BYTES_BEFORE, `${mirror}: entry file is ${bytes} B, under ${MAP_BYTES_BEFORE} B`);
  }
});

test("AC-12181914-1: the trace catches a broken link, a missing pointer and an eager copy of the map", () => {
  const entry = readFileSync(join(REPO, MIRRORS[0], ENTRY), "utf8");
  const map = readFileSync(join(REPO, MIRRORS[0], "automation", MAP), "utf8");
  const root = tmp();
  const put = writer(root);
  put(ENTRY, entry);
  assert.deepEqual(trace(root).problems, [`missing destination: ${MAP}`]);
  put(`automation/${MAP}`, map);
  assert.deepEqual(trace(root).problems, []);
  put(ENTRY, entry.replace(/^\| `references\/who-reads-it\.md` .*\n/m, ""));
  assert.deepEqual(trace(root).problems, [`no References row for ${MAP}`]);
  put(ENTRY, entry.replace(/^Which skill reads a switch\?.*\n/m, ""));
  assert.deepEqual(trace(root).problems, ["no pointer at the switches"]);
  put(ENTRY, entry.replace("## References", `${map}\n## References`));
  assert.deepEqual(trace(root).problems, ["eager copy of the map in the entry file"]);
});

// #2675: the switch-by-switch worksheet lives in references/switches.md, loaded for Custom or a one-switch override.
// The entry file keeps the four-level table, every level's switch values (the effective defaults), Full behavior and
// the switch lookup, so reading an unchanged named level never needs the worksheet.
const WORKSHEET = "references/switches.md";
const WORKSHEET_DETAIL = "Raise it only when builders sit idle and the checks keep up.";
const PING_DETAIL = "**critical** pings only for production down or a live security hole.";
const TRIGGER = `Custom, or one switch changed on a named level? Load \`${WORKSHEET}\``;
// The entry file's UTF-8 bytes on aimain before #2675 moved the worksheet out.
const WORKSHEET_BYTES_BEFORE = 6369;

/** What a session on `path` ("named" or "custom") reads from automation in `skills`: the text and every problem. */
function setup(skills, path) {
  const entry = readFileSync(join(skills, ENTRY), "utf8");
  const problems = [];
  if (entry.includes(WORKSHEET_DETAIL) || entry.includes(PING_DETAIL)) problems.push("eager copy of the worksheet in the entry file");
  const body = entry.slice(0, entry.indexOf("## References"));
  if (!body.includes(TRIGGER)) problems.push("no trigger for the worksheet");
  if (!/^3\. \*\*Custom\?\*\* .* Load `references\/switches\.md` for each switch\./m.test(body)) problems.push("step 3 doesn't load the worksheet");
  const table = entry.slice(entry.indexOf("## References"));
  const row = [...table.matchAll(ROW)].find(([, file]) => file === WORKSHEET);
  if (!row) problems.push(`no References row for ${WORKSHEET}`);
  else if (!/^Custom is picked/.test(row[2]) || !/changes one switch on a named level/.test(row[2])) problems.push("row trigger misses Custom or the override");
  if (path === "named") return { text: entry, problems };
  const target = join(skills, "automation", WORKSHEET);
  if (!existsSync(target)) return { text: entry, problems: [...problems, `missing destination: ${WORKSHEET}`] };
  return { text: entry + readFileSync(target, "utf8"), problems };
}

test("AC-2675-1: WHEN an unchanged named preset is read and when Custom or a switch override is set THEN only the latter loads the worksheet and both keep their required steps", () => {
  const kit = install();
  for (const root of [kit, REPO]) {
    for (const mirror of MIRRORS) {
      const skills = join(root, mirror);
      const named = setup(skills, "named");
      const custom = setup(skills, "custom");
      assert.deepEqual(named.problems, [], `${root} ${mirror} named`);
      assert.deepEqual(custom.problems, [], `${root} ${mirror} custom`);
      // Both paths: the four-level comparison, the effective defaults, Full behavior and the switch lookup.
      for (const { text } of [named, custom]) {
        for (const level of ["| **Recommended** (default) |", "| **Full automation** |", "| **Hands-on** |", "| **Custom** | Whatever the switches say. |"]) assert.ok(text.includes(level), `${mirror}: ${level}`);
        assert.match(text, /^\| Switch \| Recommended \| Full \| Hands-on \|$/m);
        for (const row of ["| Loop | on | on | off |", "| Merges, risky lane | person | agents | person |", "| In flight at once | 3 | 3 | 1 |", "| Ping level | decisions | blockers | decisions |"]) assert.ok(text.includes(row), `${mirror}: ${row}`);
        assert.match(text, /^## Full automation$/m);
        assert.ok(text.includes("Recommended and Hands-on keep every wait."), `${mirror}: Full behavior`);
        assert.ok(text.includes("Which skill reads a switch? Load `references/who-reads-it.md`."), `${mirror}: switch lookup`);
        assert.match(text, /1\. \*\*Read the current level\*\* from "Automation level" in `docs\/stack\.md`/);
        assert.match(text, /4\. \*\*Write it\*\* to the "Automation level" section of `docs\/stack\.md`/);
        assert.match(text, /5\. \*\*Tell the loop\.\*\*/);
      }
      assert.ok(!named.text.includes(WORKSHEET_DETAIL) && !named.text.includes(PING_DETAIL), `${mirror}: a named preset loads no worksheet`);
      assert.ok(custom.text.includes(WORKSHEET_DETAIL) && custom.text.includes(PING_DETAIL), `${mirror}: Custom loads the worksheet`);
      assert.ok(named.text.includes("On Full, parked work doesn't count") && named.text.includes("`[lanes] max_open_prs`"), `${mirror}: the entry keeps the in-flight rule`);
      assert.ok(custom.text.includes("starts nothing at that many open pull requests"), `${mirror}: the worksheet keeps max_open_prs`);
      assert.ok(custom.text.includes("Ask three switches at a time, each with the Recommended value as the suggestion."), `${mirror}: three at a time`);
      assert.ok(custom.text.includes('"AI pick, not reviewed"'), `${mirror}: Full's AI pick on Custom`);
      const bytes = Buffer.byteLength(readFileSync(join(skills, ENTRY), "utf8"), "utf8");
      assert.ok(bytes < WORKSHEET_BYTES_BEFORE, `${mirror}: entry file is ${bytes} B, under ${WORKSHEET_BYTES_BEFORE} B`);
    }
    for (const file of [ENTRY, `automation/${WORKSHEET}`]) {
      assert.equal(readFileSync(join(root, MIRRORS[1], file), "utf8"), readFileSync(join(root, MIRRORS[0], file), "utf8"), `${root} ${file}`);
    }
  }
});

test("AC-2675-1: the setup lookup catches a stale link, a missing trigger and a second inline copy of the worksheet", () => {
  const entry = readFileSync(join(REPO, MIRRORS[0], ENTRY), "utf8");
  const sheet = readFileSync(join(REPO, MIRRORS[0], "automation", WORKSHEET), "utf8");
  const root = tmp();
  const put = writer(root);
  put(ENTRY, entry);
  assert.deepEqual(setup(root, "named").problems, []);
  assert.deepEqual(setup(root, "custom").problems, [`missing destination: ${WORKSHEET}`]);
  put(`automation/${WORKSHEET}`, sheet);
  assert.deepEqual(setup(root, "custom").problems, []);
  put(ENTRY, entry.replaceAll(WORKSHEET, "references/switch.md"));
  assert.ok(setup(root, "custom").problems.includes(`no References row for ${WORKSHEET}`));
  put(ENTRY, entry.replace(/^Custom, or one switch changed.*\n/m, ""));
  assert.deepEqual(setup(root, "named").problems, ["no trigger for the worksheet"]);
  put(ENTRY, entry.replace("## References", `${sheet}\n## References`));
  assert.deepEqual(setup(root, "named").problems, ["eager copy of the worksheet in the entry file"]);
});
