import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { figures, project, readme, REPO, svgOf } from "./figures-render-helpers.mjs";
import { outline, POST } from "./check-outline-helpers.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const npmCli = process.env.ONRAILS_PACKED_CLI ?? join(REPO, "cli/bin/cli.mjs");
const pluginCli = join(REPO, "plugin/cli/bin/cli.mjs");
const topics = ["a11y", "figures", "pyramid", "seo", "web-performance", "web-security", "writing-for-people"];

// A thin plan the checker accepts: two slices, two steps each, every must-have mapped (#2550).
const THIN_PLAN = `# Tracer-bullet pyramid

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| Shared list | core | Add and tick off items | Add milk and tick it off: it stays ticked after a reload |
| Sign-in | support | Sign in and out | Sign in, open /list, sign out: /list sends you to sign in |

## Must-haves

| ID | Must-have | Covered by |
|---|---|---|
| M1 | Flatmates share one list | pass 1 |

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Status |
|---|---|---|---|---|
| 1 Works | pass-1 | all | thin and working | building |

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
| 1 | Sign in | Sign-in | Click Sign in, use the test user: your name shows in the header | 3 | about 200 lines | |
| 2 | See the list | Shared list | Open /list: the seeded items show, newest first | 3 | about 200 lines | 1 |
| 3 | Add an item | Shared list | Type "milk" and press Enter: it shows at the top | 3 | about 200 lines | 2 |
| 4 | Sign out | Sign-in | Click Sign out: /list sends you to the sign-in page | 2 | about 100 lines | 1 |

## Gate record
`;

const home = tmp("onrails-reference-home-");

