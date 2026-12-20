// Tests for overlap.mjs (#255): no two issues in flight share a module. A fake gh answers the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { HOT_SPOTS } from "../../.agents/skills/coordinate/scripts/overlap.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const SKILL = new URL("../../.agents/skills/coordinate/", import.meta.url);
const SCRIPT = fileURLToPath(new URL("scripts/overlap.mjs", SKILL));
// #1619: the shared hot spots step 2 of coordinate names, as overlap.mjs's HOT_SPOTS holds them.
const HOT_LIST = "`AGENTS.md` and `CLAUDE.md`, `docs/decisions.md` and `docs/decisions/`, `docs/evidence/`, `docs/state.md`, `CHANGELOG.md` and `changelog.d/`, lockfiles, `*.gen.*` files, and files main marks `linguist-generated`";
const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const issue = (modules, modulesPrefix = "- **Modules:**") => ({
  user: { login: "owner" },
  editor: null,
  lastEditedAt: null,
  body: modules === null ? "## Goal\nShare a list." : `## Goal\nShare a list.\n\n${modulesPrefix} ${modules}\n`,
});
const ref = (branch) => ({ ref: `refs/heads/${branch}` });
const compare = (...files) => ({ files: files.map((filename) => ({ filename })) });
const dispatchLanes = ["coord:a", "coord:b", "coord:c"];

/** overlap.mjs for candidate 7 against `inFlight` in acme/app. `issues` maps a number to its Modules line (null: none). */
function overlap({ issues = {}, labels = {}, modulesPrefix, inFlight = "5", lane, refs = [], compares = {}, args, api = {} } = {}) {
  const dir = tmp("onrails-overlap-");
  const fake = fakeGh(tmp("onrails-gh-"), { // gh outside the folder it runs in (#274)
    "repos/acme/app": { default_branch: "main", owner: { login: "owner" } },
    // The exact path: the real API answers HTTP 400 to matching-refs/heads/ with a trailing slash.
    "repos/acme/app/git/matching-refs/heads": refs.map(ref),
    ...Object.fromEntries(Object.entries(issues).map(([n, modules]) => {
      const record = issue(modules, modulesPrefix);
      if (labels[n]) record.labels = labels[n].map((name) => ({ name }));
      return [`repos/acme/app/issues/${n}`, record];
    })),
    ...Object.fromEntries(Object.entries(compares).map(([branch, files]) => [`repos/acme/app/compare/main...${branch}`, compare(...files)])),
    ...api,
  });
  const laneArgs = lane === undefined ? [] : ["--lane", lane];
  const argv = args ?? ["7", "--in-flight", inFlight, "--repo", "acme/app", ...laneArgs];
  return { ...spawnSync(process.execPath, [SCRIPT, ...argv], { cwd: dir, encoding: "utf8", env: fake.env }), calls: fake.calls() };
}

