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
const topics = ["a11y", "figures", "seo", "web-performance", "web-security", "writing-for-people"];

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