function run(cwd, script, args) {
  const env = safeEnv({ HOME: home, USERPROFILE: home }, { cwd });
  const child = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8" });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

test("AC-1 / AC-1793-4: each distribution installs and upgrades the indexed docs, tools and assets", () => {
  for (const [cli, old] of [[npmCli, process.env.ONRAILS_082_NPM_CLI], [pluginCli, process.env.ONRAILS_082_PLUGIN_CLI]]) {
    for (const upgrade of [false, true]) {
      const dir = tmp();
      if (upgrade) {
        if (!old) continue;
        assert.equal(run(dir, old, ["init", "--no-start"]).status, 0);
        assert.equal(existsSync(join(dir, ".agents/skills/web-security/SKILL.md")), true);
      }
      const action = run(dir, cli, upgrade ? ["update", "--yes"] : ["init", "--no-start"]);
      assert.equal(action.status, 0, action.stderr);
      const index = readFileSync(join(dir, ".agents/docs/README.md"), "utf8");
      for (const topic of topics) {
        assert.ok(index.split("\n").some((line) => line.includes(`[${topic}](${topic}/README.md) | `) && line.split("|")[2].trim()));
        assert.ok(existsSync(join(dir, ".agents/docs", topic, "README.md")));
        for (const root of [".agents", ".claude"]) assert.equal(existsSync(join(dir, root, "skills", topic, "SKILL.md")), false);
      }
      const dispatcher = join(dir, ".agents/tools/cli.mjs");
      assert.equal(run(dir, dispatcher, ["writing", "resolve-voice"]).status, 0);
      assert.ok(existsSync(join(dir, ".agents/tools/figures/tokens/neutral.json")));
      assert.ok(existsSync(join(dir, ".agents/docs/writing-for-people/templates/post-outline.md")));
      assert.ok(existsSync(join(dir, ".agents/docs/figures/references/spec.md")));
    }
  }
});

test("AC-2542-1: WHEN both installed skill inventories and the docs index are read THEN report-abuse resolves only as an indexed guide in each installation", () => {
  for (const cli of [npmCli, pluginCli]) {
    const dir = tmp();
    const init = run(dir, cli, ["init", "--no-start"]);
    assert.equal(init.status, 0, init.stderr);
    for (const root of [".agents", ".claude"]) {
      const inventory = readdirSync(join(dir, root, "skills"));
      assert.ok(inventory.length > 0, `${root}/skills is empty`);
      assert.equal(inventory.includes("report-abuse"), false, `${root}/skills still advertises report-abuse`);
    }
    const rows = readFileSync(join(dir, ".agents/docs/README.md"), "utf8").split("\n").filter((line) => line.includes("[report-abuse]("));
    assert.equal(rows.length, 1, "the docs index lists report-abuse once");
    const link = rows[0].match(/\[report-abuse\]\(([^)]+)\)/)[1];
    assert.equal(link, "report-abuse/README.md");
    const guide = readFileSync(join(dir, ".agents/docs", link), "utf8");
    assert.match(guide, /^# Report abuse$/m);
    assert.ok(existsSync(join(dir, ".agents/docs/report-abuse", guide.match(/^\| `(references\/forms\.md)` \|/m)[1])));
  }
});

test("AC-1793-4: update preserves edited legacy docs and entry points", { skip: !process.env.ONRAILS_082_NPM_CLI }, () => {
  const dir = tmp();
  assert.equal(run(dir, process.env.ONRAILS_082_NPM_CLI, ["init", "--no-start"]).status, 0);
  const edited = [".agents/skills/web-security/SKILL.md", ".agents/skills/figures/scripts/render.mjs"];
  for (const file of edited) put(dir, file, "Local edit\n");
  const update = run(dir, npmCli, ["update", "--yes"]);
  assert.equal(update.status, 0, update.stderr);
  for (const file of edited) assert.equal(readFileSync(join(dir, file), "utf8"), "Local edit\n");
  assert.ok(existsSync(join(dir, edited[1] + ".onrails-new")));
});

test("AC-2550-1: WHEN the installed planning step resolves the guide and validates a sample plan THEN the planning path works with no standalone pyramid skill in either listing", () => {
  for (const cli of [npmCli, pluginCli]) {
    const dir = tmp();
    const init = run(dir, cli, ["init", "--no-start"]);
    assert.equal(init.status, 0, init.stderr);
    for (const root of [".agents", ".claude"]) {
      assert.equal(existsSync(join(dir, root, "skills/pyramid/SKILL.md")), false, `${root} lists no pyramid skill`);
      const idea = readFileSync(join(dir, root, "skills/idea/SKILL.md"), "utf8");
      const guide = /Read the planning guide, `([^`]+)`/.exec(idea)?.[1];
      assert.equal(guide, ".agents/docs/pyramid/README.md", `${root} idea names the guide`);
      const checker = /`node (\S+\/check-plan\.mjs) docs\/pyramid\.md`/.exec(readFileSync(join(dir, guide), "utf8"))?.[1];
      assert.ok(checker, "the guide names the plan checker");
      put(dir, "docs/pyramid.md", THIN_PLAN);
      const ok = run(dir, join(dir, checker), ["docs/pyramid.md"]);
      assert.equal(ok.status, 0, ok.stderr);
      assert.match(ok.stdout, /plan: 4 steps, 2 slices/);
      put(dir, "coarse.md", THIN_PLAN.replace(/^\| 4 \| Sign out.*\n/m, "").replace(/^\| 1 \| Sign in.*\n/m, ""));
      assert.equal(run(dir, join(dir, checker), ["coarse.md"]).status, 1, "a plan missing a slice's steps still fails");
    }
  }
});

function interfaces(dir, group, command, args) {
  const skill = group === "writing" ? "writing-for-people" : group;
  const paths = [
    [npmCli, [group, command, ...args]],
    [pluginCli, [group, command, ...args]],
    [join(dir, ".agents/tools/cli.mjs"), [group, command, ...args]],
    ...[".agents", ".claude"].map((root) => [join(dir, root, "skills", skill, "scripts", command + ".mjs"), args]),
  ];
  return paths.map(([script, argv]) => {
    const result = run(dir, script, argv);
    // A resolved neutral voice lives beside the implementation in every distribution.
    result.stdout = result.stdout.replace(/^.*[\\/]voices[\\/]neutral\.toml(?="$|$)/gm, "<neutral voice>");
    if (command === "render" && result.status === 0 && !args.includes("--check")) {
      result.light = svgOf(dir, "review-loop", "light");
      result.dark = svgOf(dir, "review-loop", "dark");
    }
    return result;
  });
}

test("AC-1793-5: each command preserves output and exit codes across all entry points", () => {
  const dir = project({ figures: figures(["review-loop"]), destinations: [readme(["review-loop"])] }, ["flow"]);
  assert.equal(run(dir, npmCli, ["init", "--no-start"]).status, 0);
  put(dir, "outline.md", outline());
  put(dir, "post.md", POST);
  put(dir, "notes.md", "Source text.[^a]\n\n[^a]: [Source](https://example.com)\n");
  put(dir, "bad.md", "Missing source.[^a]\n");
  put(dir, "docs/research/topic.md", "# Research\n");
  put(dir, "bad.json", "{}");
  put(dir, "bad.svg", "<svg/>");
  const cases = [
    ["writing", "resolve-voice", [], ["--unexpected"]],
    ["writing", "check-prose", ["post.md"], ["missing.md"], []],
    ["writing", "check-notes", ["--footnotes", "notes.md"], ["--footnotes", "bad.md"], []],
    ["writing", "check-outline", ["ready", "outline.md"], ["ready", "bad.md"], []],
    ["writing", "check-outline", ["opener", "outline.md", "post.md"], ["opener", "outline.md", "bad.md"]],
    ["figures", "check-spec", ["specs/flow.json"], ["bad.json"], []],
    ["figures", "equivalent", ["specs/flow.json"], ["bad.json"], []],
    ["figures", "render", ["--registry", "figures.json"], ["--registry", "missing.json"], []],
    ["figures", "check-svg", ["docs/figures/review-loop-light.svg"], ["bad.svg"], []],
  ];
  for (const [group, command, ...fixtures] of cases) {
    fixtures.forEach((args, index) => {
      const [first, ...rest] = interfaces(dir, group, command, args);
      for (const result of rest) assert.deepEqual(result, first, `${group} ${command} ${args.join(" ")}`);
      if (index === 0) assert.equal(first.status, 0, first.stderr);
      else assert.notEqual(first.status, 0, `${command} accepted ${args.join(" ")}`);
    });
  }
  const light = svgOf(dir, "review-loop", "light");
  const dark = svgOf(dir, "review-loop", "dark");
  assert.notEqual(light, dark);
  assert.ok(interfaces(dir, "figures", "check-svg", ["docs/figures/review-loop-dark.svg"]).every(({ status }) => status === 0));
  assert.ok(interfaces(dir, "figures", "render", ["--registry", "figures.json", "--check"]).every(({ status }) => status === 0));
  put(dir, "docs/figures/review-loop-dark.svg", "stale");
  assert.ok(interfaces(dir, "figures", "render", ["--registry", "figures.json", "--check"]).every(({ status }) => status === 1));
  assert.equal(svgOf(dir, "review-loop", "dark"), "stale");
});

test("AC-1793-6: both coordinator modules load without the legacy TOML reader", () => {
  const dir = tmp();
  assert.equal(run(dir, npmCli, ["init", "--no-start"]).status, 0);
  for (const root of [".agents", ".claude"]) {
    unlinkSync(join(dir, root, "skills/writing-for-people/scripts/prose-toml.mjs"));
    for (const module of ["policy-read", "merge-clear"]) {
      const path = `./${root}/skills/coordinate/scripts/${module}.mjs`;
      put(dir, "probe.mjs", `import ${JSON.stringify(path)};\n`);
      const result = run(dir, join(dir, "probe.mjs"), []);
      assert.equal(result.status, 0, result.stderr);
    }
  }
});