test("AC-255-1: two issues that name the same module clash; the output names the module and the issue in flight", unixOnly, () => {
  const r = overlap({ issues: { 7: "features/lists, features/auth", 5: "`features/lists` (decoupled)" } });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /#7 waits; try the next ready issue/);
  assert.match(r.stderr, /#7 and #5 both name module features\/lists/);
  const nested = overlap({ issues: { 7: "src/features/lists/api", 5: "features/lists" } });
  assert.equal(nested.status, 1, "a module inside another clashes");
});

test("a ./ entry in both module lists clashes with and without --lane", unixOnly, async (t) => {
  for (const lane of [undefined, "coord:b"]) {
    await t.test(lane ? `with --lane ${lane}` : "without --lane", () => {
      const r = overlap({
        lane,
        modulesPrefix: "Modules:",
        issues: { 7: "api, ./", 5: "auth, ./" },
        labels: { 7: ["coord:b"], 5: ["coord:b"] },
      });
      assert.equal(r.status, 1, r.error?.message || r.stderr || r.stdout);
      assert.match(r.stderr, /#7 and #5 both name module \.\.$/m);
    });
  }
});

test("AC-255-1: issues on different modules both start; coordinate step 2 runs the script before every start", unixOnly, () => {
  const r = overlap({ issues: { 7: "features/lists", 5: "features/auth", 8: "features/billing" }, inFlight: "5,8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#7 can start \(modules features\/lists\): no overlap with #5, #8/);
  const step2 = coordinateText();
  assert.match(step2, /node \.agents\/skills\/coordinate\/scripts\/overlap\.mjs <n> --in-flight <n,n,\.\.\.> --repo <owner>\/<repo>/);
  assert.match(step2, /Exit 1 is a clash: the candidate waits, and you try the next ready issue/);
  assert.match(step2, /every issue already picked earlier in this sweep, so two ready issues are checked against each other too/);
});

test("AC-255-1: an issue with no Modules line is unknown and starts only when nothing else is in flight", unixOnly, () => {
  const alone = overlap({ issues: { 7: null }, inFlight: "" });
  assert.equal(alone.status, 0, alone.stderr);
  assert.match(alone.stdout, /unknown modules, alone/);
  const crowded = overlap({ issues: { 7: null, 5: "features/auth" } });
  assert.equal(crowded.status, 1);
  assert.match(crowded.stderr, /#7 has no Modules line \(unknown\)/);
  const empty = overlap({ issues: { 7: "<!-- e.g. features/lists -->", 5: "features/auth" } });
  assert.equal(empty.status, 1, "the template's empty line is unknown too");
  const beside = overlap({ issues: { 7: "features/lists", 5: null } });
  assert.equal(beside.status, 1, "nothing starts beside an unknown issue");
  assert.match(beside.stderr, /#5 is in flight with no Modules line/);
});

test("AC-255-2: a file an in-flight branch changes inside the candidate's module is a clash, though the issue text didn't say so", unixOnly, () => {
  const r = overlap({
    issues: { 7: "features/lists", 5: "features/auth" },
    refs: ["main", "feat/5-sign-in", "feat/55-other"],
    compares: { "feat/5-sign-in": ["src/features/auth/login.ts", "src/features/lists/share.ts"] },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /#5's branch feat\/5-sign-in already changes src\/features\/lists\/share\.ts, inside #7's module features\/lists/);
  assert.doesNotMatch(r.calls, /feat\/55-other/, "only the in-flight issue's branch is read");
  assert.match(r.calls, /^api --paginate --slurp repos\/acme\/app\/git\/matching-refs\/heads$/m, "the refs path has no trailing slash");
  const lookalike = overlap({ issues: { 7: "features/lists", 5: "features/auth" }, refs: ["fix/5-x"], compares: { "fix/5-x": ["src/features/listsx/a.ts"] } });
  assert.equal(lookalike.status, 0, "a module matches whole path segments only");
});

test("AC-255-3: when the only overlap is a shared hot spot, both start", unixOnly, () => {
  const r = overlap({
    issues: { 7: "features/lists, changelog.d", 5: "features/auth, changelog.d" },
    refs: ["feat/5-sign-in"],
    compares: { "feat/5-sign-in": ["AGENTS.md", "docs/decisions.md", "changelog.d/5.added.md", "pnpm-lock.yaml", "src/routeTree.gen.ts", ".claude/skills/coordinate/SKILL.md", "src/features/auth/login.ts"] },
  });
  assert.equal(r.status, 0, r.stderr);
  const hot = overlap({ issues: { 7: "docs", 5: "features/auth" }, refs: ["feat/5-sign-in"], compares: { "feat/5-sign-in": ["docs/decisions.md"] } });
  assert.equal(hot.status, 0, "a hot spot inside the candidate's module doesn't clash");
  const real = overlap({ issues: { 7: "docs", 5: "features/auth" }, refs: ["feat/5-sign-in"], compares: { "feat/5-sign-in": ["docs/decisions.md", "docs/design.md"] } });
  assert.equal(real.status, 1, "a real file next to the hot spot still clashes");
});

test("AC-1431-6: WHEN two issues each add a changelog fragment THEN overlap reports no clash for those files", unixOnly, () => {
  const r = overlap({
    issues: { 7: "features/lists, changelog.d/7.added.md", 5: "features/auth, changelog.d/5.fixed.md" },
    refs: ["feat/5-sign-in"],
    compares: { "feat/5-sign-in": ["changelog.d/5.fixed.md", "src/features/auth/login.ts"] },
  });
  assert.equal(r.status, 0, r.stderr);
  const all = overlap({ issues: { 7: "changelog.d", 5: "features/auth" }, refs: ["feat/5-sign-in"], compares: { "feat/5-sign-in": ["changelog.d/5.fixed.md"] } });
  assert.equal(all.status, 0, "a fragment inside the candidate's changelog.d module doesn't clash");
  const changelog = overlap({ issues: { 7: "features/lists, CHANGELOG.md", 5: "features/auth, CHANGELOG.md" } });
  assert.equal(changelog.status, 0, "CHANGELOG.md is a hot spot again (#1619)");
});

test("a usage or API error exits 2 and passes nothing", unixOnly, () => {
  assert.equal(overlap({ args: ["7", "--in-flight", "5"] }).status, 2, "no --repo");
  assert.equal(overlap({ args: ["7", "--in-flight", "5,x", "--repo", "acme/app"] }).status, 2, "a bad number");
  assert.equal(overlap({ args: ["7", "--repo", "acme/app"] }).status, 2, "no --in-flight: a forgotten flag never passes");
  assert.equal(overlap({ args: ["7", "--repo", "acme/app", "--in-flight"] }).status, 2, "--in-flight with no value");
  const missing = overlap({ issues: { 7: "features/lists" } });
  assert.equal(missing.status, 2, "issue 5 can't be read");
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /Couldn't read the issues or branches from the API/);
  const refused = overlap({ issues: { 7: "a", 5: "b" }, api: { "repos/acme/app/git/matching-refs/heads": { ghError: "HTTP 403: forbidden" } } });
  assert.equal(refused.status, 2);
  assert.doesNotMatch(refused.calls, /graphql/);
});

test("AC-269-3: new files under docs/decisions/ on both sides don't clash", unixOnly, () => {
  const r = overlap({
    issues: { 7: "features/lists, docs/decisions/", 5: "features/auth, docs/decisions" },
    refs: ["feat/5-sign-in"],
    compares: { "feat/5-sign-in": ["docs/decisions/5-1.md", "src/features/auth/login.ts"] },
  });
  assert.equal(r.status, 0, r.stderr);
  const docs = overlap({ issues: { 7: "docs", 5: "features/auth" }, refs: ["feat/5-sign-in"], compares: { "feat/5-sign-in": ["docs/decisions/5-2.md"] } });
  assert.equal(docs.status, 0, "a decision file inside the candidate's docs module doesn't clash");
});

test("AC-269-4: the words \"synced copies\" at the end of two Modules lines are no shared module", unixOnly, () => {
  const r = overlap({ issues: { 7: "`.agents/skills/qa/SKILL.md`, synced copies", 5: "`.agents/skills/ask/SKILL.md` and synced copies" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /modules \.agents\/skills\/qa\/SKILL\.md\)/);
  const real = overlap({ issues: { 7: "`.agents/skills/qa/SKILL.md`, synced copies", 5: "`.agents/skills/qa` and synced copies" } });
  assert.equal(real.status, 1, "the real paths still clash");
  assert.doesNotMatch(real.stderr, /synced copies/);
});

test("AC-1270-1: a coord:b candidate skips a coord:a claim", unixOnly, () => {
  const r = overlap({
    lane: "coord:b",
    issues: { 7: "features/lists", 5: "features/lists" },
    labels: { 7: ["coord:b"], 5: ["coord:a"] },
    refs: ["feat/5-lists"],
    compares: { "feat/5-lists": ["src/features/lists/share.ts"] },
  });
  assert.equal(r.status, 0, `stderr:\n${r.stderr}calls:\n${r.calls}`);
  assert.doesNotMatch(r.calls, /\/compare\//);
});

test("AC-1270-2: a same-lane module clash exits 1 and reads the claim once", unixOnly, () => {
  const r = overlap({
    lane: "coord:b",
    issues: { 7: "features/lists", 5: "features/lists" },
    labels: { 7: ["coord:b"], 5: ["coord:b"] },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /#7 and #5 both name module features\/lists/);
  assert.equal(r.calls.match(/^api repos\/acme\/app\/issues\/5$/gm)?.length, 1, r.calls);
});

test("AC-1270-3: claims without a dispatch lane are checked in every lane", unixOnly, () => {
  for (const lane of dispatchLanes) {
    const r = overlap({
      lane,
      inFlight: "5,6,8,9",
      issues: { 7: "lists", 5: "lists", 6: "lists", 8: "lists", 9: "lists" },
      labels: { 7: [lane], 5: [], 8: ["lane:normal"], 9: ["lane:risky"] },
    });
    assert.equal(r.status, 1, `${lane}: ${r.stderr}`);
    for (const claim of [5, 6, 8, 9]) {
      assert.ok(r.stderr.includes(`#7 and #${claim} both name module lists`), `${lane}: ${r.stderr}`);
    }
  }
});

test("AC-1270-4: every off-lane claim blocks an unknown-module candidate in every lane", unixOnly, () => {
  const actual = {};
  const expected = {};
  for (const lane of dispatchLanes) {
    const [first, second] = dispatchLanes.filter((other) => other !== lane);
    for (const modules of [null, "", "<!-- e.g. features/lists -->", "./", "/"]) {
      const context = `${lane}, Modules value ${JSON.stringify(modules)}`;
      const options = {
        lane,
        modulesPrefix: "Modules:", // Main's parser consumes the space before a standalone ./ with this spelling.
        issues: { 7: modules, 5: "auth", 8: "billing" },
        labels: { 7: [lane], 5: [first], 8: [second] },
      };
      const crowded = overlap({ ...options, inFlight: "5,8" });
      const alone = overlap({ ...options, inFlight: "" });
      actual[context] = {
        crowded: crowded.status,
        reason: crowded.stderr.match(/#7 has no Modules line \(unknown\).*in flight: #5, #8\./)?.[0] ?? crowded.stdout.trim(),
        alone: alone.status,
        startsAlone: alone.stdout.includes("unknown modules, alone"),
      };
      expected[context] = {
        crowded: 1,
        reason: "#7 has no Modules line (unknown), so it starts only when nothing else is in flight; in flight: #5, #8.",
        alone: 0,
        startsAlone: true,
      };
    }
  }
  assert.deepEqual(actual, expected);
});

test("AC-1270-5: a missing or non-dispatch --lane checks every claim", unixOnly, () => {
  for (const lane of [undefined, "lane:normal", "lane:risky", "other"]) {
    const r = overlap({
      lane,
      inFlight: "5,8,9",
      issues: { 7: "lists", 5: "lists", 8: "lists", 9: "lists" },
      labels: { 7: ["coord:b"], 5: ["coord:a"], 8: ["coord:b"], 9: ["coord:c"] },
    });
    assert.equal(r.status, 1, `${lane}: ${r.stderr}`);
    for (const claim of [5, 8, 9]) {
      assert.ok(r.stderr.includes(`#7 and #${claim} both name module lists`), `${lane}: ${r.stderr}`);
    }
  }
});

test("AC-1270-6: Step 2 adds only the --lane argument and the instruction to pass the dispatch lane", () => {
  const skill = coordinateText().replaceAll("\r\n", "\n");
  const step2 = skill.match(/^2\. \*\*Pick work\.\*\*[\s\S]*?(?=^3\. \*\*Claim it\.\*\*)/m)?.[0];
  assert.ok(step2, "Step 2 exists");
  const overlapBullet = step2.match(/^   - \*\*Check the overlap before every start\*\*.*(?:\n {5,}\S.*)*/m)?.[0];
  const command = "node .agents/skills/coordinate/scripts/overlap.mjs <n> --in-flight <n,n,...> --repo <owner>/<repo>";
  const original = [
    "   - **Check the overlap before every start**. From your checkout of main, run",
    `\`${command}\`, listing every issue in flight, parked claims included, and every issue already picked earlier in this sweep,`,
    "so two ready issues are checked against each other too. Nothing in flight and nothing picked yet: pass `--in-flight \"\"`.",
    "It compares the issues' Modules lines and the files each in-flight branch already changes.",
    "Exit 1 is a clash: the candidate waits, and you try the next ready issue. An issue with no Modules line starts only alone.",
    "Shared hot spots (`AGENTS.md`, `docs/decisions.md`, `CHANGELOG.md`, lockfiles, generated files) never clash on their own.",
    "Exit 2: start nothing on that check, and retry on the next sweep.",
  ].join(" ");
  assert.equal(overlapBullet, original
    .replace(command, `${command} --lane <label>`)
    .replace("Nothing in flight", "Pass the candidate's dispatch-lane label. Nothing in flight")
    // #1619: the hot-spot list names what overlap.mjs's HOT_SPOTS holds.
    .replace("(`AGENTS.md`, `docs/decisions.md`, `CHANGELOG.md`, lockfiles, generated files)", `(${HOT_LIST})`));
});

test("AC-1266-1: dispatch skips other coord lanes and still checks review-only claims", unixOnly, async (t) => {
  for (const [index, lane] of dispatchLanes.entries()) {
    await t.test(lane, () => {
      const otherLane = dispatchLanes.at(index - 1);
      const r = overlap({
        lane,
        inFlight: "5,8,9",
        issues: { 7: "lists", 5: "lists", 8: "lists", 9: "lists" },
        labels: { 5: [otherLane], 8: ["lane:normal"], 9: ["lane:risky"] },
        refs: ["feat/5-lists"],
        compares: { "feat/5-lists": ["src/lists/share.ts"] },
      });
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /#7 and #8 both name module lists/);
      assert.match(r.stderr, /#7 and #9 both name module lists/);
      assert.doesNotMatch(r.stderr, /#5\b/);
      assert.doesNotMatch(r.calls, /\/compare\//);
    });
  }
});

test("AC-1266-1: --lane coord:a checks a claim labelled only coord:d", unixOnly, () => {
  const r = overlap({ lane: "coord:a", issues: { 7: "lists", 5: "lists" }, labels: { 5: ["coord:d"] } });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /#7 and #5 both name module lists/);
});

test("AC-1266-1: --lane coord:d checks every claim", unixOnly, () => {
  const r = overlap({
    lane: "coord:d",
    inFlight: "5,8,9,10,11",
    issues: { 7: "lists", 5: "lists", 8: "lists", 9: "lists", 10: "lists", 11: "lists" },
    labels: { 5: ["coord:a"], 8: ["coord:b"], 9: ["coord:c"], 10: ["coord:d"] },
  });
  assert.equal(r.status, 1, r.stderr);
  for (const claim of [5, 8, 9, 10, 11]) {
    assert.ok(r.stderr.includes(`#7 and #${claim} both name module lists`), r.stderr);
  }
});

test("AC-1266-2: coordinate skill files contain no legacy dispatch labels", () => {
  const entries = readdirSync(SKILL, { recursive: true, withFileTypes: true });
  const matches = entries.filter((entry) =>
    entry.isFile() && entry.name.toLowerCase() !== "changelog.md"
    && /\blane:[abc]\b/.test(readFileSync(`${entry.parentPath}/${entry.name}`, "utf8"))
  );
  assert.deepEqual(matches.map((entry) => `${entry.parentPath}/${entry.name}`), []);
});

test("AC-1266-3: review-risk selectors check claims in every dispatch lane", unixOnly, () => {
  for (const lane of ["lane:normal", "lane:risky"]) {
    const r = overlap({
      lane,
      inFlight: "5,8,9",
      issues: { 7: "lists", 5: "lists", 8: "lists", 9: "lists" },
      labels: { 5: ["coord:a"], 8: ["coord:b"], 9: ["coord:c"] },
    });
    assert.equal(r.status, 1, r.stderr);
    for (const claim of [5, 8, 9]) {
      assert.ok(r.stderr.includes(`#7 and #${claim} both name module lists`), `${lane}: ${r.stderr}`);
    }
  }
});

test("a legacy --lane lane:a selector checks every claim", unixOnly, () => {
  const r = overlap({ lane: "lane:a", issues: { 7: "lists", 5: "lists" }, labels: { 5: ["lane:b"] } });
  assert.equal(r.status, 1, r.stdout || r.stderr);
  assert.match(r.stderr, /#7 and #5 both name module lists/);
});

// #1234: an issue's modules from mod: labels, each proven by the actors of its labeled events.
const EVENTS = (n) => `repos/acme/app/issues/${n}/events?per_page=100`;
const labelEvent = (name, login = "owner", event = "labeled") =>
  ({ event, label: { name }, actor: login === null ? null : { login }, created_at: "2026-12-01T10:00:00Z" });
const labelled = (n, ...names) => ({
  [`repos/acme/app/issues/${n}`]: { ...issue(null), labels: names.map((name) => ({ name })) },
  [EVENTS(n)]: names.map((name) => labelEvent(name)),
});
const unverifiable = { user: { login: "owner" }, editor: { login: "stranger" }, body: "## Goal\nShare a list." };

test("AC-MOD-1: WHEN an issue has mod: labels added by a trusted account THEN overlap uses those paths, and an unverifiable body doesn't stop the check", unixOnly, () => {
  const api = {
    "repos/acme/app/issues/7": { ...unverifiable, labels: [{ name: "mod:features/lists" }, { name: "coord:a" }] },
    [EVENTS(7)]: [labelEvent("coord:a", "stranger"), labelEvent("mod:features/lists", "OWNER")],
  };
  const r = overlap({ issues: { 5: "features/auth" }, api });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#7 can start \(modules features\/lists\): no overlap with #5/);
  const clash = overlap({ issues: { 5: "src/features/lists" }, api });
  assert.equal(clash.status, 1, clash.stderr);
  assert.match(clash.stderr, /#7 and #5 both name module features\/lists/);
});

test("AC-MOD-2: WHEN a mod: label was added by an untrusted account, or its events can't be read THEN the issue is unknown", unixOnly, async (t) => {
  const label = "mod:features/lists";
  const cases = {
    "an untrusted actor": [labelEvent(label, "stranger")],
    "a missing actor": [labelEvent(label, null)],
    "a trusted add beside an untrusted one": [labelEvent(label, "stranger"), labelEvent(label)],
    "a label removed after being added": [labelEvent(label), labelEvent(label, "owner", "unlabeled")],
    "an unlabeled-then-relabeled history": [labelEvent(label), labelEvent(label, "owner", "unlabeled"), labelEvent(label)],
    "no labeled event for the label": [labelEvent("mod:other")],
    "a full page that may be truncated": [labelEvent(label), ...Array.from({ length: 99 }, () => ({ event: "subscribed", actor: { login: "owner" } }))],
    "events that can't be read": { ghError: "gh: Forbidden (HTTP 403)" },
    "an answer that isn't a list": { message: "not a list" },
    "a mod: label with no path": null,
  };
  for (const [name, events] of Object.entries(cases)) {
    await t.test(name, () => {
      const api = events === null
        ? { "repos/acme/app/issues/7": { ...issue("features/lists"), labels: [{ name: "mod:" }] }, [EVENTS(7)]: [labelEvent("mod:")] }
        : { "repos/acme/app/issues/7": { ...issue("features/lists"), labels: [{ name: label }] }, [EVENTS(7)]: events };
      const crowded = overlap({ issues: { 5: "features/auth" }, api });
      assert.equal(crowded.status, 1, crowded.stderr);
      assert.match(crowded.stderr, /#7 has no Modules line \(unknown\)/);
      const alone = overlap({ inFlight: "", api });
      assert.equal(alone.status, 0, alone.stderr);
      assert.match(alone.stdout, /unknown modules, alone/);
    });
  }
  const inFlight = overlap({ issues: { 7: "features/auth" }, api: {
    "repos/acme/app/issues/5": { ...issue("features/auth"), labels: [{ name: label }] }, [EVENTS(5)]: [labelEvent(label, "stranger")] } });
  assert.equal(inFlight.status, 1, inFlight.stderr);
  assert.match(inFlight.stderr, /#5 is in flight with no Modules line \(unknown\)/);
});

test("AC-MOD-3: WHEN an issue has no mod: labels THEN overlap behaves exactly as on main", unixOnly, () => {
  const r = overlap({ issues: { 7: "features/lists", 5: "features/auth" }, labels: { 7: ["coord:a", "model:other"] } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /#7 can start \(modules features\/lists\): no overlap with #5/);
  assert.doesNotMatch(r.calls, /\/events/);
  const unverified = overlap({ issues: { 5: "features/auth" }, api: { "repos/acme/app/issues/7": { ...unverifiable, body: "- **Modules:** features/lists" } } });
  assert.equal(unverified.status, 2, "a body that can't be verified still stops the check");
  assert.match(unverified.stderr, /issue #7 has an unverified author or editor/);
});

test("AC-MOD-4: WHEN two issues' mod: paths cover each other THEN they clash, as two Modules lines would", unixOnly, () => {
  const r = overlap({ api: { ...labelled(7, "mod:retro/scripts/retro-gather.mjs"), ...labelled(5, "mod:retro/scripts") } });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /#7 and #5 both name module retro\/scripts\/retro-gather\.mjs \/ retro\/scripts/);
  const line = overlap({ issues: { 5: ".agents/skills/retro/scripts/retro-gather.mjs" }, api: labelled(7, "mod:retro/scripts/retro-gather.mjs") });
  assert.equal(line.status, 1, "a mod: path clashes with a Modules line path that holds it");
  const apart = overlap({ api: { ...labelled(7, "mod:retro/scripts"), ...labelled(5, "mod:qa/scripts") } });
  assert.equal(apart.status, 0, apart.stderr);
});

test("AC-1619-1: WHEN two in-flight issues both name CHANGELOG.md in a repo without changelog.d/README.md THEN overlap reports no clash for that file", unixOnly, () => {
  const r = overlap({ issues: { 7: "features/lists, CHANGELOG.md", 5: "features/auth, CHANGELOG.md" }, refs: ["feat/5-sign-in"], compares: { "feat/5-sign-in": ["CHANGELOG.md", "src/features/auth/login.ts"] } });
  assert.equal(r.status, 0, r.stderr);
  const real = overlap({ issues: { 7: "features/lists, CHANGELOG.md", 5: "features/lists, CHANGELOG.md" } });
  assert.equal(real.status, 1, "a real module beside it still clashes");
  assert.doesNotMatch(real.stderr, /CHANGELOG/);
  assert.equal(overlap({ issues: { 7: "docs/CHANGELOG.md", 5: "docs/CHANGELOG.md" } }).status, 1, "only the root CHANGELOG.md is a hot spot");
});

test("AC-1619-2: WHEN coordinate/SKILL.md is read THEN its hot-spot list matches overlap.mjs", () => {
  const list = coordinateText().match(/Shared hot spots \((.+?)\) never clash on their own\./)?.[1];
  assert.equal(list, HOT_LIST);
  // A path for each code span: a trailing / holds a file, and * stands for a name.
  const named = [...list.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((name) => name !== "linguist-generated")
    .map((name) => name.replaceAll("*", "x").replace(/\/$/, "/x.md"));
  for (const path of named) assert.ok(HOT_SPOTS.some(([pattern]) => pattern.test(path)), `${path} is a hot spot in overlap.mjs`);
  for (const [pattern, why] of HOT_SPOTS) {
    if (why.startsWith("a lockfile")) assert.match(list, /lockfiles/);
    else assert.ok(named.some((path) => pattern.test(path)), `the skill names a path for ${pattern}`);
  }
  assert.match(list, /`linguist-generated`/, "and the files main marks generated, which overlap.mjs reads from .gitattributes");
});

// #3206: a two-slice issue body, where slice 2 fences `second` and the parent Modules line is `modules`.
const twoSlices = (modules, second = "lib/b.mjs") => ({
  user: { login: "owner" },
  editor: null,
  lastEditedAt: null,
  body: `## Goal\nSplit the list.\n\n- **Modules:** ${modules}\n\n## Slices\n\n### Slice 1: One\n\nFence: lib/a.mjs.\n\n### Slice 2: Two\n\nFence: ${second}.\n`,
});

test("AC-3206-3: WHEN slice 2 names a file outside the parent Modules list THEN the overlap check identifies that slice and file before scheduling", unixOnly, async (t) => {
  await t.test("a complete union starts", () => {
    const r = overlap({ issues: { 5: "lib/z.mjs" }, api: { "repos/acme/app/issues/7": twoSlices("lib/a.mjs, lib/b.mjs") } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /#7 can start \(modules lib\/a\.mjs, lib\/b\.mjs\)/);
  });

  await t.test("an omitted path waits, naming the slice and the file, with nothing in flight", () => {
    const r = overlap({ inFlight: "", api: { "repos/acme/app/issues/7": twoSlices("lib/a.mjs") } });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /#7 slice 2 \(Two\) writes lib\/b\.mjs, outside its Modules line/);
    assert.doesNotMatch(r.stderr, /slice 1|lib\/a\.mjs/);
  });

  await t.test("a competing writer on the second path clashes, though the Modules line omits it", () => {
    const named = overlap({ issues: { 5: "lib/b.mjs" }, api: { "repos/acme/app/issues/7": twoSlices("lib/a.mjs") } });
    assert.equal(named.status, 1);
    assert.match(named.stderr, /#7 and #5 both name module lib\/b\.mjs/);
    const changed = overlap({
      issues: { 5: "lib/z.mjs" },
      refs: ["feat/5-other"],
      compares: { "feat/5-other": ["lib/b.mjs"] },
      api: { "repos/acme/app/issues/7": twoSlices("lib/a.mjs, lib/b.mjs") },
    });
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /#5's branch feat\/5-other already changes lib\/b\.mjs, inside #7's module lib\/b\.mjs/);
  });

  await t.test("an in-flight issue's second slice counts as its module", () => {
    const r = overlap({ issues: { 7: "lib/b.mjs" }, api: { "repos/acme/app/issues/5": twoSlices("lib/a.mjs") } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /#7 and #5 both name module lib\/b\.mjs/);
    assert.doesNotMatch(r.stderr, /outside its Modules line/);
  });

  await t.test("a parent folder covers a slice's file", () => {
    const r = overlap({ inFlight: "", api: { "repos/acme/app/issues/7": twoSlices("lib") } });
    assert.equal(r.status, 0, r.stderr);
  });
});
